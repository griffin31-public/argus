import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-partial-apply-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { automationPoliciesDao, automationActionsDao } = await import("../src/db/dao/automations");
const { runAutomationPolicy, rollbackAutomationAction } = await import("../src/services/automations/engine");
import type { AutomationGraphTransport } from "../src/services/automations/types";

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const USER = "aaaaaaaa-0000-0000-0000-0000000000a1";

/** One leaver whose account is enabled. `failOn` makes that write throw. */
function tenant(failOn: "PATCH" | "POST") {
  const state = { accountEnabled: true };
  const writes: string[] = [];
  const fail = (method: string, path: string) => {
    if (method === failOn && !writes.some((w) => w.startsWith("ROLLBACK"))) throw new Error(`Graph 503 on ${method} ${path}`);
  };
  const transport: AutomationGraphTransport = {
    // Only the user read answers; role and group reads find no admins.
    get: async <T,>(path: string) => ({
      value: (!path.startsWith("/users") ? [] : [{ id: USER, userPrincipalName: "leaver@contoso.com", displayName: "Leaver", onPremisesSyncEnabled: null, employeeLeaveDateTime: "2026-01-01T00:00:00Z" }]) as T[],
      latencyMs: 1,
    }),
    getOne: async <T,>() => ({ data: {} as T, latencyMs: 1 }),
    post: async <T,>(path: string) => {
      fail("POST", path);
      writes.push(`POST ${path}`);
      return { data: {} as T, latencyMs: 1 };
    },
    patch: async <T,>(path: string, body: unknown) => {
      fail("PATCH", path);
      writes.push(`PATCH ${path}`);
      state.accountEnabled = (body as { accountEnabled: boolean }).accountEnabled;
      return { data: {} as T, latencyMs: 1 };
    },
    delete: async (path: string) => (writes.push(`DELETE ${path}`), { latencyMs: 1 }),
  };
  return { transport, state, writes };
}

const quietDeps = {
  canSendEmail: false,
  resolveRecipients: async () => ({ emails: [], groups: [], warnings: [] }) as never,
  dispatchWebhooks: async () => [],
};

async function enforceLeaver(t: ReturnType<typeof tenant>) {
  const policy = automationPoliciesDao.create({
    name: `leaver ${crypto.randomUUID()}`,
    automationType: "leaver-offboarding",
    mode: "audit",
    params: { graceDays: 0, excludedUserUpns: [] },
    scheduleType: "manual",
    maxActionsPerRun: 50,
  });
  const run = await runAutomationPolicy(policy, { ...quietDeps, transport: t.transport, modeOverride: "enforce" });
  const [action] = automationActionsDao.forRun(run.id);
  return { run, action: action! };
}

describe("an action whose first write lands and a later one fails", () => {
  test("is recorded as partially applied, names the completed write, and can be rolled back", async () => {
    const t = tenant("POST");
    const { run, action } = await enforceLeaver(t);

    expect(run.failedCount).toBe(1);
    expect(t.state.accountEnabled).toBe(false);
    expect(action.status).toBe("failed");
    expect(action.afterState).toMatchObject({ partial: true, completedWrites: [`PATCH /users/${USER}`] });
    expect(action.errorMessage).toContain(`PATCH /users/${USER}`);
    expect(action.errorMessage).toContain("Graph 503");
    expect(action.rollbackPayload).not.toBeNull();

    t.writes.push("ROLLBACK");
    const rb = await rollbackAutomationAction(action.id, { transport: t.transport });
    expect(rb.action.status).toBe("rolled_back");
    expect(t.state.accountEnabled).toBe(true);
  });

  test("a failure before any write keeps the action non-rollbackable", async () => {
    const t = tenant("PATCH");
    const { action } = await enforceLeaver(t);

    expect(action.status).toBe("failed");
    expect(t.writes).toEqual([]);
    expect(action.afterState).toBeNull();
    await expect(rollbackAutomationAction(action.id, { transport: t.transport })).rejects.toThrow(/applied/);
  });
});
