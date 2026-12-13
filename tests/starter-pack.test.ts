import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-starter-"));
const prev = { key: process.env.ARGUS_MASTER_KEY, db: process.env.ARGUS_DB_PATH };
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "a".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { usersDao } = await import("../src/db/dao/users");
const { alertsDao } = await import("../src/db/dao/alerts");
const { EVERYTHING_ALERT_NAME } = await import("../src/services/alerts/everything");
const { jobsDao } = await import("../src/db/dao/jobs");
const { USER_HEADER } = await import("../src/lib/auth/access");
const route = await import("../src/app/api/onboarding/starter-pack/route");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  if (prev.key === undefined) delete process.env.ARGUS_MASTER_KEY;
  else process.env.ARGUS_MASTER_KEY = prev.key;
  if (prev.db === undefined) delete process.env.ARGUS_DB_PATH;
  else process.env.ARGUS_DB_PATH = prev.db;
});

const post = (username?: string, body?: unknown) =>
  route.POST(
    new Request("http://localhost/api/onboarding/starter-pack", {
      method: "POST",
      headers: { ...(username ? { [USER_HEADER]: username } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );

describe("POST /api/onboarding/starter-pack", () => {
  test("the setup card picks reports and the recipient", async () => {
    const bad = await post("nobody", { recipient: "not-an-email" });
    expect(bad.status).toBe(400);
    const body = await (await post("nobody", { reportTypes: ["risky-users", "license-utilization"], recipient: "ops@contoso.com" })).json();
    expect(body.data.createdCount).toBe(2);
    expect(body.data.pausedCount).toBe(0);
    expect(body.data.defaultRecipient).toBe("ops@contoso.com");
    expect(jobsDao.findAll().map((j) => j.reportType).sort()).toEqual(["license-utilization", "risky-users"]);
    const everything = alertsDao.findByName(EVERYTHING_ALERT_NAME);
    expect(everything).toMatchObject({ emails: ["ops@contoso.com"], userIds: [], when: "found" });
    expect(everything?.covers.all).toBe(true);
    // Reset for the next tests.
    for (const j of jobsDao.findAll()) jobsDao.delete(j.id);
    for (const a of alertsDao.list()) alertsDao.delete(a.id);
  });

  test("sends to the signed-in admin when nobody else is set up, so no job lands paused", async () => {
    usersDao.create("admin", "hash", { email: "admin@contoso.com" });
    const body = await (await post("admin")).json();
    expect(body.data.createdCount).toBe(4);
    expect(body.data.pausedCount).toBe(0);
    expect(body.data.defaultRecipient).toBe("admin@contoso.com");
    // The admin joins the "Everything" alert as a user, which covers every starter job.
    const admin = usersDao.findByUsername("admin")!;
    const everything = alertsDao.findByName(EVERYTHING_ALERT_NAME);
    expect(everything?.userIds).toEqual([admin.id]);
    expect(everything?.emails).toEqual([]);
    expect(jobsDao.findAll().every((j) => j.status === "active" && alertsDao.covering("report", j.id).length === 1)).toBe(true);
  });

  test("is idempotent and never changes an alert that already emails someone", async () => {
    const before = alertsDao.findByName(EVERYTHING_ALERT_NAME)!;
    const body = await (await post("admin")).json();
    expect(body.data.createdCount).toBe(0);
    expect(body.data.defaultRecipient).toBeNull();
    expect(alertsDao.list()).toHaveLength(1);
    expect(alertsDao.findById(before.id)).toMatchObject({ userIds: before.userIds, emails: before.emails });
  });
});
