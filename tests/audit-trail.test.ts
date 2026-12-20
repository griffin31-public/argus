import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-audit-trail-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "a".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { auditDao } = await import("../src/db/dao/audit");
const { integrationsDao } = await import("../src/db/dao/integrations");
const { exportBackup } = await import("../src/services/backup");
const settingsRoute = await import("../src/app/api/settings/route");
const vaultRoute = await import("../src/app/api/vault/route");
const backupRoute = await import("../src/app/api/backup/route");
const disconnectRoute = await import("../src/app/api/integrations/[provider]/disconnect/route");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const as = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json", "x-argus-user": "alice" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const latest = (action: string) => auditDao.findLatest(action);

describe("sensitive changes leave an audit line", () => {
  test("settings change names the fields, not more", async () => {
    const res = await settingsRoute.PUT(as("/api/settings", "PUT", { timezone: "Europe/London" }));
    expect(res.status).toBe(200);
    expect(latest("settings.update")?.detail).toEqual({ actor: "alice", changed: ["timezone"] });
  });

  test("vault change names the keys and never the values", async () => {
    const res = await vaultRoute.PUT(as("/api/vault", "PUT", { tenantId: "11111111-2222-3333-4444-555555555555" }));
    expect(res.status).toBe(200);
    const row = latest("vault.update");
    expect(row?.detail).toEqual({ actor: "alice", keys: ["tenantId"] });
    expect(JSON.stringify(row)).not.toContain("11111111");
  });

  test("integration disconnect", async () => {
    integrationsDao.upsert("microsoft365", { status: "connected" });
    const res = await disconnectRoute.POST(as("/api/integrations/microsoft365/disconnect", "POST"), {
      params: Promise.resolve({ provider: "microsoft365" }),
    });
    expect(res.status).toBe(200);
    const row = latest("integration.disconnect");
    expect(row?.provider).toBe("microsoft365");
    expect(row?.detail).toEqual({ actor: "alice" });
  });

  test("backup import, but not a preview", async () => {
    const payload = exportBackup();
    await backupRoute.POST(as("/api/backup?mode=preview", "POST", payload));
    expect(latest("backup.import")).toBeUndefined();
    const res = await backupRoute.POST(as("/api/backup", "POST", payload));
    expect(res.status).toBe(200);
    expect(latest("backup.import")?.detail).toMatchObject({ actor: "alice", activate: false });
  });
});
