import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("migration 0037 (remove templates, backfill organization_logo)", () => {
  test("upgrades from 0036 preserving jobs, executions, update settings, and template_variables.logo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "argus-mig37-"));
    const dbPath = join(dir, "upgrade.db");
    const pre0037Dir = join(dir, "drizzle-0036");
    const srcDrizzle = join(process.cwd(), "drizzle");

    try {
      mkdirSync(join(pre0037Dir, "meta"), { recursive: true });
      for (const f of readdirSync(srcDrizzle)) {
        if (f.endsWith(".sql")) symlinkSync(join(srcDrizzle, f), join(pre0037Dir, f));
      }
      for (const f of readdirSync(join(srcDrizzle, "meta"))) {
        if (f !== "_journal.json") symlinkSync(join(srcDrizzle, "meta", f), join(pre0037Dir, "meta", f));
      }
      const journal = JSON.parse(readFileSync(join(srcDrizzle, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number }>;
      };
      journal.entries = journal.entries.filter((e) => e.idx <= 36);
      writeFileSync(join(pre0037Dir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));

      process.env.ARGUS_DB_PATH = dbPath;
      process.env.ARGUS_MASTER_KEY = "0".repeat(64);
      const { runMigrations } = await import("../src/db/migrate");
      const { closeDb, getRawDb } = await import("../src/db/client");

      runMigrations(pre0037Dir);
      const raw = getRawDb();
      raw.exec(`INSERT INTO templates (id, name, subject, html_body) VALUES ('t1', 'Default', 'Sub', '<p>Hi</p>')`);
      raw.exec(`INSERT INTO template_versions (id, template_id, version, subject, html_body) VALUES ('v1', 't1', 1, 'Sub', '<p>Hi</p>')`);
      raw.exec(`INSERT INTO jobs (id, name, report_type, schedule_type, template_id) VALUES ('j1', 'Job 1', 'risky-users', 'preset', 't1')`);
      raw.exec(`INSERT INTO executions (id, job_id, status, started_at) VALUES ('e1', 'j1', 'success', '2026-12-13T00:00:00Z')`);
      raw.exec(
        `INSERT INTO settings (id, template_variables, update_check_enabled) VALUES ('singleton', '{"logo":"data:image/png;base64,AAA=","contact_email":"ops@acme.com"}', 0)`,
      );
      closeDb();

      runMigrations(srcDrizzle);
      const upgraded = getRawDb();
      const tables = (
        upgraded.query("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(tables).not.toContain("templates");
      expect(tables).not.toContain("template_versions");
      expect(upgraded.query("SELECT id, name FROM jobs").all()).toEqual([{ id: "j1", name: "Job 1" }]);
      expect(upgraded.query("SELECT id, job_id FROM executions").all()).toEqual([{ id: "e1", job_id: "j1" }]);
      expect(upgraded.query("SELECT organization_logo, update_check_enabled FROM settings").all()).toEqual([
        { organization_logo: "data:image/png;base64,AAA=", update_check_enabled: 0 },
      ]);
      expect(upgraded.query("PRAGMA foreign_key_check").all()).toEqual([]);
      closeDb();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
