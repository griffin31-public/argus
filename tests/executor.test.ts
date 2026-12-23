import { describe, test, expect, beforeAll, afterAll, spyOn } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-exec-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runJob } = await import("../src/services/executor");
const { jobsDao } = await import("../src/db/dao/jobs");
const { logsDao } = await import("../src/db/dao/executions");
const { baselinesDao } = await import("../src/db/dao/baselines");
const { executionRowsDao, storedPartOfRows } = await import("../src/db/dao/execution-rows");
const { maintenanceWindowsDao } = await import("../src/db/dao/maintenance-windows");
const { vaultService } = await import("../src/services/vault/vault");
const { settingsDao } = await import("../src/db/dao/settings");
const { alertsDao } = await import("../src/db/dao/alerts");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { GraphApiError } = await import("../src/lib/errors");
import type { GraphTransport } from "../src/services/graph/client";
import type { EmailTransport, EmailMessage } from "../src/services/dispatch/email";

beforeAll(() => {
  runMigrations();
  vaultService.set("mailbox", "alerts@contoso.com");
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const failedSignIns = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    userPrincipalName: `user${i}@contoso.com`,
    ipAddress: "1.2.3.4",
    status: { errorCode: 50126, failureReason: "Invalid credentials" },
  }));

// Failed sign-ins for a specific set of user ids — lets a test control which
// row identities (user|app|reason) appear, to exercise the row-level diff.
const failedSignInsFor = (ids: number[]) =>
  ids.map((i) => ({
    id: `s${i}`,
    userPrincipalName: `user${i}@contoso.com`,
    ipAddress: "1.2.3.4",
    status: { errorCode: 50126, failureReason: "Invalid credentials" },
  }));

function transportWith(rows: unknown[]): GraphTransport {
  return { get: async () => ({ value: rows as never[], latencyMs: 12 }) };
}

function capturingEmail(): { transport: EmailTransport; sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return { transport: { send: async (m) => void sent.push(m) }, sent };
}

type AlertWhen = "every_run" | "found" | "failed";

/** A job plus an alert that covers only it (null = no alert). */
function makeJob(overrides: Partial<Parameters<typeof jobsDao.create>[0]> = {}, when: AlertWhen | null = "found", emails = ["admin@contoso.com"]) {
  const job = jobsDao.create({
    name: "Sign-in test",
    reportType: "sign-in-anomalies",
    scheduleType: "preset",
    schedulePreset: "daily",
    conditionalRules: { mode: "always" },
    ...overrides,
  });
  if (when) {
    alertsDao.create({
      name: `alert ${job.id}`,
      covers: { all: false, kinds: [], ids: { report: [job.id], automation: [], investigation: [] } },
      userIds: [],
      emails,
      when,
    });
  }
  return job;
}

