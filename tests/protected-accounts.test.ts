import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-protected-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { settingsDao } = await import("../src/db/dao/settings");
const { automationPoliciesDao, automationActionsDao } = await import("../src/db/dao/automations");
const { runAutomationPolicy } = await import("../src/services/automations/engine");
const { resolveProtectedAccounts, checkProtectedAccounts } = await import("../src/services/automations/protected-accounts");
const { getAutomation, defaultParamsForAutomation, listAutomations } = await import("../src/services/automations/registry");
const { loadYamlAutomations } = await import("../src/plugins/yaml-automations");
const { protectedPrincipalsSchema } = await import("../src/lib/validation");
const { settingsPatchFor } = await import("../src/services/backup");
import { GraphApiError } from "../src/lib/errors";
import type { AutomationGraphTransport, ProtectedAccounts } from "../src/services/automations/types";

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const gid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function fake(read: (path: string) => unknown) {
  const answer = (path: string) => {
    const v = read(path);
    if (v instanceof Error) throw v;
    return v;
  };
  const transport: AutomationGraphTransport = {
    get: async <T,>(path: string) => ({ value: ((answer(path) as T[]) ?? []) as T[], latencyMs: 1 }),
    getOne: async <T,>(path: string) => ({ data: (answer(path) ?? {}) as T, latencyMs: 1 }),
    post: async () => { throw new Error("write in a plan"); },
    patch: async () => { throw new Error("write in a plan"); },
    delete: async () => { throw new Error("write in a plan"); },
  };
  return { transport };
}

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const bare = (p: string) => p.split("?")[0];
const notFound = () => new GraphApiError("Resource not found", { graphStatus: 404 });

const BG = gid(1), MEMBER = gid(2), GROUP = gid(3), APP = gid(4), SP = gid(5), APPOBJ = gid(6), USER = gid(7);

/** A tenant with one break-glass user, a group with one member and one app. */
const directory = (p: string): unknown => {
  const b = bare(p);
  if (b === "/users/bg%40contoso.com" || b === `/users/${BG}`) return { id: BG, userPrincipalName: "bg@contoso.com" };
  if (b === `/groups/${GROUP}`) return { id: GROUP, displayName: "Service accounts" };
  if (b === `/groups/${GROUP}/transitiveMembers/microsoft.graph.user`) return [{ id: MEMBER, userPrincipalName: "svc@contoso.com" }];
  if (b === `/servicePrincipals(appId='${APP}')`) return { id: SP, appId: APP, displayName: "Payroll" };
  if (b === `/applications(appId='${APP}')`) return { id: APPOBJ };
  return notFound();
};

const accounts = (over: Partial<ProtectedAccounts> = {}): ProtectedAccounts => ({
  mode: "report",
  users: [],
  apps: [],
  breakGlassUsers: [],
  breakGlassUserIds: [],
  breakGlassGroupIds: [],
  ...over,
});

describe("resolving the protected accounts list", () => {
  const entries = [
    { kind: "user" as const, value: "bg@contoso.com", breakGlass: true },
    { kind: "group" as const, value: GROUP },
    { kind: "app" as const, value: APP },
  ];

  test("turns users, groups and apps into lower-cased IDs", async () => {
    const r = await resolveProtectedAccounts(fake(directory).transport, entries, "report", ["users", "apps", "breakGlass"]);
    expect(r.users).toEqual(expect.arrayContaining([BG, "bg@contoso.com", GROUP, MEMBER, "svc@contoso.com"]));
    expect(r.apps).toEqual(expect.arrayContaining([APP, SP, APPOBJ]));
    expect(r.breakGlassUsers).toEqual(["bg@contoso.com"]);
    expect(r.breakGlassUserIds).toEqual([BG]);
  });

  test("reads only what the automation needs", async () => {
    const reads: string[] = [];
    const r = await resolveProtectedAccounts(fake((p) => (reads.push(p), directory(p))).transport, entries, "report", ["apps"]);
    expect(r.users).toEqual([]);
    expect(reads.every((p) => p.includes("appId="))).toBe(true);
  });

  test("an entry that is not in the tenant fails, so a typo never leaves an account unprotected", async () => {
    const bad = [{ kind: "user" as const, value: "typo@contoso.com" }];
    await expect(resolveProtectedAccounts(fake(directory).transport, bad, "report", ["users"])).rejects.toThrow(/typo@contoso.com.*not found/);
  });

  test("a group too large to read in full fails", async () => {
    const t = fake(directory).transport;
    const big: AutomationGraphTransport = { ...t, get: async <T,>() => ({ value: [] as T[], latencyMs: 1, truncated: true }) };
    await expect(resolveProtectedAccounts(big, [{ kind: "group", value: GROUP }], "report", ["users"])).rejects.toThrow(/too many members/);
  });

  test("Check reports every entry on its own", async () => {
    const res = await checkProtectedAccounts(fake(directory).transport, [...entries, { kind: "user", value: "typo@contoso.com" }]);
    expect(res.map((r) => r.ok)).toEqual([true, true, true, false]);
    expect(res[1].detail).toContain("1 members");
  });
});

