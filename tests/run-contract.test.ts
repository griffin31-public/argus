import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-runc-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runJob } = await import("../src/services/executor");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { settingsDao } = await import("../src/db/dao/settings");
const { integrationsDao } = await import("../src/db/dao/integrations");
const { auditDao } = await import("../src/db/dao/audit");
const { vaultService } = await import("../src/services/vault/vault");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const readiness = await import("../src/services/job-readiness");
const { reconcileInterruptedRuns } = await import("../src/services/scheduler");
const quickEnable = await import("../src/app/api/catalog/quick-enable/route");
const jobsRoute = await import("../src/app/api/jobs/route");
const jobRoute = await import("../src/app/api/jobs/[id]/route");
const starterPack = await import("../src/app/api/onboarding/starter-pack/route");
import type { EmailTransport, EmailMessage } from "../src/services/dispatch/email";
import type { GraphTransport } from "../src/services/graph/client";

beforeAll(() => {
  runMigrations();
  vaultService.set("mailbox", "alerts@contoso.com");
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const transport: GraphTransport = {
  get: async () => ({
    value: [{ id: "s1", userPrincipalName: "u@contoso.com", ipAddress: "1.2.3.4", status: { errorCode: 50126, failureReason: "x" } }] as never[],
    latencyMs: 5,
  }),
};
function mail() {
  const sent: EmailMessage[] = [];
  const transport: EmailTransport = { send: async (m) => void sent.push(m) };
  return { sent, transport };
}
const job = (over: Partial<Parameters<typeof jobsDao.create>[0]> = {}) =>
  jobsDao.create({
    name: "Contract job",
    reportType: "sign-in-anomalies",
    scheduleType: "preset",
    schedulePreset: "daily",
    conditionalRules: { mode: "always" },
    ...over,
  });
const resolveRecipients = () => ["admin@contoso.com"];

describe("H4 saving never pauses a job (alerts decide who gets email)", () => {
  test("quick-enable, starter pack, editor create and update all keep jobs active", async () => {
    const qe = await (await quickEnable.POST(new Request("http://x", { method: "POST", body: JSON.stringify({ reportType: "risky-users" }) }))).json();
    expect(qe.data.status).toBe("active");

    const sp = await (await starterPack.POST(new Request("http://x", { method: "POST" }))).json();
    expect(sp.data.pausedCount).toBe(0);
    expect(sp.data.jobs.every((j: { status: string }) => j.status === "active")).toBe(true);

    const base = { name: "Editor job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" };
    const created = await (await jobsRoute.POST(new Request("http://x", { method: "POST", body: JSON.stringify(base) }))).json();
    expect(created.data.status).toBe("active");

    const ctx = { params: Promise.resolve({ id: created.data.id }) };
    const updated = await (await jobRoute.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify({ description: "edited" }) }), ctx)).json();
    expect(updated.data.status).toBe("active");
  });
});

describe("removed reports", () => {
  const post = (route: { POST: (r: Request) => Promise<Response> }, body: unknown) =>
    route.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));
  const put = (id: string, body: unknown) =>
    jobRoute.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

  test("quick-enable and the editor refuse a new job for a removed report", async () => {
    for (const reportType of ["sp-risk-detections", "manual-graph-query"]) {
      const qe = await post(quickEnable, { reportType });
      expect(qe.status).toBe(404);
      const created = await post(jobsRoute, { name: "x", reportType, scheduleType: "preset", schedulePreset: "daily" });
      expect(created.status).toBe(400);
      expect((await created.json()).error.message).toMatch(/was removed from Argus/);
    }
  });

  test("reading a job says when its report is no longer in the catalog", async () => {
    const get = async (id: string) => (await jobRoute.GET(new Request("http://x"), { params: Promise.resolve({ id }) })).json();
    const gone = job({ reportType: "teams-user-activity", status: "disabled" });
    expect((await get(gone.id)).data.catalogMessage).toMatch(/"Teams User Activity" report was removed from Argus/);
    expect((await get(job().id)).data.catalogMessage).toBeNull();
  });

  test("a paused job on a removed report can still be edited, but not switched on", async () => {
    const saved = job({ reportType: "teams-user-activity", status: "disabled" });
    const keep = await put(saved.id, { description: "edited", reportType: "teams-user-activity" });
    expect(keep.status).toBe(200);
    expect(jobsDao.findById(saved.id)?.description).toBe("edited");

    const on = await put(saved.id, { status: "active" });
    expect(on.status).toBe(400);
    expect((await on.json()).error.message).toMatch(/removed from Argus/);
    expect(jobsDao.findById(saved.id)?.status).toBe("disabled");

    const moved = await put(saved.id, { reportType: "mailbox-quota", status: "active" });
    expect(await moved.json()).toMatchObject({ success: true });
    expect(jobsDao.findById(saved.id)?.reportType).toBe("mailbox-quota");
  });

  test("no job can switch to a removed report", async () => {
    const other = job();
    const switched = await put(other.id, { reportType: "custom-attr-audits" });
    expect(switched.status).toBe(400);
    expect(jobsDao.findById(other.id)?.reportType).toBe("sign-in-anomalies");
  });

  test("running a job whose report is gone fails with a clear message instead of crashing", async () => {
    const stale = job({ reportType: "dlp-alerts" });
    const m = mail();
    const e = await runJob(stale, { transport, email: m.transport, trigger: "manual", resolveRecipients });
    expect(e.status).toBe("failed");
    expect(e.errorMessage ?? "").toMatch(/DLP Alerts" report was removed.*Security Alerts Digest/);
    expect(m.sent).toHaveLength(0);
  });
});

