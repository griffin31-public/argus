import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogCursor } from "../src/db/dao/executions";

const dir = mkdtempSync(join(tmpdir(), "argus-activity-feed-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao, logsDao } = await import("../src/db/dao/executions");
const { automationPoliciesDao, automationRunsDao, automationLogsDao } = await import("../src/db/dao/automations");
const { auditDao } = await import("../src/db/dao/audit");
const { activityFeedDao } = await import("../src/db/dao/activity-feed");
const activityRoute = await import("../src/app/api/activity/route");
const { formatLogTimestamp } = await import("../src/lib/activity");

const at = (sec: number) => new Date(Date.UTC(2026, 11, 8, 10, 0, sec)).toISOString();

let execIds: string[] = [];
let runIds: string[] = [];
let auditIds: string[] = [];

beforeAll(() => {
  runMigrations();
  const job = jobsDao.create({
    name: "Risky Users (Daily)",
    reportType: "sign-in-anomalies",
    scheduleType: "preset",
    schedulePreset: "daily",
  });

  execIds = [
    executionsDao.create({
      jobId: job.id,
      status: "success",
      trigger: "manual",
      startedAt: at(2),
      endedAt: at(4),
      recordsProcessed: 1,
      emailSent: true,
      deliveryStatus: "accepted",
      emailRecipients: ["rohi@oncld.io"],
    }).id,
    executionsDao.create({
      jobId: job.id,
      status: "failed",
      trigger: "scheduled",
      startedAt: at(6),
      endedAt: at(8),
      recordsProcessed: 0,
      errorMessage: "Graph throttling 429",
    }).id,
    executionsDao.create({
      jobId: job.id,
      status: "suppressed",
      trigger: "scheduled",
      startedAt: at(10),
      endedAt: at(11),
      recordsProcessed: 4,
      suppressionReason: "no new items",
    }).id,
  ];

  // Low-level per-step logs must NOT pollute the unified activity timeline.
  logsDao.appendMany([
    { id: crypto.randomUUID(), executionId: execIds[0]!, level: "info", message: "Fetched 1 record", timestamp: at(2) },
    { id: crypto.randomUUID(), executionId: execIds[0]!, level: "info", message: "Using template", timestamp: at(3) },
  ]);

  const policy = automationPoliciesDao.create({
    name: "Block Legacy Auth",
    automationType: "high-risk-user-containment",
    mode: "audit",
    params: {},
    scheduleType: "manual",
    status: "active",
  });

  runIds = [
    automationRunsDao.create({
      policyId: policy.id,
      mode: "audit",
      trigger: "schedule",
      status: "drift_detected",
      startedAt: at(5),
      endedAt: at(9),
      plannedCount: 2,
      evaluatedCount: 42,
    }).id,
    automationRunsDao.create({
      policyId: policy.id,
      mode: "enforce",
      trigger: "manual",
      status: "success",
      startedAt: at(12),
      endedAt: at(14),
      appliedCount: 2,
      evaluatedCount: 42,
      emailSent: true,
    }).id,
  ];

  automationLogsDao.append(runIds[0]!, "info", "step trace inside run");

  auditIds = [
    auditDao.record({
      action: "auth.login",
      outcome: "error",
      detail: { username: "alice", password: "hunter2-secret-value" },
    }).id,
    auditDao.record({
      action: "user.role_change",
      outcome: "success",
      detail: { username: "dana@rohi-lab.org", actor: "rohi", from: "Viewer", to: "Admin", apiKey: "s3cr3t-token" },
    }).id,
    auditDao.record({
      action: "mail_bounced",
      provider: "microsoft365",
      outcome: "error",
      detail: {
        executionId: execIds[0],
        sender: "argus@rohi-lab.org",
        recipient: "missing@contoso.com",
        code: "550 5.1.10",
        diagnostic: "RecipientNotFound",
      },
    }).id,
    auditDao.record({
      action: "mail_bounce_unmatched",
      provider: "microsoft365",
      outcome: "partial",
      detail: { sender: "argus@rohi-lab.org", recipient: "old@contoso.com", code: "550" },
    }).id,
    auditDao.record({
      action: "automation_one_click_deploy",
      provider: "microsoft365-automation",
      outcome: "success",
      detail: { actor: "rohi", displayName: "Argus Automation" },
    }).id,
  ];
});

afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("activityFeedDao", () => {
  test("merges 1 row per run and 1 row per event without raw step log spam", () => {
    const { rows, hasMore } = activityFeedDao.page({}, { limit: 50 });
    expect(hasMore).toBe(false);
    // 3 report runs + 2 automation runs + 5 audit events = 10 unified timeline entries
    expect(rows.length).toBe(10);
    expect(activityFeedDao.count({})).toBe(10);

    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]!;
      const b = rows[i]!;
      expect(a.timestamp > b.timestamp || (a.timestamp === b.timestamp && a.id > b.id)).toBe(true);
    }
  });

  test("keyset cursor walks every entry across mixed sources without overlap", () => {
    const allIds = activityFeedDao.page({}, { limit: 50 }).rows.map((r) => `${r.kind}:${r.id}`);
    const seen: string[] = [];
    let after: LogCursor | null = null;
    for (;;) {
      const page = activityFeedDao.page({}, { limit: 3, after });
      seen.push(...page.rows.map((r) => `${r.kind}:${r.id}`));
      if (!page.nextCursor) break;
      after = page.nextCursor;
    }
    expect(seen).toEqual(allIds);
  });

  test("area and outcome filters partition runs and categorized audit events accurately", () => {
    expect(activityFeedDao.page({ area: "runs" }).rows.length).toBe(5);
    expect(activityFeedDao.page({ area: "report" }).rows.map((r) => r.id).sort()).toEqual([...execIds].sort());
    expect(activityFeedDao.page({ area: "automation" }).rows.map((r) => r.id).sort()).toEqual([...runIds].sort());
    expect(activityFeedDao.page({ area: "events" }).rows.map((r) => r.id).sort()).toEqual([...auditIds].sort());

    const users = activityFeedDao.page({ area: "users" }).rows;
    expect(users.map((r) => r.id).sort()).toEqual([auditIds[0]!, auditIds[1]!].sort());

    const mail = activityFeedDao.page({ area: "mail" }).rows;
    expect(mail.map((r) => r.id).sort()).toEqual([auditIds[2]!, auditIds[3]!].sort());

    const integrations = activityFeedDao.page({ area: "integrations" }).rows;
    expect(integrations.map((r) => r.id)).toEqual([auditIds[4]!]);

    // Failed: 1 failed report run + 1 failed login + 1 bounced email = 3
    const failed = activityFeedDao.page({ outcome: "failed" }).rows;
    expect(failed.length).toBe(3);

    // Attention includes warnings/drift/partial + errors/failed: +1 drift run + 1 unmatched bounce = 5
    const attention = activityFeedDao.page({ outcome: "attention" }).rows;
    expect(attention.length).toBe(5);
  });

  test("formats events in plain English without awkward 'bounced failed' or '(partial)' suffixes", () => {
    const events = activityFeedDao.page({ area: "events" }).rows;

    const bounce = events.find((e) => e.id === auditIds[2])!;
    expect(bounce.title).toBe("Email delivery bounced");
    expect(bounce.subtitle).toContain("missing@contoso.com");
    expect(bounce.tone).toBe("danger");
    expect(bounce.statusLabel).toBe("Error");
    expect(bounce.contextLink?.href).toBe(`/runs/${execIds[0]}`);

    const unmatched = events.find((e) => e.id === auditIds[3])!;
    expect(unmatched.title).toBe("Unmatched bounce notification");
    expect(unmatched.tone).toBe("warn");
    expect(unmatched.statusLabel).toBe("Needs a look");

    const role = events.find((e) => e.id === auditIds[1])!;
    expect(role.title).toBe("Role changed to Admin");
    expect(role.subtitle).toBe("dana@rohi-lab.org · previously Viewer");
    expect(role.actor).toBe("rohi");
  });

  test("never leaks or matches non-whitelisted secrets from audit.detail", () => {
    const serialized = JSON.stringify(activityFeedDao.page({}, { limit: 50 }).rows);
    expect(serialized).not.toContain("hunter2-secret-value");
    expect(serialized).not.toContain("s3cr3t-token");

    // Search query must not act as an oracle for non-whitelisted JSON keys either
    expect(activityFeedDao.page({ q: "hunter2" }).rows.length).toBe(0);
    expect(activityFeedDao.page({ q: "s3cr3t" }).rows.length).toBe(0);
    expect(activityFeedDao.page({ q: "dana@rohi-lab.org" }).rows.length).toBe(1);
  });

  test("formatLogTimestamp formats audit timestamps cleanly", () => {
    const sample = new Date(2026, 11, 8, 13, 21, 48).toISOString();
    expect(formatLogTimestamp(sample)).toBe("2026-12-08 13:21:48");
  });
});

