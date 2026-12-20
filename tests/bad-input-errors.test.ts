import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-bad-input-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "b".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { usersDao } = await import("../src/db/dao/users");
const { fail } = await import("../src/lib/api");
const { importBackup } = await import("../src/services/backup");
const settingsRoute = await import("../src/app/api/settings/route");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const put = (body: string) =>
  settingsRoute.PUT(new Request("http://localhost/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body }));

describe("bad or racing input gets a clear answer, not a server error", () => {
  test("a settings update with nothing to change", async () => {
    for (const body of ["{}", '{"unknownField":1}', '{"__proto__":{"admin":true}}']) {
      const res = await put(body);
      expect(res.status).toBe(200);
    }
  });

  test("a duplicate insert lost to a race is a conflict", async () => {
    usersDao.create("racer", "hash", { role: "viewer" } as never);
    let err: unknown;
    try {
      usersDao.create("racer", "hash", { role: "viewer" } as never);
    } catch (e) {
      err = e;
    }
    const res = fail(err);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("ConflictError");
  });

  test("a backup whose recipients are not text is refused before anything is written", () => {
    const bundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      jobs: [{ id: "j-bad", name: "Bad", reportType: "risky-users", recipients: [{ email: "a@example.com" }] }],
      settings: {},
    };
    expect(() => importBackup(bundle)).toThrow("lists of text");
  });
});
