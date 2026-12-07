import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-dashboard-"));
const prev = { key: process.env.ARGUS_MASTER_KEY, db: process.env.ARGUS_DB_PATH };
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "a".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { reportWorkItem } = await import("../src/lib/work-items");
const dash = await import("../src/services/dashboard");
type WorkItem = import("../src/lib/work-items").WorkItem;

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const schedule = { scheduleSummary: "Weekly", nextRun: "Mon", nextRunAt: null };

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  for (const [env, v] of [["ARGUS_MASTER_KEY", prev.key], ["ARGUS_DB_PATH", prev.db]] as const) {
    if (v === undefined) delete process.env[env];
    else process.env[env] = v;
  }
});

function item(over: Partial<WorkItem>): WorkItem {
  return {
    id: "x", kind: "report", mode: null, name: "X", description: "", reportType: "generic", status: "active", tags: [],
    scheduleSummary: "Daily", nextRun: "", nextRunAt: null, lastRun: null, recent: [], snoozedUntil: null,
    lastRunHref: "/executions/1", manageHref: "/jobs/x/edit", ...over,
  };
}

describe("kpiTrends", () => {
  test("a report with a kpi gets a trend from its metric snapshots", () => {
    const job = jobsDao.create({ name: "MFA", reportType: "mfa-registration", scheduleType: "preset", schedulePreset: "weekly" });
    const runs = [
      { d: 20, v: 70, status: "success" as const },
      { d: 10, v: 80, status: "success" as const },
      { d: 0, v: 87, status: "success" as const },
    ];
    for (const r of runs) {
      executionsDao.create({ jobId: job.id, status: r.status, startedAt: ago(r.d), metricsSnapshot: { count: 1, registeredPercent: r.v } });
    }
    executionsDao.create({ jobId: job.id, status: "failed", startedAt: ago(0) });
    executionsDao.create({ jobId: job.id, status: "success", startedAt: ago(200), metricsSnapshot: { registeredPercent: 1 } });

    const history = executionsDao.recentStatusesByJobIds([job.id], 20).get(job.id) ?? [];
    const trends = dash.kpiTrends([reportWorkItem(job, history, schedule)], NOW);
    expect(trends).toHaveLength(1);
    expect(trends[0]).toMatchObject({ metric: "registeredPercent", unit: "%", good: "up", jobId: job.id });
    expect(trends[0].points.map((p) => p.value)).toEqual([70, 80, 87]); // oldest first, 200-day-old run dropped
  });

  test("the choices follow the reports the user added, not a fixed list", () => {
    const risky = jobsDao.create({ name: "Risky", reportType: "risky-users", scheduleType: "preset", schedulePreset: "daily" });
    executionsDao.create({ jobId: risky.id, status: "success", startedAt: ago(1), metricsSnapshot: { count: 2, atRisk: 2 } });
    const neverRun = jobsDao.create({ name: "Licences", reportType: "license-utilization", scheduleType: "preset", schedulePreset: "weekly" });
    const items = [risky, neverRun].map((j) =>
      reportWorkItem(j, executionsDao.recentStatusesByJobIds([j.id], 20).get(j.id) ?? [], schedule),
    );
    expect(dash.kpiTrends(items, NOW).map((t) => t.reportType)).toEqual(["risky-users"]); // added + run → listed; never run → not yet
    expect(dash.kpiTrends([], NOW)).toEqual([]); // no reports → nothing to choose
  });

  test("reports without a kpi get no trend", () => {
    expect(dash.kpiTrends([item({ reportType: "generic", lastRun: { id: "1", status: "success", startedAt: ago(0) } })], NOW)).toEqual([]);
  });
});

describe("comingUp", () => {
  const failed = item({ id: "a", name: "CA Gaps", lastRun: { id: "1", status: "failed", startedAt: ago(0) } });
  const paused = item({ id: "c", status: "disabled", lastRun: { id: "3", status: "failed", startedAt: ago(0) }, nextRunAt: ago(-1) });
  const ok = item({ id: "d", lastRun: { id: "4", status: "success", startedAt: ago(0) }, nextRunAt: ago(-2) });
  const soon = item({ id: "e", nextRunAt: ago(-0.5) });

  test("coming up lists active scheduled items, soonest first", () => {
    expect(dash.comingUp([ok, paused, soon, failed]).map((i) => i.id)).toEqual(["e", "d"]);
    expect(dash.comingUp([ok, soon], 1).map((i) => i.id)).toEqual(["e"]);
  });
});

describe("needsAttention", () => {
  test("lists enabled items that failed, halted, drifted or warned — failures ahead of drift, paused ignored", () => {
    const drift = item({ id: "drift", lastRun: { id: "r1", status: "drift", startedAt: ago(0.1) } });
    const failOld = item({ id: "fail-old", lastRun: { id: "r2", status: "failed", startedAt: ago(2) } });
    const failNew = item({ id: "fail-new", lastRun: { id: "r3", status: "halted", startedAt: ago(0.5) } });
    const pausedFail = item({ id: "paused", status: "disabled", lastRun: { id: "r4", status: "failed", startedAt: ago(0) } });
    const healthy = item({ id: "ok", lastRun: { id: "r5", status: "success", startedAt: ago(0) } });

    expect(dash.needsAttention([drift, failOld, pausedFail, healthy, failNew]).map((i) => i.id)).toEqual([
      "fail-new",
      "fail-old",
      "drift",
    ]);
  });
});
