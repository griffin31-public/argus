import { readFileSync } from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { getDb, getRawDb, closeDb } from "./client";
import { insertConvertedAlerts, readLegacyRecipients } from "./alerts-conversion";
import { createDbBackup } from "@/services/db-backup";
import { webhooksDao } from "./dao/webhooks";

/**
 * Number of migrations in `folder` not yet recorded in the database. 0 for a
 * fresh database too (nothing there to protect), so no snapshot is taken.
 */
export function pendingMigrationCount(folder = "./drizzle"): number {
  const journal = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as {
    entries: { when: number }[];
  };
  const raw = getRawDb();
  const hasTable = raw
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get();
  if (!hasTable) return 0;
  // Same rule as drizzle's migrator: a migration is pending when its folder
  // timestamp is newer than the newest one recorded in the database.
  const last = raw.query("SELECT MAX(created_at) AS at FROM __drizzle_migrations").get() as { at: number | null };
  if (last.at === null) return 0;
  return journal.entries.filter((e) => e.when > Number(last.at)).length;
}

/**
 * Snapshot the database before applying migrations to an existing install, so a
 * bad upgrade can be undone by restoring the file. A failed snapshot stops the
 * migration (better to start on the old version than migrate without a copy).
 */
export function backupBeforeMigrate(folder = "./drizzle"): string | null {
  const pending = pendingMigrationCount(folder);
  if (pending === 0) return null;
  const result = createDbBackup("pre-migrate");
  return result?.path ?? null;
}

/**
 * Apply all generated Drizzle migrations from ./drizzle. Run via
 * `bun run db:migrate` on container start, or directly in tests/seed scripts.
 */
export function runMigrations(folder = "./drizzle"): void {
  const raw = getRawDb();
  // 0038 (Alerts) drops the recipient columns: read them first, write them back as alerts.
  const legacyAlerts = readLegacyRecipients(raw);
  // Drizzle commits its own transaction. Persist the conversion first so that a
  // process exit after DROP COLUMN can be recovered on the next startup.
  if (legacyAlerts?.length) {
    raw.transaction(() => {
      raw.exec("CREATE TABLE IF NOT EXISTS _alert_upgrade (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
      raw.run("INSERT OR REPLACE INTO _alert_upgrade VALUES (1, ?)", [JSON.stringify(legacyAlerts)]);
    })();
  }
  raw.exec("PRAGMA foreign_keys = OFF;");
  try {
    migrate(getDb(), { migrationsFolder: folder });
  } finally {
    raw.exec("PRAGMA foreign_keys = ON;");
  }
  if (hasAlertsTable() && raw.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_alert_upgrade'").get()) {
    raw.transaction(() => {
      const row = raw.query("SELECT payload FROM _alert_upgrade WHERE id=1").get() as { payload: string };
      insertConvertedAlerts(raw, JSON.parse(row.payload));
      raw.exec("DROP TABLE _alert_upgrade");
    })();
  }
  // Webhook secrets used to be stored in plain text.
  webhooksDao.sealPlainSecrets();
}

function hasAlertsTable(): boolean {
  return Boolean(getRawDb().query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'alerts'").get());
}

if (import.meta.main) {
  try {
    const snapshot = backupBeforeMigrate();
    if (snapshot) console.log(`[argus] database snapshot before migrating: ${snapshot}`);
    runMigrations();
    console.log("[argus] migrations applied");
  } catch (err) {
    console.error("[argus] migration failed:", err);
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}