describe("GET /api/activity", () => {
  const call = async (qs: string) => {
    const res = await activityRoute.GET(new Request(`http://localhost/api/activity${qs}`));
    return { status: res.status, body: await res.json() };
  };

  test("returns paginated unified rows and metadata", async () => {
    const first = await call("?limit=4");
    expect(first.status).toBe(200);
    expect(first.body.data.length).toBe(4);
    expect(first.body.meta.total).toBe(10);
    expect(first.body.meta.hasMore).toBe(true);

    const second = await call(`?limit=10&cursor=${encodeURIComponent(first.body.meta.nextCursor)}`);
    expect(second.status).toBe(200);
    expect(second.body.data.length).toBe(6);
    expect(second.body.meta.nextCursor).toBeNull();
  });

  test("rejects invalid query params with 400", async () => {
    for (const qs of ["?area=bogus", "?outcome=nope", "?limit=0", "?limit=9999", "?from=not-a-date", "?cursor=%%%"]) {
      expect((await call(qs)).status).toBe(400);
    }
  });
});

describe("dedicated app audit events", () => {
  test("a Drift Monitoring deploy reads as Drift, not Automation", () => {
    const id = auditDao.record({
      action: "drift_one_click_deploy",
      provider: "microsoft365-drift",
      outcome: "success",
      detail: { displayName: "Argus M365 Drift Monitoring" },
    }).id;
    const row = activityFeedDao.page({ area: "integrations" }, { limit: 50 }).rows.find((r) => r.id === id)!;
    expect(row.title).toBe("Drift Monitoring app deployed");
    expect(row.actor).toBe("Microsoft 365 Drift Monitoring");
  });
});
