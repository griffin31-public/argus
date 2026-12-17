import { eq } from "drizzle-orm";
import { getDb } from "../client";
import { integrations, type Integration } from "../schema";
import { AUTOMATION_APP, AGENTS_APP, DRIFT_APP } from "@/services/graph/entra-apps";

const nowIso = () => new Date().toISOString();

export const integrationsDao = {
  findAll(): Integration[] {
    return getDb().select().from(integrations).all();
  },

  findByProvider(provider: string): Integration | undefined {
    return getDb().select().from(integrations).where(eq(integrations.provider, provider)).get();
  },

  /** Create or update an integration keyed by provider. */
  upsert(provider: string, patch: Partial<Omit<Integration, "id" | "provider" | "createdAt">>): Integration {
    const db = getDb();
    const existing = this.findByProvider(provider);
    if (existing) {
      return db
        .update(integrations)
        .set({ ...patch, updatedAt: nowIso() })
        .where(eq(integrations.provider, provider))
        .returning()
        .get();
    }
    return db
      .insert(integrations)
      .values({
        id: crypto.randomUUID(),
        provider,
        name: patch.name ?? provider,
        status: patch.status ?? "disconnected",
        config: patch.config ?? {},
        lastHealthCheck: patch.lastHealthCheck ?? null,
        errorMessage: patch.errorMessage ?? null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      })
      .returning()
      .get();
  },
};

/** Create the reporting row and one row per dedicated Entra app if missing. Returns how many were created. */
export function ensureIntegrationRows(): number {
  let created = 0;
  for (const row of [
    { provider: "microsoft365", name: "Microsoft 365" },
    ...[AUTOMATION_APP, AGENTS_APP, DRIFT_APP].map((p) => ({ provider: p.provider, name: p.label })),
  ]) {
    if (!integrationsDao.findByProvider(row.provider)) {
      integrationsDao.upsert(row.provider, { name: row.name, status: "disconnected" });
      created++;
    }
  }
  return created;
}
