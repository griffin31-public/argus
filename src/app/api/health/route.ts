import { getRawDb } from "@/db/client";
import { integrationsDao } from "@/db/dao/integrations";
import { getEnv, hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { ensureBackgroundStarted } from "@/services/worker";
import { queueStatus } from "@/services/run-queue";
import { ok, fail } from "@/lib/api";
import { isAuthenticatedRequest } from "@/services/auth/api-tokens";
import { ensureFirstAdminLogged } from "@/services/auth/first-admin";
import { currentStatus } from "@/services/graph/dedicated-apps";
import { aiConfigService } from "@/services/ai/config";
import { buildInfo } from "@/services/update/build-info";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — DB connection, WAL mode, vault status (AC-2).
 * Anonymous callers (Docker healthcheck, load balancers) get only the status;
 * signed-in operators get the full detail.
 */
export async function GET(req: Request) {
  try {
    // Boot the cron scheduler and run worker on first health probe (Docker hits
    // this on start). A web-only process (ARGUS_PROCESS_ROLE=web) starts neither.
    ensureBackgroundStarted();
    const env = getEnv();
    // Fresh install: create the first admin (Docker hits this on start, so a generated
    // password lands in the container log right away).
    await ensureFirstAdminLogged();
    const raw = getRawDb();
    const journalMode = (raw.query("PRAGMA journal_mode;").get() as { journal_mode: string })
      .journal_mode;
    const dbConnected = (raw.query("SELECT 1 AS ok;").get() as { ok: number }).ok === 1;
    const status = dbConnected ? "healthy" : "degraded";
    if (!(await isAuthenticatedRequest(req))) {
      return ok({ status, timestamp: new Date().toISOString() });
    }
    const m365 = integrationsDao.findByProvider("microsoft365");
    const m365Auto = integrationsDao.findByProvider("microsoft365-automation");

    return ok({
      status,
      env: env.ARGUS_ENV,
      db: { connected: dbConnected, journalMode },
      vault: {
        masterKeyPresent: hasMasterKey(),
        configured: vaultService.isConfigured(),
        automationConfigured: vaultService.isAutomationConfigured(),
      },
      integrationStatus: m365 ? currentStatus(m365.provider, m365.status) : "disconnected",
      automationIntegrationStatus: m365Auto ? currentStatus(m365Auto.provider, m365Auto.status) : "disconnected",
      queue: queueStatus(),
      auth: { mode: env.ARGUS_AUTH_MODE },
      ai: { enabled: aiConfigService.get().enabled },
      version: pkg.version,
      // What this install runs (install.sh build args): commit, date and branch.
      build: buildInfo(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return fail(err);
  }
}
