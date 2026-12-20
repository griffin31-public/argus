import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-remove-retired-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "7".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { jobsDao } = await import("../src/db/dao/jobs");
const { automationPoliciesDao, automationRunsDao, automationActionsDao } = await import("../src/db/dao/automations");
const { agentsDao, agentRunsDao, agentProposalsDao } = await import("../src/db/dao/agents");
const { runQueueDao } = await import("../src/db/dao/run-queue");
const { activityFeedDao } = await import("../src/db/dao/activity-feed");
const { CATALOG_REMOVAL_ACTION } = await import("../src/lib/removed-catalog");
const { rollbackAutomationAction, runAutomationPolicy } = await import("../src/services/automations/engine");
const { decideProposal } = await import("../src/services/agents/service");
const policyRoute = await import("../src/app/api/automations/[id]/route");
const editorRoute = await import("../src/app/api/automations/[id]/editor/route");
const policiesRoute = await import("../src/app/api/automations/route");
const catalogRoute = await import("../src/app/api/automations/catalog/route");
const jobsRoute = await import("../src/app/api/jobs/route");
import type { AutomationGraphTransport } from "../src/services/automations/types";

/**
 * Migration 0040 deletes the retired catalog items. It runs on a database built
 * by the migrations up to 0039, with saved jobs, policies, an applied action,
 * queued runs, a pending AI suggestion and AI investigations that name them.
 */
const MIGRATION = "0040_remove_retired_catalog";
const before = join(dir, "drizzle-0039");

function migrationsUpTo0039(): string {
  cpSync("./drizzle", before, { recursive: true });
  const journalPath = join(before, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number; tag: string }[] };
  const cut = journal.entries.findIndex((e) => e.tag === MIGRATION);
  for (const dropped of journal.entries.slice(cut)) {
    rmSync(join(before, `${dropped.tag}.sql`), { force: true });
    rmSync(join(before, "meta", `${String(dropped.idx).padStart(4, "0")}_snapshot.json`), { force: true });
  }
  journal.entries = journal.entries.slice(0, cut);
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  return before;
}

