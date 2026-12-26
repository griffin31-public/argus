import { ensureIntegrationRows, integrationsDao } from "@/db/dao/integrations";
import { webhooksDao } from "@/db/dao/webhooks";
import { currentStatus, dedicatedApp } from "@/services/graph/dedicated-apps";
import { vaultService } from "@/services/vault/vault";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Whether an integration's credentials are saved. Says nothing about what they are, so every role may read it. */
function isConfigured(provider: string): boolean {
  if (provider === "microsoft365") return vaultService.isConfigured();
  const app = dedicatedApp(provider);
  return app ? vaultService.isAppConfigured(app.profile.vaultPrefix) : false;
}

/** GET /api/integrations — all integrations with their webhook counts and whether each is set up. */
export async function GET() {
  try {
    ensureIntegrationRows();
    const list = integrationsDao.findAll().map((i) => ({
      ...i,
      status: currentStatus(i.provider, i.status),
      configured: isConfigured(i.provider),
      webhookCount: webhooksDao.forIntegration(i.id).length,
    }));
    return ok(list, { total: list.length });
  } catch (err) {
    return fail(err);
  }
}
