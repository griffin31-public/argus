import { ensureIntegrationRows } from "./dao/integrations";
import { settingsDao } from "./dao/settings";
import { closeDb } from "./client";
import { canonicalOrigin } from "@/lib/request-origin";

/**
 * Idempotent seed: ensures the Microsoft 365 reporting and automation
 * integration rows exist, and saves the public address for the worker. Safe to
 * run on every container start.
 */
export function seed(): { integrations: number } {
  const integrations = ensureIntegrationRows();
  const publicOrigin = configuredOrigin();
  if (settingsDao.get().publicOrigin !== publicOrigin) settingsDao.update({ publicOrigin });

  return { integrations };
}

/** ARGUS_PUBLIC_ORIGIN, or null when it is unset or not a bare https:// origin. A bad value must not stop the start. */
function configuredOrigin(): string | null {
  const raw = process.env.ARGUS_PUBLIC_ORIGIN?.trim();
  if (!raw) return null;
  try {
    return canonicalOrigin(raw);
  } catch {
    return null;
  }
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
