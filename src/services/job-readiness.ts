import { settingsDao } from "@/db/dao/settings";
import { integrationsDao } from "@/db/dao/integrations";
import { effectiveSender, mailSendGranted, type CapabilityReport } from "@/services/graph/capabilities";
import { integrationPanelHref } from "@/lib/integration-settings";

/**
 * Shared delivery contract (plan H3). Scheduled runs and Run Now ask the same
 * questions here. Who gets email is decided by alerts; a job no alert covers
 * still runs (DESIGN.md → Alerts), so nothing here blocks on recipients.
 */

export type BlockerCode = "no_sender" | "no_mail_send";

export interface JobBlocker {
  code: BlockerCode;
  message: string;
  /** Where the operator fixes it. */
  repairHref: string;
}

export interface DeliveryPreflight {
  canDeliver: boolean;
  reason?: string;
  blockers: JobBlocker[];
}

/**
 * Can Argus send mail right now? Used identically by scheduled runs and Run Now.
 * Prefers the per-capability result of the last Test Connection; falls back to
 * the stored granted scopes for installs that have not re-tested since H2.
 */
export function deliveryPreflight(settings = settingsDao.get()): DeliveryPreflight {
  const cfg = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as Record<string, unknown>;
  const capabilities = cfg.capabilities as CapabilityReport | undefined;
  const hasMailSend = capabilities
    ? capabilities.deliver.missing.length === 0 && capabilities.readable
    : mailSendGranted(settings, cfg);
  const sender = effectiveSender(settings);

  const blockers: JobBlocker[] = [];
  if (!hasMailSend) {
    blockers.push({
      code: "no_mail_send",
      message: "Mail.Send is not verified — run Test connection or grant consent.",
      repairHref: integrationPanelHref("reporting"),
    });
  }
  if (!sender.address) {
    blockers.push({
      code: "no_sender",
      message: "No sender address — set a From address in Settings or a mailbox in Integrations.",
      repairHref: integrationPanelHref("reporting"),
    });
  }
  return { canDeliver: blockers.length === 0, reason: blockers[0]?.message, blockers };
}
