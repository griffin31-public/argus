import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-rollback-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { auditDao } = await import("../src/db/dao/audit");
const { automationActionsDao, automationLogsDao, automationPoliciesDao, automationRunsDao } = await import("../src/db/dao/automations");
const { runAutomationPolicy, rollbackAutomationAction } = await import("../src/services/automations/engine");
const { liveAutomationGraphTransport } = await import("../src/services/graph/automation-client");
const { POST } = await import("../src/app/api/automations/actions/[actionId]/rollback/route");
import type { AutomationAction } from "../src/db/schema";
import type { AutomationGraphTransport } from "../src/services/automations/types";

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const USER = "aaaaaaaa-0000-0000-0000-0000000000a1";
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** One idle account. Set `down` to make Graph refuse every write. */
function tenant() {
  const state = { accountEnabled: true, down: false };
  const writes: string[] = [];
  const write = (method: string, path: string) => {
    if (state.down) throw new Error("Graph 503: service unavailable");
    writes.push(`${method} ${path}`);
  };
  const transport: AutomationGraphTransport = {
    // Only the user read answers; role and group reads find no admins.
    get: async <T,>(path: string) => ({
      value: (path.startsWith("/users")
        ? [{ id: USER, userPrincipalName: "idle@contoso.example", displayName: "Idle", accountEnabled: true, userType: "Member", createdDateTime: daysAgo(900), signInActivity: { lastSignInDateTime: daysAgo(400) } }]
        : []) as T[],
      latencyMs: 1,
    }),
    getOne: async <T,>() => ({ data: {} as T, latencyMs: 1 }),
    post: async <T,>(path: string) => (write("POST", path), { data: {} as T, latencyMs: 1 }),
    patch: async <T,>(path: string, body: unknown) => {
      write("PATCH", path);
      state.accountEnabled = (body as { accountEnabled: boolean }).accountEnabled;
      return { data: {} as T, latencyMs: 1 };
    },
    delete: async (path: string) => (write("DELETE", path), { latencyMs: 1 }),
  };
  return { transport, state, writes };
}

const quietDeps = { canSendEmail: false, resolveRecipients: () => [], dispatchWebhooks: async () => [] };

const createPolicy = () =>
  automationPoliciesDao.create({
    name: `idle ${crypto.randomUUID()}`,
    automationType: "inactive-user-disable",
    mode: "audit",
    params: {},
    scheduleType: "manual",
    maxActionsPerRun: 50,
  });

async function disabledAccount(modeOverride: "audit" | "enforce" = "enforce") {
  const t = tenant();
  const policy = createPolicy();
  const run = await runAutomationPolicy(policy, { ...quietDeps, transport: t.transport, modeOverride });
  const [action] = automationActionsDao.forRun(run.id);
  t.writes.length = 0;
  return { t, policy, run, action: action! };
}

/** A finished run holding one action exactly as given. */
function storedAction(fields: Partial<AutomationAction>) {
  const policy = createPolicy();
  const at = new Date().toISOString();
  const run = automationRunsDao.create({ policyId: policy.id, mode: "enforce", trigger: "manual", status: "success", startedAt: at });
  const id = crypto.randomUUID();
  automationRunsDao.finalize(run.id, { endedAt: at }, [], [{
    id, runId: run.id, policyId: policy.id, targetType: "user", targetId: USER, targetLabel: "idle@contoso.example",
    actionType: "disable_inactive_user", status: "applied", reason: "test", beforeState: { accountEnabled: true },
    afterState: { accountEnabled: false }, createdAt: at,
    rollbackPayload: { method: "PATCH", path: `/users/${USER}`, body: { accountEnabled: true }, description: "Re-enable" },
    ...fields,
  }]);
  return { id, policy };
}

const rollbackRuns = (policyId: string) => automationRunsDao.forPolicy(policyId).filter((r) => r.mode === "rollback");
const rollbackAudits = (actionId: string) =>
  auditDao.list(500).filter((a) => a.action === "automation_action_rollback" && (a.detail as { actionId?: string }).actionId === actionId);

