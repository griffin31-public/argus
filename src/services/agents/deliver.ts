import { agentProposalsDao, agentRunsDao } from "@/db/dao/agents";
import { auditDao } from "@/db/dao/audit";
import { integrationsDao } from "@/db/dao/integrations";
import { maintenanceWindowsDao } from "@/db/dao/maintenance-windows";
import { settingsDao } from "@/db/dao/settings";
import type { Agent, AgentRun } from "@/db/schema";
import { resolveOrganizationName } from "@/lib/org-name";
import { liveEmailTransport, type EmailTransport } from "@/services/dispatch/email";
import { alertRecipients } from "@/services/alerts/recipients";
import { effectiveSender } from "@/services/graph/capabilities";
import { deliveryPreflight } from "@/services/job-readiness";
import { isMuted } from "@/services/report-engine/maintenance";
import { renderAgentRunEmail } from "./email";

export interface DeliverDeps {
  email?: EmailTransport;
  resolveRecipients?: typeof alertRecipients;
  canSendEmail?: boolean;
  now?: () => Date;
}

/**
 * Email an investigation's findings to the alerts covering it, with the same sender
 * and maintenance-window rules as report jobs. Returns whether it was sent.
 */
export async function deliverAgentRun(agent: Agent, run: AgentRun, deps: DeliverDeps = {}): Promise<boolean> {
  const recipients = (deps.resolveRecipients ?? alertRecipients)({
    kind: "investigation",
    id: agent.id,
    found: run.findings.length > 0,
    failed: run.status !== "success",
  });
  if (recipients.length === 0) return false;
  const s = settingsDao.get();
  const skip = (reason: string) => {
    auditDao.record({ action: "agent.email_skipped", provider: "ai", outcome: "partial", detail: { agentId: agent.id, runId: run.id, reason } });
    return false;
  };
  if (isMuted(maintenanceWindowsDao.listEnabled(), (deps.now ?? (() => new Date()))(), s.timezone || "UTC").muted) {
    return skip("maintenance window");
  }
  const preflight = deliveryPreflight(s);
  if (!(deps.canSendEmail ?? preflight.canDeliver)) return skip(preflight.reason ?? "delivery is not ready");
  const sender = effectiveSender(s).address;
  if (!sender) return skip("no sender mailbox");

  const m365 = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as { tenantDisplayName?: unknown; primaryDomain?: unknown };
  const rendered = renderAgentRunEmail({
    organizationName: resolveOrganizationName({
      settingsOrgName: s.organizationDisplayName,
      tenantDisplayName: m365.tenantDisplayName,
      primaryDomain: m365.primaryDomain,
    }),
    agent,
    run,
    proposals: agentProposalsDao.forRun(run.id),
  });
  try {
    await (deps.email ?? liveEmailTransport).send({
      context: { kind: "report" },
      from: sender,
      replyTo: s.replyTo ?? undefined,
      to: recipients,
      subject: rendered.subject,
      html: rendered.html,
    });
  } catch (err) {
    auditDao.record({
      action: "agent.email_failed",
      provider: "ai",
      outcome: "error",
      detail: { agentId: agent.id, runId: run.id, error: err instanceof Error ? err.message : String(err) },
    });
    return false;
  }
  agentRunsDao.markEmailed(run.id);
  return true;
}