describe("automations skip protected targets", () => {
  const old = { lastSignInDateTime: daysAgo(500), lastNonInteractiveSignInDateTime: daysAgo(500) };
  const person = (id: string) => ({ id, userPrincipalName: `${id}@contoso.com`, userType: "Member", accountEnabled: true, createdDateTime: daysAgo(900), signInActivity: old });
  const read = (p: string) => (bare(p) === "/users" ? [person(BG), person(USER)] : undefined);
  const plan = async (prot?: ProtectedAccounts) => {
    const def = getAutomation("inactive-user-disable")!;
    return def.plan(fake(read).transport, defaultParamsForAutomation(def), prot ? { protected: prot } : undefined);
  };

  test("report mode shows a protected target as a skipped, report-only line", async () => {
    const res = await plan(accounts({ users: [BG.toLowerCase()] }));
    const live = res.actions.filter((a) => !a.reportOnly);
    expect(live.map((a) => a.targetId)).toEqual([USER]);
    const skipped = res.actions.filter((a) => a.reportOnly);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ targetId: BG, actionType: "skip_protected", reportOnly: true });
    expect(skipped[0].rollbackPayload).toBeUndefined();
    expect(res.summary).toMatch(/Skipped 1 protected target/);
  });

  test("skip mode leaves it out and only counts it in the summary", async () => {
    const res = await plan(accounts({ mode: "skip", users: [`${BG}@contoso.com`] }));
    expect(res.actions.map((a) => a.targetId)).toEqual([USER]);
    expect(res.summary).toMatch(/Skipped 1 protected target/);
  });

  test("with no list nothing changes", async () => {
    const res = await plan();
    expect(res.actions.map((a) => a.targetId)).toEqual([BG, USER]);
  });

  test("an app automation matches the app, not only its target", async () => {
    const def = getAutomation("risky-workload-identity-containment")!;
    const reader = (p: string) => {
      const b = bare(p);
      if (b === "/organization") return [{ id: gid(98) }];
      if (b === "/identityProtection/riskyServicePrincipals") return [{ id: SP, appId: APP, displayName: "Payroll", riskLevel: "high", riskState: "atRisk" }];
      if (b === `/servicePrincipals/${SP}`) return { id: SP, appId: APP, displayName: "Payroll", accountEnabled: true, appOwnerOrganizationId: gid(99), servicePrincipalType: "Application", passwordCredentials: [{ keyId: "k1", endDateTime: daysAgo(-30) }] };
      return undefined;
    };
    const res = await def.plan(fake(reader).transport, defaultParamsForAutomation(def), { protected: accounts({ mode: "skip", apps: [APP] }) });
    expect(res.actions).toEqual([]);
    // Without the list the app is contained and its live secret is listed to review.
    const open = await def.plan(fake(reader).transport, defaultParamsForAutomation(def));
    expect(open.actions.map((a) => a.actionType)).toEqual(["contain_risky_service_principal", "rotate_service_principal_credential"]);
  });

  test("a protected app gets no credential lines either, only the skipped containment", async () => {
    const def = getAutomation("risky-workload-identity-containment")!;
    const seen: string[] = [];
    const reader = (p: string) => {
      seen.push(p);
      const b = bare(p);
      if (b === "/organization") return [{ id: gid(98) }];
      if (b === "/identityProtection/riskyServicePrincipals") return [{ id: SP, appId: APP, displayName: "Payroll", riskLevel: "high", riskState: "atRisk" }];
      if (b === `/servicePrincipals/${SP}`) return { id: SP, appId: APP, displayName: "Payroll", accountEnabled: true, appOwnerOrganizationId: gid(98), servicePrincipalType: "Application", passwordCredentials: [{ keyId: "k1", endDateTime: daysAgo(-30) }] };
      return undefined;
    };
    const res = await def.plan(fake(reader).transport, defaultParamsForAutomation(def), { protected: accounts({ apps: [APP] }) });
    expect(res.actions.map((a) => `${a.actionType} ${a.reportOnly === true}`)).toEqual(["skip_protected true"]);
    expect(seen.some((p) => p.startsWith("/applications("))).toBe(false);
  });

  test("ownerless groups never promote a protected member", async () => {
    const def = getAutomation("ownerless-m365-group-remediation")!;
    const G = gid(50), OTHER = gid(51);
    const reader = (p: string) => {
      const b = bare(p);
      if (b === "/groups") return [{ id: G, displayName: "Team", groupTypes: ["Unified"], owners: [] }];
      if (b === `/groups/${G}/members`) return [{ id: BG, accountEnabled: true, userType: "Member" }, { id: OTHER, accountEnabled: true, userType: "Member" }];
      return undefined;
    };
    const params = { ...defaultParamsForAutomation(def), promoteActiveMemberFirst: true };
    const res = await def.plan(fake(reader).transport, params, { protected: accounts({ users: [BG.toLowerCase()] }) });
    expect(res.actions.map((a) => a.meta?.newOwnerId)).toEqual([OTHER]);
  });
});