describe("a rollback that works", () => {
  test("is recorded as its own run, with a log line and an audit entry, and leaves the Enforce run alone", async () => {
    const { t, policy, run, action } = await disabledAccount();
    expect(t.state.accountEnabled).toBe(false);
    const enforceBefore = automationRunsDao.findById(run.id);

    const rb = await rollbackAutomationAction(action.id, { transport: t.transport });

    expect(t.state.accountEnabled).toBe(true);
    expect(rb.run).toMatchObject({ policyId: policy.id, mode: "rollback", trigger: "rollback", status: "success", appliedCount: 1, failedCount: 0 });
    expect(rb.run.endedAt).not.toBeNull();
    expect(rb.run.summaryText).toContain("idle@contoso.example");
    expect(automationLogsDao.forRun(rb.run.id)).toMatchObject([{ level: "info", message: expect.stringContaining(`PATCH /users/${USER}`) }]);
    expect(rollbackAudits(action.id)).toMatchObject([
      { outcome: "success", detail: { policyId: policy.id, method: "PATCH", path: `/users/${USER}` } },
    ]);
    expect(automationActionsDao.findById(action.id)).toMatchObject({
      status: "rolled_back", beforeState: action.beforeState, afterState: action.afterState, rollbackPayload: action.rollbackPayload,
    });
    expect(automationRunsDao.findById(run.id)).toEqual(enforceBefore);
  });

  test("still works after the automation is disabled or deleted", async () => {
    const disabled = await disabledAccount();
    automationPoliciesDao.update(disabled.policy.id, { status: "disabled" });
    await rollbackAutomationAction(disabled.action.id, { transport: disabled.t.transport });
    expect(disabled.t.state.accountEnabled).toBe(true);

    const deleted = await disabledAccount();
    automationPoliciesDao.delete(deleted.policy.id);
    expect(automationPoliciesDao.findById(deleted.policy.id)).toBeUndefined();
    await rollbackAutomationAction(deleted.action.id, { transport: deleted.t.transport });
    expect(deleted.t.state.accountEnabled).toBe(true);
  });

  test("works for a change that landed before its run was interrupted", async () => {
    const t = tenant();
    const { policy, id } = storedAction({});
    const action = automationActionsDao.findById(id)!;
    automationRunsDao.update(action.runId, { endedAt: null, status: "warning" });
    await expect(rollbackAutomationAction(id, { transport: t.transport })).rejects.toThrow("Wait for the automation run");

    automationRunsDao.reconcileInterrupted(new Date(Date.now() + 1_000).toISOString());
    expect(automationRunsDao.findById(action.runId)?.status).toBe("interrupted");
    await rollbackAutomationAction(id, { transport: t.transport });
    expect(t.writes).toEqual([`PATCH /users/${USER}`]);
    expect(rollbackRuns(policy.id)).toHaveLength(1);
  });
});

describe("a rollback Graph refuses", () => {
  test("keeps the change applied, records the failure, and can be tried again", async () => {
    const { t, policy, action } = await disabledAccount();
    t.state.down = true;

    await expect(rollbackAutomationAction(action.id, { transport: t.transport })).rejects.toThrow("Graph 503");

    expect(automationActionsDao.findById(action.id)).toEqual(action);
    const [failed] = rollbackRuns(policy.id);
    expect(failed).toMatchObject({ status: "failed", appliedCount: 0, failedCount: 1, errorMessage: expect.stringContaining("Graph 503") });
    expect(automationRunsDao.findById(failed!.id)?.endedAt).not.toBeNull();
    expect(automationLogsDao.forRun(failed!.id)).toMatchObject([{ level: "error", message: expect.stringContaining("Graph 503") }]);
    expect(rollbackAudits(action.id)).toMatchObject([{ outcome: "error", detail: { error: expect.stringContaining("Graph 503") } }]);

    t.state.down = false;
    const retry = await rollbackAutomationAction(action.id, { transport: t.transport });
    expect(retry.action.status).toBe("rolled_back");
    expect(t.state.accountEnabled).toBe(true);
    expect(rollbackRuns(policy.id).map((r) => r.status).sort()).toEqual(["failed", "success"]);
  });
});

