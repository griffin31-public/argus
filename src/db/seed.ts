import { integrationsDao } from "./dao/integrations";
import { AUTOMATION_APP, AGENTS_APP, DRIFT_APP } from "@/services/graph/entra-apps";
import { closeDb } from "./client";

/**
 * Idempotent seed: ensures the Microsoft 365 reporting and automation
 * integration rows exist. Safe to run on every container start.
 */
export function seed(): { integrations: number } {
  let integrations = 0;
  for (const row of [
    { provider: "microsoft365", name: "Microsoft 365" },
    { provider: AUTOMATION_APP.provider, name: AUTOMATION_APP.label },
    { provider: AGENTS_APP.provider, name: AGENTS_APP.label },
    { provider: DRIFT_APP.provider, name: DRIFT_APP.label },
  ]) {
    if (!integrationsDao.findByProvider(row.provider)) {
      integrationsDao.upsert(row.provider, { name: row.name, status: "disconnected" });
      integrations++;
    }
  }

  return { integrations };
}

if (import.meta.main) {
  try {
    const result = seed();
    console.log(`[argus] seed: ${result.integrations} integration(s)`);
  } catch (err) {
    console.error("[argus] seed failed:", err);
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}
