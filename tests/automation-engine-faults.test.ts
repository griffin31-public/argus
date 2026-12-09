import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-engine-faults-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "6".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { automationPoliciesDao, automationActionsDao } = await import("../src/db/dao/automations");
const { settingsDao } = await import("../src/db/dao/settings");
const { runAutomationPolicy } = await import("../src/services/automations/engine");
import type { AutomationGraphTransport } from "../src/services/automations/types";

beforeAll(() => {
  runMigrations();
  settingsDao.update({ fromAddress: "argus@contoso.com" });
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const USER = "aaaaaaaa-0000-0000-0000-0000000000b1";
const LEAVER = { id: USER, userPrincipalName: "leaver@contoso.com", displayName: "Leaver", onPremisesSyncEnabled: null, employeeLeaveDateTime: "2026-01-01T00:00:00Z" };

/** One leaver; `truncate` marks reads whose path starts with it as cut off at the page cap. */
function tenant(truncate?: string) {
  const writes: string[] = [];
  const transport: AutomationGraphTransport = {
    get: async <T,>(path: string) => ({
      value: (path.startsWith("/users") ? [LEAVER] : []) as T[],
      latencyMs: 1,
      ...(truncate && path.startsWith(truncate) ? { truncated: true } : {}),
    }),
    getOne: async <T,>() => ({ data: {} as T, latencyMs: 1 }),
    post: async <T,>(path: string) => (writes.push(`POST ${path}`), { data: {} as T, latencyMs: 1 }),
    patch: async <T,>(path: string) => (writes.push(`PATCH ${path}`), { data: {} as T, latencyMs: 1 }),
    delete: async (path: string) => (writes.push(`DELETE ${path}`), { latencyMs: 1 }),
  };
  return { transport, writes };
}

function leaverPolicy() {
  return automationPoliciesDao.create({
    name: `leaver ${crypto.randomUUID()}`,
    automationType: "leaver-offboarding",
    mode: "audit",
    params: { graceDays: 0, excludedUserUpns: [] },
    scheduleType: "manual",
    maxActionsPerRun: 50,
    recipients: ["sec@contoso.com"],
    notifyOn: "always",
  });
}

const quiet = {
  canSendEmail: false,
  resolveRecipients: async () => ({ emails: [], groups: [], warnings: [] }) as never,
  dispatchWebhooks: async () => [],
};

describe("a cut-off Graph read", () => {
  test("of an exclusion list (privileged admins) fails the plan before any write", async () => {
    const t = tenant("/roleManagement/directory/roleAssignments");
    const run = await runAutomationPolicy(leaverPolicy(), { ...quiet, transport: t.transport, modeOverride: "enforce" });
    expect(run.status).toBe("failed");
    expect(run.errorMessage).toContain("more items than Argus reads in one run");
    expect(t.writes).toEqual([]);
  });

  test("of the main list still plans, and the summary says only part was checked", async () => {
    const t = tenant("/users");
    const run = await runAutomationPolicy(leaverPolicy(), { ...quiet, transport: t.transport });
    expect(run.plannedCount).toBeGreaterThan(0);
    expect(run.summaryText).toContain("only the first part was checked");
  });
});

describe("a notification failure after Enforce applied changes", () => {
  test("keeps the run's result and does not throw or disable the policy", async () => {
    const t = tenant();
    const policy = leaverPolicy();
    const run = await runAutomationPolicy(policy, {
      ...quiet,
      canSendEmail: true,
      transport: t.transport,
      modeOverride: "enforce",
      enforceLease: { arm: () => true, isOwned: () => true },
      resolveRecipients: async () => {
        throw new Error("recipient group lookup failed");
      },
    });
    expect(run.appliedCount).toBe(1);
    expect(run.status).toBe("success");
    expect(automationActionsDao.forRun(run.id).map((a) => a.status)).toEqual(["applied"]);
    expect(t.writes.length).toBeGreaterThan(0);
    expect(automationPoliciesDao.findById(policy.id)?.status).not.toBe("disabled");
  });
});
