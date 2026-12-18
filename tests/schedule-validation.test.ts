import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-sched-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { jobsDao } = await import("../src/db/dao/jobs");
const { automationPoliciesDao } = await import("../src/db/dao/automations");
const { listAutomations } = await import("../src/services/automations/registry");
const { stopScheduler } = await import("../src/services/scheduler");
const jobRoute = await import("../src/app/api/jobs/[id]/route");
const policyRoute = await import("../src/app/api/automations/[id]/route");

beforeAll(() => runMigrations());
afterAll(() => {
  stopScheduler();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const put = (body: unknown) =>
  new Request("http://x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const BAD = [
  { scheduleType: "cron", cronExpression: "99 * * * *" },
  { scheduleType: "cron", cronExpression: "0 0 * * * *" },
  { scheduleType: "cron", cronExpression: null },
  { scheduleType: "cron" },
  { scheduleType: "preset", schedulePreset: "every-nanosecond" },
  { scheduleType: "preset", schedulePreset: "toString" },
];

describe("editing a schedule validates it like creating one", () => {
  test("jobs", async () => {
    const job = jobsDao.create({ name: "J", reportType: "risky-users", scheduleType: "preset", schedulePreset: "daily", status: "disabled" });
    for (const body of BAD) expect((await jobRoute.PUT(put(body), ctx(job.id))).status).toBe(400);
    expect(jobsDao.findById(job.id)!.schedulePreset).toBe("daily");
    expect((await jobRoute.PUT(put({ scheduleType: "cron", cronExpression: "*/15 * * * *" }), ctx(job.id))).status).toBe(200);
    expect((await jobRoute.PUT(put({ name: "Renamed" }), ctx(job.id))).status).toBe(200);
  });

  test("automation policies", async () => {
    const p = automationPoliciesDao.create({
      name: "P",
      automationType: listAutomations()[0]!.id,
      scheduleType: "preset",
      schedulePreset: "daily",
      status: "disabled",
    });
    for (const body of BAD) expect((await policyRoute.PUT(put(body), ctx(p.id))).status).toBe(400);
    expect((await policyRoute.PUT(put({ scheduleType: "manual" }), ctx(p.id))).status).toBe(200);
  });
});
