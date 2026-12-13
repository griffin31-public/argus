import { integrationsDao } from "./dao/integrations";
import { closeDb } from "./client";

/**
 * Idempotent seed: ensures the Microsoft 365 reporting and automation
 * integration rows exist. Safe to run on every container start.
 */
export function seed(): { integrations: number } {
  let integrations = 0;
  if (!integrationsDao.findByProvider("microsoft365")) {
    integrationsDao.upsert("microsoft365", { name: "Microsoft 365", status: "disconnected" });
    integrations++;
  }
  if (!integrationsDao.findByProvider("microsoft365-automation")) {
    integrationsDao.upsert("microsoft365-automation", {
      name: "Microsoft 365 Automation",
      status: "disconnected",
    });
    integrations++;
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