describe("H3 shared delivery preflight", () => {
  test("blocked when Mail.Send is unverified or no sender; same answer for every trigger", async () => {
    settingsDao.update({ permissionStatus: "missing" });
    expect(readiness.deliveryPreflight().canDeliver).toBe(false);

    const j = job();
    for (const trigger of ["scheduled", "manual"] as const) {
      const m = mail();
      const e = await runJob(j, { transport, email: m.transport, trigger, resolveRecipients });
      expect(e.status).toBe("warning");
      expect(e.suppressionReason).toMatch(/^blocked: Mail.Send/);
      expect(e.trigger).toBe(trigger);
      expect(e.deliveryStatus).toBe("not_attempted");
      expect(m.sent).toHaveLength(0);
    }
  });

  test("uses the verified capability report when present", () => {
    integrationsDao.upsert("microsoft365", {
      name: "Microsoft 365",
      status: "connected",
      config: { capabilities: { readable: true, deliver: { ok: true, missing: [] } } },
    });
    expect(readiness.deliveryPreflight().canDeliver).toBe(true);
  });

  test("scheduled and manual runs of an active job both send; delivery is 'accepted'", async () => {
    const j = job();
    for (const trigger of ["scheduled", "manual"] as const) {
      const m = mail();
      const e = await runJob(j, { transport, email: m.transport, trigger, resolveRecipients });
      expect(e.emailSent).toBe(true);
      expect(e.deliveryStatus).toBe("accepted");
      expect(m.sent).toHaveLength(1);
    }
  });

  test("Run Now on a paused job is a diagnostic: runs, never emails", async () => {
    const j = job({ status: "disabled" });
    const m = mail();
    const e = await runJob(j, { transport, email: m.transport, trigger: "manual", deliver: false, resolveRecipients });
    expect(e.status).toBe("success");
    expect(e.emailSent).toBe(false);
    expect(e.suppressionReason).toMatch(/paused job/);
    expect(m.sent).toHaveLength(0);
  });

  test("compute-only job succeeds without email", async () => {
    const j = job({ deliveryMode: "none" });
    const m = mail();
    const e = await runJob(j, { transport, email: m.transport, resolveRecipients });
    expect(e.status).toBe("success");
    expect(e.emailSent).toBe(false);
    expect(m.sent).toHaveLength(0);
  });

  test("a send that throws records delivery 'failed'", async () => {
    const j = job();
    const e = await runJob(j, {
      transport,
      email: { send: async () => { throw new Error("sendMail failed (503)"); } },
      resolveRecipients,
    });
    expect(e.status).toBe("failed");
    expect(e.deliveryStatus).toBe("failed");
  });
});

describe("H5 interrupted runs", () => {
  test("runs left open before boot become interrupted with unknown delivery; trends ignore them", () => {
    const j = job();
    const done = executionsDao.create({ jobId: j.id, status: "success", startedAt: "2020-01-01T00:00:00.000Z", endedAt: "2020-01-01T00:01:00.000Z", recordsProcessed: 7 });
    const stuck = executionsDao.create({ jobId: j.id, status: "warning", startedAt: "2020-01-02T00:00:00.000Z" });
    const current = executionsDao.create({ jobId: j.id, status: "warning", startedAt: new Date(Date.now() + 60_000).toISOString() });

    expect(reconcileInterruptedRuns()).toBeGreaterThanOrEqual(1);
    const after = executionsDao.findById(stuck.id)!;
    expect(after.status).toBe("interrupted");
    expect(after.deliveryStatus).toBe("unknown");
    expect(after.endedAt).not.toBeNull();
    expect(executionsDao.findById(current.id)!.endedAt).toBeNull();
    expect(executionsDao.latestCountForJob(j.id, current.id)).toBe(done.recordsProcessed);
    expect(auditDao.list().some((a) => a.action === "run.interrupted")).toBe(true);
    // Idempotent: a second pass finds nothing new.
    expect(reconcileInterruptedRuns()).toBe(0);
  });
});