describe("runJob", () => {
  test("only the first report email is shortened, not the saved output or rows", async () => {
    const job = makeJob();
    const email = capturingEmail();
    const deps = { transport: transportWith(failedSignIns(15)), email: email.transport, canSendEmail: true };
    const first = await runJob(job, deps);
    expect(first.recordsProcessed).toBe(15);
    expect(executionRowsDao.forExecution(first.id)).toHaveLength(15);
    expect(first.outputHtml).toContain("user14@contoso.com");
    expect(email.sent[0].html).toContain("Showing 10 of 15");
    expect(email.sent[0].html).toContain(`/runs/${first.id}`);
    expect(email.sent[0].html).not.toContain("user14@contoso.com");
    const second = await runJob(job, deps);
    expect(email.sent).toHaveLength(2);
    expect(second.outputHtml).toBe(email.sent[1].html);
    expect(email.sent[1].html).toContain("user14@contoso.com");
  });

  test("a previous empty run counts even when it sent no mail", async () => {
    const job = makeJob();
    const email = capturingEmail();
    const deps = { email: email.transport, canSendEmail: true };
    const empty = await runJob(job, { ...deps, transport: transportWith([]) });
    expect(empty.emailSent).toBe(false);
    const next = await runJob(job, { ...deps, transport: transportWith(failedSignIns(15)) });
    expect(email.sent).toHaveLength(1);
    expect(next.outputHtml).toBe(email.sent[0].html);
    expect(email.sent[0].html).toContain("user14@contoso.com");
  });

  test("success path sends email and persists output (AC-6)", async () => {
    const job = makeJob();
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: transportWith(failedSignIns(7)),
      email: email.transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("success");
    expect(exec.emailSent).toBe(true);
    expect(exec.recordsProcessed).toBe(7);
    expect(exec.outputHtml).toContain("Daily Interactive Sign-in Failures and Legacy Clients");
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].from).toBe("alerts@contoso.com");
    expect(logsDao.forExecution(exec.id).some((l) => l.message.includes("Email sent"))).toBe(true);
  });

  test("suppresses when condition not met (no email)", async () => {
    const job = makeJob({ conditionalRules: { mode: "count_gt", threshold: 9999 } });
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: transportWith(failedSignIns(3)),
      email: email.transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("suppressed");
    expect(exec.emailSent).toBe(false);
    expect(exec.suppressionReason).toContain("below threshold");
    expect(email.sent).toHaveLength(0);
  });

  test("read-only mode skips email when mailbox unvalidated", async () => {
    const job = makeJob();
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: transportWith(failedSignIns(2)),
      email: email.transport,
      canSendEmail: false,
    });
    expect(exec.status).toBe("warning");
    expect(exec.emailSent).toBe(false);
    expect(email.sent).toHaveLength(0);
  });

  test("empty report (0 items) is suppressed, not emailed (default)", async () => {
    const job = makeJob({ conditionalRules: { mode: "always" } });
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith([]), email: email.transport, canSendEmail: true });
    expect(exec.status).toBe("suppressed");
    expect(exec.suppressionReason).toContain("empty report");
    expect(exec.emailSent).toBe(false);
    expect(email.sent).toHaveLength(0);
  });

  test("Found never sends empty results for an always condition", async () => {
    const job = makeJob({ conditionalRules: { mode: "always" } });
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith([]), email: email.transport, canSendEmail: true });
    expect(email.sent).toHaveLength(0);
    expect(exec.emailSent).toBe(false);
  });

  test("no alert covers the job: suppressed, no send", async () => {
    const job = makeJob({}, null);
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: transportWith(failedSignIns(5)),
      email: email.transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("suppressed");
    expect(exec.suppressionReason).toBe("no alert covers this job");
    expect(exec.emailSent).toBe(false);
    expect(email.sent).toHaveLength(0);
  });

  test("an every-run alert emails even when the condition doesn't pass", async () => {
    const job = makeJob({ conditionalRules: { mode: "count_gt", threshold: 9999 } }, "every_run", ["Ops@Contoso.com"]);
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith(failedSignIns(3)), email: email.transport, canSendEmail: true });
    expect(exec.status).toBe("success");
    expect(exec.emailSent).toBe(true);
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].to).toEqual(["ops@contoso.com"]);
  });

  test("an every-run alert emails an empty report too", async () => {
    const job = makeJob({}, "every_run");
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith([]), email: email.transport, canSendEmail: true });
    expect(exec.emailSent).toBe(true);
    expect(email.sent).toHaveLength(1);
  });

  test("a found alert emails only when the condition passes and the report isn't empty", async () => {
    const deps = (rows: unknown[], email: EmailTransport) => ({ transport: transportWith(rows), email, canSendEmail: true });

    const passing = capturingEmail();
    const hit = await runJob(makeJob({ conditionalRules: { mode: "count_gt", threshold: 1 } }, "found"), deps(failedSignIns(3), passing.transport));
    expect(hit.emailSent).toBe(true);
    expect(passing.sent).toHaveLength(1);

    const below = capturingEmail();
    const miss = await runJob(makeJob({ conditionalRules: { mode: "count_gt", threshold: 9999 } }, "found"), deps(failedSignIns(3), below.transport));
    expect(miss.status).toBe("suppressed");
    expect(miss.suppressionReason).toContain("below threshold");
    expect(below.sent).toHaveLength(0);

    const empty = capturingEmail();
    const none = await runJob(makeJob({}, "found"), deps([], empty.transport));
    expect(none.status).toBe("suppressed");
    expect(none.suppressionReason).toContain("empty report");
    expect(empty.sent).toHaveLength(0);
  });

  test("a failed-only alert does not email a successful run", async () => {
    const job = makeJob({}, "failed");
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith(failedSignIns(3)), email: email.transport, canSendEmail: true });
    expect(exec.status).toBe("suppressed");
    expect(exec.suppressionReason).toBe("no alert covers this job");
    expect(email.sent).toHaveLength(0);
  });

  test("failed fetch ends as failed with error captured", async () => {
    const job = makeJob();
    const exec = await runJob(job, {
      transport: { get: async () => {
        throw new GraphApiError("boom", { graphStatus: 500 });
      } },
      email: capturingEmail().transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("failed");
    expect(exec.errorMessage).toContain("boom");
  });

  test("prunes baselines at most once per day across back-to-back runs (AC-S4)", async () => {
    const job = makeJob();
    // Jump well past the last prune so the first run is eligible, the second is not.
    const future = new Date(Date.now() + 10 * 86_400_000);
    const deps = {
      transport: transportWith(failedSignIns(1)),
      email: capturingEmail().transport,
      canSendEmail: true,
      now: () => future,
    };
    const spy = spyOn(baselinesDao, "prune");
    spy.mockClear();
    await runJob(job, deps);
    await runJob(job, deps);
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();
  });

  test("emails admins when a job hits the consecutive-failure threshold (F8)", async () => {
    settingsDao.update({ alertThreshold: 1 });
    const job = makeJob({ name: "Flaky job" }, "failed", ["ops@contoso.com"]);
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: { get: async () => { throw new GraphApiError("kaboom", { graphStatus: 500 }); } },
      email: email.transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("failed");
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0].to).toEqual(["ops@contoso.com"]);
    expect(email.sent[0].subject).toContain("Flaky job");
    expect(email.sent[0].subject).toContain("1×");
    settingsDao.update({ alertThreshold: 0 }); // reset for isolation
  });

  // spec-history-and-diff: row-level new_items. Same job across runs so each run's
  // snapshot is the next run's prior. canSendEmail off so we observe send/suppress
  // via status without needing a mailbox.
  test("new_items swap case sends even though the count is unchanged (regression)", async () => {
    const job = makeJob({ name: "Diff swap", conditionalRules: { mode: "new_items" } });
    const email = capturingEmail();
    // Run 1: users {0,1,2} — first run, all 3 are new → sends.
    const r1 = await runJob(job, { transport: transportWith(failedSignInsFor([0, 1, 2])), email: email.transport, canSendEmail: true });
    expect(r1.status).toBe("success");
    expect(r1.recordsProcessed).toBe(3);
    // Run 2: users {1,2,3} — count still 3, but user3 is new and user0 left.
    // Old count-delta logic computed newItemCount = max(0, 3-3) = 0 → would suppress.
    const r2 = await runJob(job, { transport: transportWith(failedSignInsFor([1, 2, 3])), email: email.transport, canSendEmail: true });
    expect(r2.recordsProcessed).toBe(3);
    expect(r2.status).toBe("success");
    expect(logsDao.forExecution(r2.id).some((l) => l.message.includes("1 added, 1 removed"))).toBe(true);
  });

  describe("more rows than the 50 the table shows", () => {
    const range = (n: number) => Array.from({ length: n }, (_, i) => i);
    const start = (name: string) => {
      const job = makeJob({ name, reportType: "users-without-manager", conditionalRules: { mode: "new_items" } });
      const email = capturingEmail();
      const run = (ids: number[]) =>
        runJob(job, {
          transport: transportWith(ids.map((i) => ({ id: `id-${i}`, displayName: `User ${i}`, userPrincipalName: `u${i}@contoso.com` }))),
          email: email.transport,
          canSendEmail: true,
          dispatchWebhooks: async () => [],
        });
      return { run, sent: email.sent };
    };

    test("a new item past row 50 is emailed, and every row is stored", async () => {
      const { run, sent } = start("60 then 61");
      await run(range(60));
      const second = await run(range(61));
      expect(sent).toHaveLength(2);
      expect(executionRowsDao.allForExecution(second.id)).toHaveLength(61);
      expect(executionRowsDao.forExecution(second.id)).toHaveLength(50);
      expect(second.metricsSnapshot).toMatchObject({ count: 61, _rowsFound: 61 });
      // The email's table is as long as before.
      expect(sent[1].html).toContain("Showing 50 of 61");
    });

    test("an item that went away is not called new", async () => {
      const { run, sent } = start("60 then 59");
      await run(range(60));
      const second = await run(range(60).slice(1));
      expect(sent).toHaveLength(1);
      expect(second.suppressionReason).toContain("no new items");
    });

    test("the first run after the update goes by the count when the last run kept only 50 rows", async () => {
      const { run, sent } = start("Old run");
      const old = await run(range(60));
      // What v0.9.1 left behind: 50 of the 60 rows, and no mark.
      getRawDb().query("DELETE FROM execution_rows WHERE execution_id = ?1 AND rowid NOT IN (SELECT rowid FROM execution_rows WHERE execution_id = ?1 ORDER BY rowid LIMIT 50)").run(old.id);
      getRawDb().query("UPDATE executions SET metrics_snapshot = json_remove(metrics_snapshot, '$._rowsFound') WHERE id = ?").run(old.id);
      await run(range(60));
      expect(sent).toHaveLength(1);
      // From here on the rows themselves are compared: same number, one of them new.
      await run([...range(59), 99]);
      expect(sent).toHaveLength(2);
    });

    describe("first run after the update, when the main number isn't the number of rows", () => {
      // One row per user; the main number counts every failed sign-in, two per user or more.
      const signIns = (users: number[], each = 2) => users.flatMap((u) => Array.from({ length: each }, () => failedSignInsFor([u])[0]));
      const startOld = async (name: string, users: number[]) => {
        const job = makeJob({ name, conditionalRules: { mode: "new_items" } });
        const email = capturingEmail();
        const run = (rows: unknown[]) =>
          runJob(job, { transport: transportWith(rows), email: email.transport, canSendEmail: true, dispatchWebhooks: async () => [] });
        const old = await run(signIns(users));
        // As v0.9.1 left it: no mark, and at most 50 rows.
        getRawDb().query("DELETE FROM execution_rows WHERE execution_id = ?1 AND rowid NOT IN (SELECT rowid FROM execution_rows WHERE execution_id = ?1 ORDER BY rowid LIMIT 50)").run(old.id);
        getRawDb().query("UPDATE executions SET metrics_snapshot = json_remove(metrics_snapshot, '$._rowsFound') WHERE id = ?").run(old.id);
        return { run, sent: email.sent };
      };

      test("the same rows with a higher number aren't new", async () => {
        const { run, sent } = await startOld("Same rows", range(12));
        const second = await run(signIns(range(12), 3));
        expect(second.recordsProcessed).toBe(36);
        expect(second.suppressionReason).toContain("no new items");
        expect(sent).toHaveLength(1);
      });

      test("one row gone and one new is emailed, though the number is the same", async () => {
        const { run, sent } = await startOld("Swap", range(12));
        const second = await run(signIns([...range(12).slice(1), 99]));
        expect(second.recordsProcessed).toBe(24);
        expect(sent).toHaveLength(2);
        expect(sent[1].html).not.toContain("Showing");
      });

      test("with 50 of 60 rows kept, the rows it didn't keep aren't called new", async () => {
        const { run, sent } = await startOld("Kept 50", range(60));
        await run(signIns(range(60), 3));
        expect(sent).toHaveLength(1);
        await run(signIns([...range(60), 99], 3));
        expect(sent).toHaveLength(2);
        expect(sent[1].html).toContain("Showing 50 of 61");
      });
    });

    test("a job's 10 latest runs keep every row, older ones their first 50", async () => {
      const { run } = start("Trim");
      const runs = [];
      for (let i = 0; i < 12; i++) runs.push(await run(range(60)));
      expect(runs.map((r) => executionRowsDao.countForExecution(r.id))).toEqual([50, 50, ...Array(10).fill(60)]);
      expect(storedPartOfRows(runs[0], 50)).toBe(true);
      expect(storedPartOfRows(runs[11], 60)).toBe(false);
      expect(executionRowsDao.allForExecution(runs[0].id)).toEqual(executionRowsDao.forExecution(runs[11].id));
    });

    test("thousands of rows are stored in one run", async () => {
      const { run } = start("Many");
      const r = await run(range(7000));
      expect(r.errorMessage).toBeNull();
      expect(executionRowsDao.allForExecution(r.id)).toHaveLength(7000);
    });
  });

  test("a run that could not check everyone is not compared, and the next full run compares with the last full one", async () => {
    const job = makeJob({ name: "Phone reliance diff", reportType: "phone-mfa-reliance", conditionalRules: { mode: "always" } });
    const email = capturingEmail();
    const now = new Date().toISOString();
    const phoneOnly = [{ "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: now }];
    const movedOn = [
      { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: "2020-01-01T00:00:00Z" },
      { "@odata.type": "#microsoft.graph.fido2AuthenticationMethod", lastUsedDateTime: now },
    ];
    const tenant = (methods: Record<string, unknown[] | undefined>): GraphTransport => ({
      get: async (path: string) => {
        const bare = path.split("?")[0];
        if (bare.endsWith("userRegistrationDetails")) return { value: ["x", "y"].map((id) => ({ id, userPrincipalName: `${id}@contoso.com`, userType: "member", methodsRegistered: ["mobilePhone"] })) as never[], latencyMs: 1 };
        if (bare === "/users") return { value: [], latencyMs: 1 };
        const list = methods[bare.split("/")[2]];
        if (!list) throw new GraphApiError("Forbidden", { graphStatus: 403 });
        return { value: list as never[], latencyMs: 1 };
      },
    });
    const diffLog = (id: string) => logsDao.forExecution(id).find((l) => l.message.startsWith("Row diff"))?.message;
    // Run 1 (complete): x has moved on to a passkey, y is flagged.
    await runJob(job, { transport: tenant({ x: movedOn, y: phoneOnly }), email: email.transport, canSendEmail: true });
    // Run 2: x can't be read and shows as "Not checked": nothing is compared, and the email says why.
    const r2 = await runJob(job, { transport: tenant({ y: phoneOnly }), email: email.transport, canSendEmail: true });
    expect(diffLog(r2.id)).toStartWith("Row diff: not compared");
    expect(r2.outputHtml).toContain("could not be checked");
    // The run page still shows what this run found, including the user it could not check.
    expect(executionRowsDao.forExecution(r2.id).map((r) => r.status).sort()).toEqual(["Not checked", "Phone only registered"]);
    // Run 3: x is read again and not flagged; compared with run 1, so x is never called resolved.
    const r3 = await runJob(job, { transport: tenant({ x: movedOn, y: phoneOnly }), email: email.transport, canSendEmail: true });
    expect(diffLog(r3.id)).toStartWith("Row diff: 0 added, 0 removed");
    // Run 4: y can't be read: not "resolved" ...
    const r4 = await runJob(job, { transport: tenant({ x: movedOn }), email: email.transport, canSendEmail: true });
    expect(diffLog(r4.id)).toStartWith("Row diff: not compared");
    // ... and run 5 compares with run 3: y is flagged again, not "new".
    const r5 = await runJob(job, { transport: tenant({ x: movedOn, y: phoneOnly }), email: email.transport, canSendEmail: true });
    expect(diffLog(r5.id)).toStartWith("Row diff: 0 added, 0 removed");
  });

  test("change alerts are not evaluated on an incomplete run, and later runs compare only with complete ones", async () => {
    const regs = (ids: string[]) => ids.map((id) => ({ id, userPrincipalName: `${id}@contoso.com`, userType: "member", methodsRegistered: ["mobilePhone"] }));
    const tenant = (ids: string[], unreadable: string[] = []): GraphTransport => ({
      get: async (path: string) => {
        const bare = path.split("?")[0];
        if (bare.endsWith("userRegistrationDetails")) return { value: regs(ids) as never[], latencyMs: 1 };
        if (bare === "/users") return { value: [], latencyMs: 1 };
        const id = bare.split("/")[2];
        if (unreadable.includes(id)) throw new GraphApiError("Forbidden", { graphStatus: 403 });
        return { value: [{ "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: new Date().toISOString() }] as never[], latencyMs: 1 };
      },
    });
    const deps = { email: capturingEmail().transport, canSendEmail: true };
    for (const mode of ["count_changed", "anomaly", "new_items"] as const) {
      const job = makeJob({ name: `Incomplete ${mode}`, reportType: "phone-mfa-reliance", conditionalRules: { mode } });
      await runJob(job, { ...deps, transport: tenant(["a", "b", "c"]) });
      const partial = await runJob(job, { ...deps, transport: tenant(["a", "b", "c"], ["b", "c"]) });
      expect(partial.status).toBe("suppressed");
      expect(partial.suppressionReason).toContain("could not be checked");
    }
    // metric_delta: the partial run (count 1) is neither alerted on nor the next run's "previous".
    const job = makeJob({ name: "Incomplete delta", reportType: "phone-mfa-reliance", conditionalRules: { mode: "metric_delta", metric: "count", direction: "either", delta: 1 } });
    await runJob(job, { ...deps, transport: tenant(["a", "b", "c"]) });
    const partial = await runJob(job, { ...deps, transport: tenant(["a", "b", "c"], ["b", "c"]) });
    expect(partial.suppressionReason).toContain("could not be checked");
    const full = await runJob(job, { ...deps, transport: tenant(["a", "b", "c"]) });
    expect(full.suppressionReason).toContain("(3→3)");
  });

  test("an incomplete run lists every user it could not check in the run log, and the email says the trend was not evaluated", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `u${i}`);
    const job = makeJob({ name: "Phone reliance many unreadable", reportType: "phone-mfa-reliance", conditionalRules: { mode: "always" } });
    const transport = (unreadable: boolean): GraphTransport => ({
      get: async (path: string) => {
        const bare = path.split("?")[0];
        if (bare.endsWith("userRegistrationDetails")) return { value: ids.map((id) => ({ id, userPrincipalName: `${id}@contoso.com`, userType: "member", methodsRegistered: ["mobilePhone"] })) as never[], latencyMs: 1 };
        if (bare === "/users") return { value: [], latencyMs: 1 };
        if (unreadable) throw new GraphApiError("Forbidden", { graphStatus: 403 });
        return { value: [{ "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: new Date().toISOString() }] as never[], latencyMs: 1 };
      },
    });
    const deps = { email: capturingEmail().transport, canSendEmail: true };
    await runJob(job, { ...deps, transport: transport(false) });
    const r = await runJob(job, { ...deps, transport: transport(true) });
    // The table holds 50; the run log names all 51.
    const notChecked = logsDao.forExecution(r.id).filter((l) => l.message.startsWith("Not checked"));
    expect(notChecked).toHaveLength(1);
    expect(notChecked[0].message).toStartWith("Not checked (51): Forbidden (403):");
    for (const id of ids) expect(notChecked[0].message).toContain(`/users/${id}/authentication/methods`);
    expect(r.outputHtml).toContain("Not evaluated");
    expect(r.outputHtml).not.toMatch(/[▲▼■] 0%/);
  });

  test("new_items suppresses when the identical row set repeats", async () => {
    const job = makeJob({ name: "Diff stable", conditionalRules: { mode: "new_items" } });
    const email = capturingEmail();
    await runJob(job, { transport: transportWith(failedSignInsFor([10, 11])), email: email.transport, canSendEmail: true });
    // Same identities again → 0 added → suppressed.
    const r2 = await runJob(job, { transport: transportWith(failedSignInsFor([10, 11])), email: email.transport, canSendEmail: true });
    expect(r2.status).toBe("suppressed");
    expect(r2.suppressionReason).toContain("no new items");
  });

  test("prunes execution-row snapshots on the same daily cadence", async () => {
    const job = makeJob({ name: "Diff prune", conditionalRules: { mode: "always" } });
    const future = new Date(Date.now() + 20 * 86_400_000);
    const deps = { transport: transportWith(failedSignInsFor([20])), email: capturingEmail().transport, canSendEmail: true, now: () => future };
    const spy = spyOn(executionRowsDao, "prune");
    spy.mockClear();
    await runJob(job, deps);
    await runJob(job, deps);
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();
  });

  test("anomaly condition sends when count deviates from baseline", async () => {
    const job = makeJob({ conditionalRules: { mode: "anomaly" } });
    // Seed a low, stable baseline history.
    for (const v of [2, 3, 2, 3, 2]) baselinesDao.record(job.id, "count", v);
    const email = capturingEmail();
    const exec = await runJob(job, {
      transport: transportWith(failedSignIns(80)), // far above baseline
      email: email.transport,
      canSendEmail: true,
    });
    expect(exec.status).toBe("success");
    expect(exec.outputHtml).toContain("Anomaly detected");
    expect(email.sent).toHaveLength(1);
  });

  // spec-alerting: metric_delta on the primary count. The first run records a
  // baseline (suppressed); a later run that drops by ≥ delta alerts.
  test("metric_delta alerts when the metric drops past the threshold", async () => {
    const job = makeJob({ name: "Delta drop", conditionalRules: { mode: "metric_delta", metric: "count", direction: "drop", delta: 5 } });
    const email = capturingEmail();
    // Run 1: count 10 — no prior, baseline recorded, suppressed.
    const r1 = await runJob(job, { transport: transportWith(failedSignInsFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), email: email.transport, canSendEmail: true });
    expect(r1.status).toBe("suppressed");
    expect(r1.suppressionReason).toContain("baseline");
    // Run 2: count 4 — dropped 6 (≥5) → alert.
    const r2 = await runJob(job, { transport: transportWith(failedSignInsFor([1, 2, 3, 4])), email: email.transport, canSendEmail: true });
    expect(r2.status).toBe("success");
    expect(r2.emailSent).toBe(true);
    // Run 3: count 3 — dropped only 1 (<5) → suppressed.
    const r3 = await runJob(job, { transport: transportWith(failedSignInsFor([1, 2, 3])), email: email.transport, canSendEmail: true });
    expect(r3.status).toBe("suppressed");
    expect(r3.suppressionReason).toContain("under drop threshold");
  });

  // spec-alerting: a maintenance window mutes the send but the run still executes
  // and persists as suppressed (forensic record, AC6).
  test("maintenance window mutes the send but the run still persists", async () => {
    const now = Date.now();
    const win = maintenanceWindowsDao.create({
      name: "Migration", kind: "oneoff",
      startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 3_600_000).toISOString(),
    });
    const job = makeJob({ name: "Muted job", conditionalRules: { mode: "always" } });
    const email = capturingEmail();
    const exec = await runJob(job, { transport: transportWith(failedSignInsFor([1, 2, 3])), email: email.transport, canSendEmail: true });
    expect(exec.status).toBe("suppressed");
    expect(exec.suppressionReason).toContain("maintenance window");
    expect(exec.emailSent).toBe(false);
    expect(email.sent).toHaveLength(0);
    expect(exec.recordsProcessed).toBe(3); // ran, computed, persisted — not skipped
    maintenanceWindowsDao.delete(win.id); // isolation
  });
});
for (const threshold of [0, 3]) {
  test(`report failures reach overlapping alerts once per run, threshold ${threshold}`, async () => {
    settingsDao.update({ alertThreshold: threshold });
    const job = makeJob({}, "failed", ["ops@example.org", "fail@example.org"]);
    alertsDao.create({ name: `all ${job.id}`, covers: { all:false, kinds:[], ids:{report:[job.id],automation:[],investigation:[]} }, userIds:[], emails:["OPS@example.org", "all@example.org"], when:"every_run" });
    const email = capturingEmail();
    for (let i = 1; i <= 4; i++) {
      const exec = await runJob(job, {transport:{get:async()=>{throw new Error("test failure")}},email:email.transport,canSendEmail:true});
      expect(exec.status).toBe("failed");
      expect(email.sent).toHaveLength(i);
      expect([...email.sent[i-1].to].sort()).toEqual(["all@example.org","fail@example.org","ops@example.org"]);
      expect(email.sent[i-1].subject.includes("×")).toBe(i === threshold);
    }
  });
}
