import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-rollback-restores-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { automationPoliciesDao, automationActionsDao, automationRunsDao } = await import("../src/db/dao/automations");
const { defaultParamsForAutomation, listAutomations } = await import("../src/services/automations/registry");
const { runAutomationPolicy, rollbackAutomationAction } = await import("../src/services/automations/engine");
import type { AutomationGraphTransport } from "../src/services/automations/types";
import { AUTOMATION_SCENARIOS, type AutomationScenario } from "./golden/automation-scenarios";
import { NOW } from "./golden/clock";

/**
 * A rollback must put back what Enforce changed. For every reversible change in the
 * golden scenarios, this works out the undo request from the write Enforce really sent
 * and the object the fake tenant held before it, then compares it with the request the
 * rollback sends. The stored rollbackPayload is never used to build the expectation.
 */

beforeAll(() => {
  setSystemTime(NOW);
  runMigrations();
});
afterAll(() => {
  setSystemTime();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Row = Record<string, unknown>;
type Write = { method: "POST" | "PATCH" | "DELETE"; path: string; body?: unknown };

const DIRECTORY_OBJECT = "https://graph.microsoft.com/v1.0/directoryObjects/";
/** Graph's own default when a user or service principal is read without this property. */
const GRAPH_DEFAULTS: Row = { accountEnabled: true };

/** Every reversible change in the catalog. A new one belongs here once a scenario covers it. */
const REVERSIBLE = [
  "break-glass-ca-exclusion-guardrail exclude_breakglass_principals",
  "ca-baseline-and-named-location-guardrail enable_ca_policy",
  "ca-baseline-and-named-location-guardrail sync_named_location_cidrs",
  "disabled-user-cleanup soft_delete_user",
  "disabled-user-license-group-reclaim reclaim_direct_licenses",
  "disabled-user-license-group-reclaim remove_group_member",
  "dormant-user-license-reclaim reclaim_dormant_skus",
  "external-mailbox-forwarding-remediation delete_forwarding_rule",
  "external-mailbox-forwarding-remediation disable_forwarding_rule",
  "high-risk-user-containment contain_risky_user",
  "inactive-user-disable disable_inactive_user",
  "joiner-mover-group-sync add_group_member",
  "joiner-mover-group-sync remove_group_member",
  "leaver-offboarding disable_and_revoke_sessions",
  "privileged-role-drift-guard remove_unauthorized_role_assignment",
  "risky-oauth-consent-revocation revoke_oauth2_grant",
  "risky-workload-identity-containment contain_risky_service_principal",
  "stale-b2b-guest-cleanup delete_stale_guest",
  "stale-b2b-guest-cleanup disable_stale_guest",
  "tenant-authorization-policy-guardrail harden_authorization_policy",
  "unsupported-os-lifecycle add_group_member",
  "unsupported-os-lifecycle remove_group_member",
];

function tenant(scenario: AutomationScenario) {
  const writes: Write[] = [];
  /** What each object looked like before Enforce, by id and (for single reads) by path. */
  const before = new Map<string, Row>();
  const read = (path: string): unknown => {
    const v = scenario.read(path);
    const answer = structuredClone(typeof v === "function" ? (v as () => unknown)() : v);
    const rows = (Array.isArray(answer) ? answer : [answer]).filter((r): r is Row => typeof r === "object" && r !== null);
    for (const row of rows) {
      if (typeof row.id === "string") before.set(row.id, { ...before.get(row.id), ...structuredClone(row) });
      if (!Array.isArray(answer)) before.set(path.split("?")[0]!, structuredClone(row));
    }
    return answer;
  };
  const transport: AutomationGraphTransport = {
    get: async <T,>(path: string) => {
      const v = read(path);
      return { value: (Array.isArray(v) ? v : []) as T[], latencyMs: 0 };
    },
    getOne: async <T,>(path: string) => ({ data: (read(path) ?? {}) as T, latencyMs: 0 }),
    post: async <T,>(path: string, body?: unknown) => (writes.push({ method: "POST", path, body }), { data: {} as T, latencyMs: 0 }),
    patch: async <T,>(path: string, body: unknown) => (writes.push({ method: "PATCH", path, body }), { data: {} as T, latencyMs: 0 }),
    delete: async (path: string) => (writes.push({ method: "DELETE", path }), { latencyMs: 0 }),
  };
  return { transport, writes, before };
}

/** Writes nothing can take back. The rollback restores the rest of the action. */
const isOneWay = ({ path }: Write) => /\/revokeSignInSessions$|\/confirmCompromised$/.test(path);

const pick = (row: Row, keys: string[]): Row =>
  Object.fromEntries(keys.filter((k) => row[k] !== undefined && row[k] !== null).map((k) => [k, row[k]]));

/** The request that takes `write` back, given the tenant before it. */
function undoOf(write: Write, before: Map<string, Row>): Write {
  const { method, path } = write;
  const body = (write.body ?? {}) as Row;
  const id = path.split("/").at(-1)!;
  const original = (key: string): Row => {
    const row = before.get(key);
    if (!row) throw new Error(`The scenario never read ${key}, so its original state is unknown`);
    return row;
  };

  const member = path.match(/^\/groups\/([^/]+)\/members\/([^/]+)\/\$ref$/);
  if (method === "DELETE" && member) {
    return { method: "POST", path: `/groups/${member[1]}/members/$ref`, body: { "@odata.id": `${DIRECTORY_OBJECT}${member[2]}` } };
  }
  if (method === "POST" && /^\/groups\/[^/]+\/members\/\$ref$/.test(path)) {
    const added = String(body["@odata.id"]).split("/").at(-1);
    return { method: "DELETE", path: path.replace("$ref", `${added}/$ref`) };
  }

  const license = path.match(/^\/users\/([^/]+)\/assignLicense$/);
  if (method === "POST" && license) {
    const held = original(license[1]!).assignedLicenses as Array<{ skuId: string; disabledPlans?: string[] }>;
    const removed = body.removeLicenses as string[];
    return {
      method: "POST",
      path,
      body: {
        addLicenses: held.filter((l) => removed.includes(l.skuId)).map((l) => ({ skuId: l.skuId, disabledPlans: l.disabledPlans ?? [] })),
        removeLicenses: [],
      },
    };
  }

  if (method === "PATCH") {
    const row = { ...GRAPH_DEFAULTS, ...(before.get(id) ?? original(path)) };
    // Every property Enforce wrote goes back to its old value; the type tag is not a property.
    return { method, path, body: Object.fromEntries(Object.keys(body).map((k) => [k, k === "@odata.type" ? body[k] : row[k]])) };
  }

  if (method === "DELETE" && /^\/users\/[^/]+$/.test(path)) {
    return { method: "POST", path: `/directory/deletedItems/${id}/restore`, body: {} };
  }
  const collection = path.slice(0, path.lastIndexOf("/"));
  if (method === "DELETE" && collection === "/roleManagement/directory/roleAssignments") {
    const old = { directoryScopeId: "/", ...original(id) };
    return {
      method: "POST",
      path: collection,
      body: { "@odata.type": "#microsoft.graph.unifiedRoleAssignment", ...pick(old, ["principalId", "roleDefinitionId", "directoryScopeId"]) },
    };
  }
  if (method === "DELETE" && collection === "/oauth2PermissionGrants") {
    return { method: "POST", path: collection, body: pick(original(id), ["clientId", "consentType", "principalId", "resourceId", "scope"]) };
  }
  if (method === "DELETE" && collection.endsWith("/inbox/messageRules")) {
    // Graph needs a name and an order to recreate a rule that was read without them.
    const rule = { displayName: "Restored Rule", sequence: 1, conditions: {}, isEnabled: true, ...original(id) };
    return {
      method: "POST",
      path: collection,
      body: pick(rule, ["displayName", "sequence", "isEnabled", "conditions", "actions", "exceptions"]),
    };
  }
  throw new Error(`No undo rule for ${method} ${path}. Add one here, and check the automation's rollback against it.`);
}

/** Null and missing mean the same to Graph in these bodies. */
const normalized = (w: Write): Write => ({
  method: w.method,
  path: w.path,
  ...(w.method === "DELETE" ? {} : { body: pick((w.body ?? {}) as Row, Object.keys((w.body ?? {}) as Row)) }),
});

const covered = new Set<string>();

describe("rollback puts back what Enforce changed", () => {
  for (const def of listAutomations()) {
    for (const scenario of AUTOMATION_SCENARIOS[def.id] ?? []) {
      test(`${def.id} / ${scenario.name}`, async () => {
        const policy = automationPoliciesDao.create({
          name: `restore ${def.id} ${scenario.name}`,
          automationType: def.id,
          mode: "audit",
          params: { ...defaultParamsForAutomation(def), ...scenario.params },
          scheduleType: "manual",
          maxActionsPerRun: 500,
        });
        const t = tenant(scenario);
        // The engine journals an action as unconfirmed while its writes are in flight.
        const writesOf = new Map<string, Write[]>();
        const claim = () => {
          const [run] = automationRunsDao.forPolicy(policy.id, 1);
          const action = automationActionsDao.forRun(run!.id).find((a) => a.status === "unconfirmed")!;
          writesOf.set(action.id, [...(writesOf.get(action.id) ?? []), t.writes.at(-1)!]);
        };
        const enforcing: AutomationGraphTransport = {
          ...t.transport,
          post: async <T,>(path: string, body?: unknown) => {
            const res = await t.transport.post<T>(path, body);
            claim();
            return res;
          },
          patch: async <T,>(path: string, body: unknown) => {
            const res = await t.transport.patch<T>(path, body);
            claim();
            return res;
          },
          delete: async (path: string) => {
            const res = await t.transport.delete(path);
            claim();
            return res;
          },
        };
        const run = await runAutomationPolicy(policy, {
          transport: enforcing,
          modeOverride: "enforce",
          canSendEmail: false,
          resolveRecipients: () => [],
          dispatchWebhooks: async () => [],
        });
        expect(run.failedCount).toBe(0);

        for (const action of automationActionsDao.forRun(run.id).filter((a) => a.status === "applied")) {
          // A rollback sends one request, so an action may hold only one write to take back.
          const reversible = writesOf.get(action.id)!.filter((w) => !isOneWay(w));
          expect(reversible).toHaveLength(1);

          t.writes.length = 0;
          await rollbackAutomationAction(action.id, { transport: t.transport });
          expect(t.writes.map(normalized)).toEqual([normalized(undoOf(reversible[0]!, t.before))]);
          covered.add(`${def.id} ${action.actionType}`);
        }
      });
    }
  }

  test("the scenarios above cover every reversible change in the catalog", () => {
    expect([...covered].sort()).toEqual(REVERSIBLE);
  });
});
