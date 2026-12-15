import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-irreversible-gate-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { automationPoliciesDao, automationActionsDao } = await import("../src/db/dao/automations");
const { runAutomationPolicy } = await import("../src/services/automations/engine");
import type { AutomationGraphTransport } from "../src/services/automations/types";

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/**
 * An irreversible change (no rollback) only runs in Enforce for a target that the
 * latest reviewed Audit run of the same settings already listed. New targets are
 * held, so nothing Argus cannot undo happens to an object nobody has seen.
 */

const DEVICE = (n: number) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const longAgo = "2020-01-01T00:00:00Z";

/** Intune devices that stopped syncing (each an irreversible retire), and one stale Entra device (report-only). */
function tenant(devices: Array<{ id: string }>) {
  const writes: string[] = [];
  const transport: AutomationGraphTransport = {
    get: async <T,>(path: string) => {
      const p = path.split("?")[0];
      const value = p === "/deviceManagement/managedDevices"
        ? devices.map((d) => ({ ...d, deviceName: `PC ${d.id.slice(-2)}`, operatingSystem: "Windows", lastSyncDateTime: longAgo }))
        : p === "/devices"
          ? [{ id: "entra-1", deviceId: "dev-1", displayName: "Old laptop", approximateLastSignInDateTime: longAgo, onPremisesSyncEnabled: false, physicalIds: [] }]
          : [];
      return { value: value as T[], latencyMs: 1 };
    },
    getOne: async <T,>() => ({ data: {} as T, latencyMs: 1 }),
    post: async <T,>(path: string) => (writes.push(`POST ${path}`), { data: {} as T, latencyMs: 1 }),
    patch: async <T,>(path: string) => (writes.push(`PATCH ${path}`), { data: {} as T, latencyMs: 1 }),
    delete: async (path: string) => (writes.push(`DELETE ${path}`), { latencyMs: 1 }),
  };
  return { transport, writes };
}

const quietDeps = {
  canSendEmail: false,
  resolveRecipients: () => [],
  dispatchWebhooks: async () => [],
};

function policy() {
  return automationPoliciesDao.create({
    name: `devices ${crypto.randomUUID()}`,
    automationType: "stale-device-hygiene",
    mode: "audit",
    params: { retireIntuneAfterDays: 30, deleteEntraAfterDays: 60, excludedDeviceNames: [] },
    scheduleType: "manual",
    maxActionsPerRun: 50,
  });
}

describe("irreversible changes need a reviewed audit", () => {
  test("enforce without any audit holds every irreversible change", async () => {
    const t = tenant([{ id: DEVICE(1) }]);
    const run = await runAutomationPolicy(policy(), { ...quietDeps, transport: t.transport, modeOverride: "enforce" });
    const actions = automationActionsDao.forRun(run.id);
    const writes = actions.filter((a) => a.irreversible);
    expect(writes).toHaveLength(1);
    expect(t.writes).toEqual([]);
    for (const a of writes) {
      expect(a.status).toBe("skipped");
      expect(a.errorMessage).toMatch(/audit/i);
    }
    const findings = actions.filter((a) => a.actionType === "report_stale_entra_device");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ status: "skipped", irreversible: false, errorMessage: null });
  });

  test("targets listed by the reviewed audit are applied; new ones are held", async () => {
    const p = policy();
    await runAutomationPolicy(p, { ...quietDeps, transport: tenant([{ id: DEVICE(1) }]).transport });

    const t = tenant([{ id: DEVICE(1) }, { id: DEVICE(2) }]);
    const run = await runAutomationPolicy(p, { ...quietDeps, transport: t.transport, modeOverride: "enforce" });
    const actions = automationActionsDao.forRun(run.id);
    const byDevice = (id: string) => actions.filter((a) => a.irreversible && a.targetId === id);

    expect(byDevice(DEVICE(1))).toHaveLength(1);
    expect(byDevice(DEVICE(2))).toHaveLength(1);
    expect(byDevice(DEVICE(1)).every((a) => a.status === "applied")).toBe(true);
    expect(byDevice(DEVICE(2)).every((a) => a.status === "skipped")).toBe(true);
    const findings = actions.filter((a) => a.actionType === "report_stale_entra_device");
    expect(findings.every((a) => a.status === "skipped" && a.errorMessage === null)).toBe(true);
    expect(t.writes.some((w) => w.includes(DEVICE(2)))).toBe(false);
    expect(t.writes).toContain(`POST /deviceManagement/managedDevices/${DEVICE(1)}/retire`);
  });
});
