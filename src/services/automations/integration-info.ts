import { integrationsDao } from "@/db/dao/integrations";
import { vaultService } from "@/services/vault/vault";
import { AUTOMATION_PROVIDER } from "@/services/graph/automation-client";
import type { AutomationIntegrationInfo } from "@/components/automations-client";

/** Server snapshot of the write-capable automation integration (used by /catalog). */
export function automationIntegrationInfo(): AutomationIntegrationInfo {
  const autoInt = integrationsDao.findByProvider(AUTOMATION_PROVIDER);
  const autoConfig = (autoInt?.config ?? {}) as {
    grantedScopes?: string[];
    missingScopes?: string[];
    tenantDisplayName?: string;
    appDisplayName?: string;
  };
  return {
    configured: vaultService.isAutomationConfigured(),
    status: autoInt?.status ?? "disconnected",
    authMode: vaultService.automationAuthMode(),
    grantedScopes: autoConfig.grantedScopes ?? [],
    missingScopes: autoConfig.missingScopes ?? [],
    tenantDisplayName: autoConfig.tenantDisplayName ?? null,
    appDisplayName: autoConfig.appDisplayName ?? null,
  };
}
