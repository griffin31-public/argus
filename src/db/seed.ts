import { ensureIntegrationRows } from "./dao/integrations";
import { closeDb } from "./client";

/**
 * Idempotent seed: ensures the Microsoft 365 reporting and automation
 * integration rows exist. Safe to run on every container start.
 */
export function seed(): { integrations: number } {
  const integrations = ensureIntegrationRows();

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
