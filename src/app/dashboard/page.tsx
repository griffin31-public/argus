import Link from "next/link";
import { settingsDao } from "@/db/dao/settings";
import { integrationsDao } from "@/db/dao/integrations";
import { hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { plannedRecipients } from "@/services/job-readiness";
import { AppShell } from "@/components/app-shell";
import { LinkButton, EmptyState } from "@/components/ui/primitives";
import { SetupCard } from "@/components/setup-card/setup-card";
import { TrendPanel } from "@/components/dashboard/trend-panel";
import { ComingUp, NeedsALook } from "@/components/dashboard/panels";
import { kpiTrends, comingUp, needsAttention } from "@/services/dashboard";
import { loadWorkItems } from "@/services/work-items-loader";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  const { items: cards, jobsCount } = loadWorkItems();

  const settings = isBuild ? null : settingsDao.get();
  const m365 = isBuild ? undefined : integrationsDao.findByProvider("microsoft365");
  const cfg = (m365?.config ?? {}) as Record<string, unknown>;
  const grantedScopes = Array.isArray(cfg.grantedScopes) ? (cfg.grantedScopes as string[]) : [];
  const onboarding = isBuild
    ? null
    : {
        integrationStatus: (m365?.status ?? "disconnected") as "connected" | "disconnected" | "error",
        deployed: hasMasterKey() && vaultService.isConfigured(),
        tenantDisplayName: typeof cfg.tenantDisplayName === "string" ? cfg.tenantDisplayName : undefined,
        primaryDomain: typeof cfg.primaryDomain === "string" ? cfg.primaryDomain : undefined,
        hasMailSend: settings?.permissionStatus === "ok" || grantedScopes.includes("Mail.Send"),
        senderMailbox: hasMasterKey() && vaultService.has("mailbox") ? vaultService.get("mailbox") : undefined,
        defaultRecipients: plannedRecipients({ recipients: [], recipientGroupIds: [] }, settings ?? undefined),
        jobsCount,
      };

  const activeJobs = cards.filter((c) => c.status === "active").length;
  const attention = isBuild ? [] : needsAttention(cards);

  return (
    <AppShell
      title="Dashboard"
      actions={
        cards.length > 0 ? (
          <LinkButton href="/jobs" variant="outline" size="sm" data-testid="manage-jobs-link">
            Manage jobs ({cards.length}) →
          </LinkButton>
        ) : (
          <LinkButton href="/catalog" variant="primary" size="sm">
            + Add from catalog
          </LinkButton>
        )
      }
    >
      {onboarding && <SetupCard state={onboarding} />}
      {cards.length === 0 ? (
        <EmptyState
          title="No jobs yet"
          hint="Add a report or an automation from the Catalog."
          action={
            <LinkButton href="/catalog" variant="primary" size="sm">
              Browse catalog
            </LinkButton>
          }
        />
      ) : (
        <div className="space-y-6" data-testid="dashboard-pulse">
          <p className="text-sm text-fg-muted">
            Today&apos;s tenant pulse. Exceptions surface here first; manage every report and automation in{" "}
            <Link href="/jobs" className="font-medium text-primary hover:underline">
              Jobs
            </Link>
            .
          </p>
          <NeedsALook items={attention} totalJobs={cards.length} activeJobs={activeJobs} />
          <TrendPanel trends={isBuild ? [] : kpiTrends(cards)} now={new Date().toISOString()} />
          <ComingUp items={comingUp(cards, 5)} totalJobs={cards.length} />
        </div>
      )}
    </AppShell>
  );
}
