import { settingsDao } from "@/db/dao/settings";
import { integrationsDao } from "@/db/dao/integrations";
import { jobsDao } from "@/db/dao/jobs";
import { hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { plannedRecipients } from "@/services/job-readiness";
import { mailSendGranted } from "@/services/graph/capabilities";
import type { SetupState } from "@/lib/setup-progress";

/** What the server knows about first-run setup: drives the setup card and its corner pill. */
export function loadSetupState(jobsCount: number = jobsDao.findAll().length): SetupState {
  const settings = settingsDao.get();
  const m365 = integrationsDao.findByProvider("microsoft365");
  const cfg = (m365?.config ?? {}) as Record<string, unknown>;
  return {
    integrationStatus: (m365?.status ?? "disconnected") as SetupState["integrationStatus"],
    deployed: hasMasterKey() && vaultService.isConfigured(),
    tenantDisplayName: typeof cfg.tenantDisplayName === "string" ? cfg.tenantDisplayName : undefined,
    primaryDomain: typeof cfg.primaryDomain === "string" ? cfg.primaryDomain : undefined,
    hasMailSend: mailSendGranted(settings, cfg),
    senderMailbox: hasMasterKey() && vaultService.has("mailbox") ? vaultService.get("mailbox") : undefined,
    defaultRecipients: plannedRecipients({ recipients: [], recipientGroupIds: [] }, settings),
    jobsCount,
  };
}