describe("a rollback Argus refuses sends nothing to Graph and records no run", () => {
  test("an action that was already rolled back", async () => {
    const { t, policy, action } = await disabledAccount();
    await rollbackAutomationAction(action.id, { transport: t.transport });
    await expect(rollbackAutomationAction(action.id, { transport: t.transport })).rejects.toThrow("current status: rolled_back");
    expect(t.writes).toHaveLength(1);
    expect(rollbackRuns(policy.id)).toHaveLength(1);
  });

  test("a change that was only planned by an audit run", async () => {
    const { t, policy, action } = await disabledAccount("audit");
    expect(action.rollbackPayload).not.toBeNull();
    await expect(rollbackAutomationAction(action.id, { transport: t.transport })).rejects.toThrow("current status: planned");
    expect(t.writes).toEqual([]);
    expect(rollbackRuns(policy.id)).toEqual([]);
  });

  for (const [name, fields, message] of [
    ["a skipped action", { status: "skipped" }, "current status: skipped"],
    ["an action whose outcome was never confirmed", { status: "unconfirmed" }, "current status: unconfirmed"],
    ["a failed action that changed nothing", { status: "failed", afterState: null }, "current status: failed"],
    ["an applied change that has no rollback", { rollbackPayload: null, irreversible: true }, "does not have a reversible"],
  ] as const) {
    test(name, async () => {
      const t = tenant();
      const { id, policy } = storedAction(fields);
      await expect(rollbackAutomationAction(id, { transport: t.transport })).rejects.toThrow(message);
      expect(t.writes).toEqual([]);
      expect(rollbackRuns(policy.id)).toEqual([]);
      expect(automationActionsDao.findById(id)?.status).toBe("status" in fields ? fields.status : "applied");
    });
  }
});

describe("POST /api/automations/actions/:actionId/rollback", () => {
  const spies: Array<{ mockRestore(): void }> = [];
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  /** The route always uses the live transport, so its writes are redirected to the fake tenant. */
  const call = (actionId: string, t: ReturnType<typeof tenant>) => {
    spies.push(
      spyOn(liveAutomationGraphTransport, "patch").mockImplementation(t.transport.patch as never),
      spyOn(liveAutomationGraphTransport, "post").mockImplementation(t.transport.post as never),
      spyOn(liveAutomationGraphTransport, "delete").mockImplementation(t.transport.delete as never),
    );
    const req = new Request(`http://localhost/api/automations/actions/${actionId}/rollback`, {
      method: "POST",
      headers: { "x-argus-user": "dana" },
    });
    return POST(req, { params: Promise.resolve({ actionId }) });
  };
  const decisions = (actionId: string) =>
    auditDao.list(500).filter((a) => a.action === "automation.rollback" && (a.detail as { actionId?: string }).actionId === actionId);

  test("undoes the change and records who asked for it", async () => {
    const { t, policy, action } = await disabledAccount();
    const res = await call(action.id, t);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { action: AutomationAction; run: { id: string } } };
    expect(data.action).toMatchObject({ id: action.id, status: "rolled_back" });
    expect(t.state.accountEnabled).toBe(true);
    expect(decisions(action.id)).toMatchObject([{ outcome: "success", detail: { actor: "dana", policyId: policy.id, runId: data.run.id } }]);
  });

  test("answers 404 for an unknown action, 409 for a second rollback and 400 for a change with no rollback", async () => {
    const { t, action } = await disabledAccount();
    expect((await call(crypto.randomUUID(), t)).status).toBe(404);
    expect((await call(action.id, t)).status).toBe(200);
    expect((await call(action.id, t)).status).toBe(409);
    expect(decisions(action.id)).toHaveLength(1);

    const { id } = storedAction({ rollbackPayload: null, irreversible: true });
    expect((await call(id, t)).status).toBe(400);
    expect(decisions(id)).toEqual([]);
    expect(t.writes).toHaveLength(1);
  });

  test("answers with an error and records no decision when Graph refuses", async () => {
    const { t, action } = await disabledAccount();
    t.state.down = true;
    const res = await call(action.id, t);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(decisions(action.id)).toEqual([]);
    expect(automationActionsDao.findById(action.id)?.status).toBe("applied");
  });
});