/** Each statement of the migration, run again by hand (drizzle runs a migration once). */
function rerunMigrationSql(): void {
  const sql = readFileSync(join("drizzle", `${MIGRATION}.sql`), "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) getRawDb().exec(statement);
}

const removalEvents = () =>
  (getRawDb().query("SELECT outcome, detail FROM audit WHERE action = ?").all(CATALOG_REMOVAL_ACTION) as {
    outcome: string;
    detail: string;
  }[]).map((r): Record<string, unknown> => ({ outcome: r.outcome, ...(JSON.parse(r.detail) as Record<string, unknown>) }));

const job = (name: string, reportType: string, over: Partial<Parameters<typeof jobsDao.create>[0]> = {}) =>
  jobsDao.create({ name, reportType, scheduleType: "preset", schedulePreset: "daily", status: "active", ...over });

const seeded = {} as Record<string, string>;
const rollbackWrites: string[] = [];
const transport: AutomationGraphTransport = {
  get: async () => ({ value: [], latencyMs: 1 }),
  getOne: async <T,>() => ({ data: {} as T, latencyMs: 1 }),
  post: async <T,>(path: string) => (rollbackWrites.push(`POST ${path}`), { data: {} as T, latencyMs: 1 }),
  patch: async <T,>(path: string) => (rollbackWrites.push(`PATCH ${path}`), { data: {} as T, latencyMs: 1 }),
  delete: async (path: string) => (rollbackWrites.push(`DELETE ${path}`), { latencyMs: 1 }),
};

beforeAll(() => {
  runMigrations(migrationsUpTo0039());

  seeded.dlp = job("DLP watch", "dlp-alerts", { params: { lookbackDays: 3 } }).id;
  seeded.groups = job("Groups", "m365-groups-activity").id;
  seeded.sites = job("Sites", "sharepoint-site-usage", { status: "disabled" }).id;
  seeded.sp = job("SP risk", "sp-risk-detections").id;
  seeded.teams = job("Teams", "teams-user-activity", { params: { period: "D30" } }).id;
  seeded.manual = job("Graph query", "manual-graph-query").id;
  seeded.custom = job("Attributes", "custom-attr-audits").id;
  seeded.active = job("Active users", "active-users-counts").id;
  seeded.kept = job("Risky users", "risky-users").id;

  // Raw SQL: the DAO writes columns added after 0039 (deleted_at).
  const policy = { id: crypto.randomUUID() };
  getRawDb().run(
    `INSERT INTO automation_policies (id, name, automation_type, mode, params, schedule_type, schedule_preset, status)
     VALUES (?, 'Secret cleanup', 'expired-app-secret-hygiene', 'enforce', '{}', 'preset', 'weekly', 'active')`,
    [policy.id],
  );
  seeded.policy = policy.id;
  const run = automationRunsDao.create({ policyId: policy.id, mode: "enforce", trigger: "manual", status: "success", startedAt: "2026-11-01T00:00:00.000Z", endedAt: "2026-11-01T00:01:00.000Z" });
  seeded.action = automationActionsDao.create({
    id: crypto.randomUUID(),
    runId: run.id,
    policyId: policy.id,
    targetType: "application",
    targetId: "app-1",
    targetLabel: "Payroll app",
    actionType: "assign_fallback_app_owner",
    status: "applied",
    reason: "App Registration has no verified active owners",
    beforeState: { appObjectId: "app-1", owners: [] },
    rollbackPayload: { method: "DELETE", path: "/applications/app-1/owners/owner-1/$ref", description: "Remove fallback custodian owner" },
  }).id;

  seeded.queuedJob = runQueueDao.enqueue({ kind: "job", targetId: seeded.teams })!.id;
  seeded.queuedMovedJob = runQueueDao.enqueue({ kind: "job", targetId: seeded.dlp })!.id;
  seeded.queuedPolicy = runQueueDao.enqueue({ kind: "automation", targetId: policy.id })!.id;

  const agentBase = { description: "", instructions: "Look around.", tools: ["run_report"], maxSteps: 8, scheduleType: "manual" as const, status: "active" as const };
  seeded.mixedAgent = agentsDao.create({ ...agentBase, name: "Mixed", reportIds: ["dlp-alerts", "risky-users", "security-alerts-digest", "teams-user-activity", "sharepoint-site-usage", "m365-groups-activity"] }).id;
  seeded.onlyRemovedAgent = agentsDao.create({ ...agentBase, name: "Only removed", reportIds: ["manual-graph-query"] }).id;
  seeded.anyAgent = agentsDao.create({ ...agentBase, name: "Any", reportIds: [] }).id;
  const agentRun = agentRunsDao.start({ agentId: seeded.mixedAgent, trigger: "manual", triggeredBy: "admin", provider: "ollama", model: "llama3" });
  seeded.proposal = agentProposalsDao.create({ runId: agentRun.id, agentId: seeded.mixedAgent, automationType: "expired-app-secret-hygiene", params: {}, reason: "Old secrets" }).id;

  runMigrations();
});

afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("migration 0040: saved jobs", () => {
  test("jobs on a report with a replacement move to it, with equivalent settings", () => {
    const dlp = jobsDao.findById(seeded.dlp)!;
    expect(dlp.reportType).toBe("security-alerts-digest");
    expect(dlp.params).toEqual({ lookbackDays: 3, source: "dataLossPrevention", statusMode: "all" });
    expect(dlp.status).toBe("active");

    for (const id of [seeded.groups, seeded.sites]) {
      const j = jobsDao.findById(id)!;
      expect(j.reportType).toBe("groups-and-sites-activity");
      expect(j.params).toEqual({ inactiveDays: 7 });
    }
    expect(jobsDao.findById(seeded.sites)?.status).toBe("disabled");
    expect(jobsDao.findById(seeded.sp)?.reportType).toBe("risky-service-principals");
  });

  test("jobs on a report with no replacement are paused and keep their report id and settings", () => {
    for (const [id, reportType] of [
      [seeded.teams, "teams-user-activity"],
      [seeded.manual, "manual-graph-query"],
      [seeded.custom, "custom-attr-audits"],
      [seeded.active, "active-users-counts"],
    ] as const) {
      const j = jobsDao.findById(id)!;
      expect(j.reportType).toBe(reportType);
      expect(j.status).toBe("disabled");
    }
    expect(jobsDao.findById(seeded.teams)?.params).toEqual({ period: "D30" });
  });

  test("other jobs are not touched", () => {
    const kept = jobsDao.findById(seeded.kept)!;
    expect(kept.reportType).toBe("risky-users");
    expect(kept.status).toBe("active");
  });

  test("runs queued for a paused job are closed; a moved job's run stays queued", () => {
    const closed = runQueueDao.findById(seeded.queuedJob)!;
    expect(closed.status).toBe("failed");
    expect(closed.lastError).toMatch(/removed from Argus/);
    expect(runQueueDao.findById(seeded.queuedMovedJob)?.status).toBe("queued");
  });
});

describe("migration 0040: the deleted automation", () => {
  test("its policy is paused and its queued run closed", () => {
    expect(automationPoliciesDao.findById(seeded.policy)?.status).toBe("disabled");
    expect(runQueueDao.findById(seeded.queuedPolicy)?.status).toBe("failed");
  });

  test("a pending AI suggestion for it is closed", async () => {
    const p = agentProposalsDao.list("rejected").find((x) => x.id === seeded.proposal);
    expect(p?.decidedBy).toBe("Argus");
    await expect(decideProposal(seeded.proposal, "approve", "admin", { startAudit: async () => undefined })).rejects.toThrow();
  });

  test("an action it applied can still be rolled back", async () => {
    const { action, run } = await rollbackAutomationAction(seeded.action, { transport });
    expect(action.status).toBe("rolled_back");
    expect(run.status).toBe("success");
    expect(rollbackWrites).toEqual(["DELETE /applications/app-1/owners/owner-1/$ref"]);
  });

  test("running the paused policy by hand fails with a clear message instead of crashing", async () => {
    const run = await runAutomationPolicy(automationPoliciesDao.findById(seeded.policy)!, {
      transport,
      canSendEmail: false,
      resolveRecipients: () => [],
      dispatchWebhooks: async () => [],
    });
    expect(run.status).toBe("failed");
    expect(run.errorMessage).toMatch(/Expired App Secret Cleanup & Owner Enforcement" automation was removed/);
  });

  test("its policy and history still open in the app", async () => {
    const ctx = { params: Promise.resolve({ id: seeded.policy }) };
    expect((await policyRoute.GET(new Request("http://x"), ctx)).status).toBe(200);
    expect((await editorRoute.GET(new Request("http://x"), ctx)).status).toBe(200);
    expect((await policiesRoute.GET()).status).toBe(200);
    expect((await catalogRoute.GET()).status).toBe(200);
    expect((await jobsRoute.GET(new Request("http://t/api/jobs"))).status).toBe(200);
  });

  test("it can't be switched back on", async () => {
    const res = await policyRoute.PUT(
      new Request("http://x", { method: "PUT", headers: { "content-type": "application/json", "x-argus-user": "admin" }, body: JSON.stringify({ status: "active" }) }),
      { params: Promise.resolve({ id: seeded.policy }) },
    );
    expect(res.status).toBe(400);
    expect(automationPoliciesDao.findById(seeded.policy)?.status).toBe("disabled");
  });
});

describe("migration 0040: AI investigations", () => {
  test("moved reports become their replacement once; removed ones are dropped", () => {
    expect(agentsDao.findById(seeded.mixedAgent)?.reportIds).toEqual(["security-alerts-digest", "risky-users", "groups-and-sites-activity"]);
  });

  test("a list of only removed reports is left as is, so it never widens to every report", () => {
    expect(agentsDao.findById(seeded.onlyRemovedAgent)?.reportIds).toEqual(["manual-graph-query"]);
    expect(agentsDao.findById(seeded.anyAgent)?.reportIds).toEqual([]);
  });
});

describe("migration 0040: Activity", () => {
  test("one event per changed job or policy", () => {
    const events = removalEvents();
    expect(events).toHaveLength(9);
    const byJob = new Map(events.filter((e) => e.kind === "report").map((e) => [e.jobId, e]));
    expect(byJob.get(seeded.dlp)).toMatchObject({ outcome: "success", change: "moved", removedId: "dlp-alerts", replacementId: "security-alerts-digest", name: "DLP watch" });
    expect(byJob.get(seeded.teams)).toMatchObject({ outcome: "partial", change: "paused", removedId: "teams-user-activity", replacementId: null });
    expect(byJob.has(seeded.kept)).toBe(false);
    const policy = events.find((e) => e.kind === "automation");
    expect(policy).toMatchObject({ outcome: "partial", change: "paused", policyId: seeded.policy, removedId: "expired-app-secret-hygiene" });
  });

  test("the Activity page shows them in plain words with a link to the job or policy", () => {
    const rows = activityFeedDao.page({ q: "DLP watch" }, { limit: 100 }).rows;
    const moved = rows.find((r) => r.title === "Job moved to Security Alerts Digest");
    expect(moved).toBeDefined();
    expect(JSON.stringify(moved)).toContain(`/jobs?edit=job:${seeded.dlp}`);

    const all = activityFeedDao.page({}, { limit: 100 }).rows;
    expect(all.some((r) => r.title === "Job paused: its report was removed")).toBe(true);
    expect(all.some((r) => r.title === "Automation policy paused: its automation was removed")).toBe(true);
  });

  test("running the migration's statements again changes nothing more", () => {
    const snapshot = () => ({
      events: removalEvents().length,
      jobs: jobsDao.findAll().map((j) => [j.id, j.reportType, j.status, j.params]),
      agents: agentsDao.findAll().map((a) => [a.id, a.reportIds]),
      policy: automationPoliciesDao.findById(seeded.policy)?.status,
    });
    const first = snapshot();
    rerunMigrationSql();
    expect(snapshot()).toEqual(first);
  });
});