describe("break-glass entries feed the Conditional Access guardrails", () => {
  test("an empty break-glass param falls back to the tagged entries", async () => {
    const def = getAutomation("ca-baseline-and-named-location-guardrail")!;
    const res = await def.plan(fake(() => []).transport, defaultParamsForAutomation(def), {
      protected: accounts({ breakGlassUserIds: [BG], breakGlassGroupIds: [GROUP] }),
    });
    expect(res).toBeDefined();
    const { resolveInputs } = await import("../src/plugins/yaml-automations");
    const spec = loadYamlAutomations().entries.find((e) => e.spec.id === def.id)!.spec;
    expect(resolveInputs(spec.inputs, {}, accounts({ breakGlassUserIds: [BG], breakGlassGroupIds: [GROUP] })).breakGlass).toEqual([BG, GROUP]);
    expect(resolveInputs(spec.inputs, { breakGlassIds: [USER] }, accounts({ breakGlassUserIds: [BG] })).breakGlass).toEqual([USER]);
  });

  test("the break-glass guardrail takes the typed users and the group IDs", async () => {
    const { resolveInputs } = await import("../src/plugins/yaml-automations");
    const spec = loadYamlAutomations().entries.find((e) => e.spec.id === "break-glass-ca-exclusion-guardrail")!.spec;
    const input = resolveInputs(spec.inputs, {}, accounts({ breakGlassUsers: ["bg@contoso.com"], breakGlassGroupIds: [GROUP] }));
    expect(input.users).toEqual(["bg@contoso.com"]);
    expect(input.groups).toEqual([GROUP]);
  });
});

describe("every built-in automation declares what it protects", () => {
  test("automations that change users or apps protect them", () => {
    const by = Object.fromEntries(listAutomations().map((a) => [a.id, a.protects ?? null]));
    expect(Object.values(by).every((p) => Array.isArray(p))).toBe(true);
    for (const id of ["inactive-user-disable", "leaver-offboarding", "disabled-user-cleanup", "stale-b2b-guest-cleanup", "high-risk-user-containment", "dormant-user-license-reclaim", "disabled-user-license-group-reclaim", "joiner-mover-group-sync", "external-mailbox-forwarding-remediation", "ownerless-m365-group-remediation", "privileged-role-drift-guard"]) {
      expect(by[id]).toContain("users");
    }
    for (const id of ["risky-workload-identity-containment", "expired-app-secret-hygiene", "risky-oauth-consent-revocation"]) expect(by[id]).toContain("apps");
    for (const id of ["break-glass-ca-exclusion-guardrail", "ca-baseline-and-named-location-guardrail"]) expect(by[id]).toContain("breakGlass");
  });

  test("an automation that protects users without a scope to read group members is rejected", () => {
    const { mkdtempSync: mk, writeFileSync } = require("node:fs") as typeof import("node:fs");
    const d = mk(join(tmpdir(), "argus-protects-"));
    const src = loadYamlAutomations().entries.find((e) => e.spec.id === "inactive-user-disable")!.file;
    const raw = (require("node:fs") as typeof import("node:fs")).readFileSync(src, "utf8").replace(/^permissions: .*$/m, "permissions: [User.EnableDisableAccount.All, User.Read.All, AuditLog.Read.All]");
    writeFileSync(join(d, "inactive-user-disable.yaml"), raw);
    const { quarantined } = loadYamlAutomations(d);
    expect(quarantined[0]?.errors.join(" ")).toMatch(/protects users needs a scope that reads group members/);
    rmSync(d, { recursive: true, force: true });
  });
});

describe("the settings list", () => {
  test("accepts users, groups and apps and refuses bad values", () => {
    expect(protectedPrincipalsSchema.safeParse([{ kind: "user", value: "bg@contoso.com", breakGlass: true }, { kind: "group", value: GROUP }, { kind: "app", value: APP }]).success).toBe(true);
    expect(protectedPrincipalsSchema.safeParse([{ kind: "group", value: "not-a-guid" }]).success).toBe(false);
    expect(protectedPrincipalsSchema.safeParse([{ kind: "app", value: APP, breakGlass: true }]).success).toBe(false);
    expect(protectedPrincipalsSchema.safeParse([{ kind: "user", value: BG }, { kind: "user", value: BG.toUpperCase() }]).success).toBe(false);
  });

  test("a backup carries the list, and a malformed one is ignored", () => {
    const cur = settingsDao.get();
    expect(settingsPatchFor({ protectedPrincipals: [{ kind: "user", value: BG }], protectedMode: "skip" }, cur)).toEqual({ protectedPrincipals: [{ kind: "user", value: BG }], protectedMode: "skip" });
    expect(settingsPatchFor({ protectedPrincipals: [{ kind: "group", value: "x" }] as never }, cur)).toEqual({});
  });
});

describe("the engine resolves the list before each plan", () => {
  const quietDeps = {
    canSendEmail: false,
    resolveRecipients: () => [],
    dispatchWebhooks: async () => [],
  };
  const tenant = () => {
    const writes: string[] = [];
    const transport: AutomationGraphTransport = {
      get: async <T,>(path: string) => ({
        value: (bare(path) === "/users"
          ? [BG, USER].map((id) => ({ id, userPrincipalName: id === BG ? "bg@contoso.com" : "leaver@contoso.com", employeeLeaveDateTime: "2026-01-01T00:00:00Z" }))
          : []) as T[],
        latencyMs: 1,
      }),
      getOne: async <T,>(path: string) => {
        const v = directory(path);
        if (v instanceof Error) throw v;
        return { data: v as T, latencyMs: 1 };
      },
      post: async <T,>(path: string) => (writes.push(`POST ${path}`), { data: {} as T, latencyMs: 1 }),
      patch: async <T,>(path: string) => (writes.push(`PATCH ${path}`), { data: {} as T, latencyMs: 1 }),
      delete: async (path: string) => (writes.push(`DELETE ${path}`), { latencyMs: 1 }),
    };
    return { transport, writes };
  };
  const policy = () =>
    automationPoliciesDao.create({
      name: `leaver ${crypto.randomUUID()}`,
      automationType: "leaver-offboarding",
      mode: "audit",
      params: { graceDays: 0, excludedUserUpns: [] },
      scheduleType: "manual",
      maxActionsPerRun: 50,
    });

  test("Enforce never writes to a protected account", async () => {
    settingsDao.update({ protectedPrincipals: [{ kind: "user", value: "bg@contoso.com" }], protectedMode: "report" });
    const t = tenant();
    const run = await runAutomationPolicy(policy(), { ...quietDeps, transport: t.transport, modeOverride: "enforce" });
    expect(t.writes.every((w) => !w.includes(BG))).toBe(true);
    expect(t.writes.some((w) => w.includes(USER))).toBe(true);
    const skipped = automationActionsDao.forRun(run.id).filter((a) => a.actionType === "skip_protected");
    expect(skipped.map((a) => a.targetId)).toEqual([BG]);
  });

  test("an unknown entry fails the run before anything is planned", async () => {
    settingsDao.update({ protectedPrincipals: [{ kind: "user", value: "typo@contoso.com" }] });
    const t = tenant();
    const run = await runAutomationPolicy(policy(), { ...quietDeps, transport: t.transport, modeOverride: "enforce" });
    expect(run.status).toBe("failed");
    expect(run.errorMessage).toMatch(/typo@contoso.com/);
    expect(t.writes).toEqual([]);
    settingsDao.update({ protectedPrincipals: [] });
  });
});
