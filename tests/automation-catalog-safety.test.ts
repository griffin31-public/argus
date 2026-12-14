import { describe, expect, test } from "bun:test";
import { getAutomation } from "../src/services/automations/registry";
import { defaultParamsForAutomation, listAutomations } from "../src/services/automations/registry";
import { tier0Permissions } from "../src/lib/tier0-permissions";
import type { AutomationGraphTransport, PlannedAutomationAction } from "../src/services/automations/types";

/**
 * Safety rules for the built-in automations, one block per automation. Each rule
 * came out of the catalog review: a case the automation must refuse, skip, or
 * leave in audit. The goldens freeze the full output; these name the intent.
 */

const DAY = 86_400_000;
export const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
export const gid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Reader = (path: string) => unknown;

export function fake(read: Reader) {
  const writes: string[] = [];
  const answer = (path: string) => {
    const v = read(path);
    if (v instanceof Error) throw v;
    return v;
  };
  const transport: AutomationGraphTransport = {
    get: async <T,>(path: string) => ({ value: ((answer(path) as T[]) ?? []) as T[], latencyMs: 1 }),
    getOne: async <T,>(path: string) => ({ data: (answer(path) ?? {}) as T, latencyMs: 1 }),
    post: async <T,>(path: string) => (writes.push(`POST ${path}`), { data: {} as T, latencyMs: 1 }),
    patch: async <T,>(path: string) => (writes.push(`PATCH ${path}`), { data: {} as T, latencyMs: 1 }),
    delete: async (path: string) => (writes.push(`DELETE ${path}`), { latencyMs: 1 }),
  };
  return { transport, writes };
}

export async function planOf(id: string, params: Record<string, unknown>, read: Reader): Promise<PlannedAutomationAction[]> {
  const def = getAutomation(id)!;
  const plan = await def.plan(fake(read).transport, { ...defaultParamsForAutomation(def), ...params });
  return plan.actions.filter((a) => !a.reportOnly);
}

export async function applyAll(id: string, params: Record<string, unknown>, read: Reader) {
  const def = getAutomation(id)!;
  const p = { ...defaultParamsForAutomation(def), ...params };
  const f = fake(read);
  const plan = await def.plan(f.transport, p);
  for (const a of plan.actions) if (!a.reportOnly) await def.apply(f.transport, structuredClone(a), p);
  return f.writes;
}

const bare = (p: string) => p.split("?")[0];

describe("stale-b2b-guest-cleanup", () => {
  const guests = [
    { id: gid(1), userPrincipalName: "on#EXT#", mail: "on@partner.com", accountEnabled: true, externalUserState: "Accepted", createdDateTime: daysAgo(900), signInActivity: { lastSignInDateTime: daysAgo(400) } },
    { id: gid(2), userPrincipalName: "off#EXT#", mail: "off@partner.com", accountEnabled: false, externalUserState: "Accepted", createdDateTime: daysAgo(900), signInActivity: { lastSignInDateTime: daysAgo(400) } },
  ];
  const read = (p: string) => (bare(p) === "/users" ? guests : undefined);

  test("delete mode never deletes a guest that is still enabled", async () => {
    const actions = await planOf("stale-b2b-guest-cleanup", { remediationAction: "delete" }, read);
    expect(actions.map((a) => a.targetId)).toEqual([gid(2)]);
  });

  test("delete mode waits past the threshold, so a guest disabled by the last run is not deleted at once", async () => {
    const justDisabled = [{ ...guests[1], signInActivity: { lastSignInDateTime: daysAgo(100) } }];
    const actions = await planOf("stale-b2b-guest-cleanup", { remediationAction: "delete" }, (p) => (bare(p) === "/users" ? justDisabled : undefined));
    expect(actions).toEqual([]);
  });

  test("disable mode only disables enabled guests", async () => {
    const actions = await planOf("stale-b2b-guest-cleanup", { remediationAction: "disable" }, read);
    expect(actions.map((a) => a.targetId)).toEqual([gid(1)]);
  });

  test("the creation date is not activity: a guest with no sign-in recorded is listed, never changed", async () => {
    const silent = [{ ...guests[0], signInActivity: null }];
    const r = (p: string) => (bare(p) === "/users" ? silent : undefined);
    const def = getAutomation("stale-b2b-guest-cleanup")!;
    const plan = await def.plan(fake(r).transport, defaultParamsForAutomation(def));
    expect(plan.actions.map((a) => [a.actionType, a.reportOnly])).toEqual([["report_guest_activity_unknown", true]]);
    expect(await applyAll("stale-b2b-guest-cleanup", {}, r)).toEqual([]);
  });

  test("the inactivity rule only applies to guests who accepted their invitation", async () => {
    const noState = [{ ...guests[0], externalUserState: null }];
    const actions = await planOf("stale-b2b-guest-cleanup", {}, (p) => (bare(p) === "/users" ? noState : undefined));
    expect(actions).toEqual([]);
  });

  test("the partner allowlist matches the home domain in the UPN, or the mail domain", async () => {
    const partners = [
      { ...guests[0], id: gid(3), userPrincipalName: "a_partner.com#EXT#@contoso.onmicrosoft.com", mail: "a@personal.example" },
      { ...guests[0], id: gid(4), userPrincipalName: "b_partner.com#EXT#@contoso.onmicrosoft.com", mail: null },
      { ...guests[0], id: gid(5), userPrincipalName: "c_other.example#EXT#@contoso.onmicrosoft.com", mail: "c@PARTNER.com" },
      { ...guests[0], id: gid(6), userPrincipalName: "d_other.example#EXT#@contoso.onmicrosoft.com", mail: "d@other.example" },
    ];
    const actions = await planOf("stale-b2b-guest-cleanup", { excludedDomains: ["partner.com"] }, (p) => (bare(p) === "/users" ? partners : undefined));
    expect(actions.map((a) => a.targetId)).toEqual([gid(6)]);
  });
});

describe("tenant-authorization-policy-guardrail", () => {
  const VALID = ["none", "adminsAndGuestInviters", "adminsGuestInvitersAndAllMembers", "everyone"];
  const def = getAutomation("tenant-authorization-policy-guardrail")!;

  test("only offers allowInvitesFrom values Graph accepts", () => {
    const field = def.paramSchema.find((f) => f.key === "allowInvitesFrom")!;
    for (const o of field.options ?? []) expect(VALID).toContain(o.value);
  });

  test("an unsupported invite value is never sent to Graph", async () => {
    const policy = { id: "authorizationPolicy", allowInvitesFrom: "everyone", blockMsolPowerShell: true, defaultUserRolePermissions: { allowedToCreateApps: false, allowedToCreateTenants: false } };
    const actions = await planOf("tenant-authorization-policy-guardrail", { allowInvitesFrom: "adminsOnly" }, () => policy);
    expect(actions).toHaveLength(1);
    expect((actions[0]!.meta as { patchBody: { allowInvitesFrom: string } }).patchBody.allowInvitesFrom).toBe("adminsAndGuestInviters");
  });

  test("is not presented as consent hardening or paired with Secure Score", () => {
    expect(def.name).not.toMatch(/consent/i);
    expect(def.pairedReportId ?? null).toBeNull();
    expect(def.requiredPermissions).toEqual(["Policy.ReadWrite.Authorization"]);
  });
});

describe("privileged-role-drift-guard", () => {
  const GA = "62e90394-69f5-4237-9190-012177145e10";
  const asg = (id: string, principalId: string, roleDefinitionId = GA) => ({ id, principalId, roleDefinitionId, directoryScopeId: "/", principal: { id: principalId, userPrincipalName: `${principalId}@contoso.com` } });
  const run = (assignments: unknown[], pim: unknown[] | Error = []) =>
    planOf("privileged-role-drift-guard", { approvedPrincipalIds: ["bg-1", "bg-2"] }, (p) => {
      if (bare(p) === "/roleManagement/directory/roleAssignments") return assignments;
      if (bare(p) === "/roleManagement/directory/roleAssignmentScheduleInstances") return pim;
      return undefined;
    });

  test("never removes a Global Admin while fewer than two approved Global Admins remain", async () => {
    const actions = await run([asg("a1", "bg-1"), asg("a2", "rogue")]);
    expect(actions).toEqual([]);
  });

  test("removes an unapproved Global Admin when two approved ones remain", async () => {
    const actions = await run([asg("a1", "bg-1"), asg("a2", "bg-2"), asg("a3", "rogue")]);
    expect(actions.map((a) => a.targetId)).toEqual(["a3"]);
  });

  test("leaves PIM-activated assignments alone (rollback would make them permanent)", async () => {
    const pim = [{ principalId: "rogue", roleDefinitionId: GA, directoryScopeId: "/", assignmentType: "Activated" }];
    const actions = await run([asg("a1", "bg-1"), asg("a2", "bg-2"), asg("a3", "rogue")], pim);
    expect(actions).toEqual([]);
  });

  test("a tenant without PIM (read fails) still plans", async () => {
    const actions = await run([asg("a1", "bg-1"), asg("a2", "bg-2"), asg("a3", "rogue")], new Error("403 needs P2"));
    expect(actions.map((a) => a.targetId)).toEqual(["a3"]);
  });

  test("is not paired with the audit log summary", () => {
    expect(getAutomation("privileged-role-drift-guard")!.pairedReportId ?? null).toBeNull();
  });

  test("monitors the privileged roles that can reach Global Admin by default", () => {
    const roles = defaultParamsForAutomation(getAutomation("privileged-role-drift-guard")!).monitoredRoleTemplateIds as string[];
    // Privileged Authentication, Cloud Application and Hybrid Identity Administrator (Microsoft's role template IDs).
    expect(roles).toEqual(expect.arrayContaining(["7be44c8a-adaf-4e2a-84d6-ab2649e08a13", "158c047a-c907-4556-b7ef-446551a6b5f7", "8ac3fc64-6eca-42ea-9e69-59f4c7b60eb2"]));
  });

  test("an unapproved PIM-eligible assignment is reported, never removed", async () => {
    const eligible = [{ id: "e1", principalId: "rogue", roleDefinitionId: GA, directoryScopeId: "/", memberType: "Direct" }];
    const read = (p: string) => {
      if (bare(p) === "/roleManagement/directory/roleAssignments") return [asg("a1", "bg-1"), asg("a2", "bg-2")];
      if (bare(p) === "/roleManagement/directory/roleEligibilityScheduleInstances") return eligible;
      return undefined;
    };
    const def = getAutomation("privileged-role-drift-guard")!;
    const plan = await def.plan(fake(read).transport, { ...defaultParamsForAutomation(def), approvedPrincipalIds: ["bg-1", "bg-2"] });
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({ targetId: "e1", actionType: "report_unapproved_eligible_assignment", reportOnly: true, rollbackPayload: null });
    expect(plan.actions[0]!.targetLabel).toContain("Global Administrator");
    expect(await applyAll("privileged-role-drift-guard", { approvedPrincipalIds: ["bg-1", "bg-2"] }, read)).toEqual([]);
  });

  test("a tenant without PIM (eligibility read fails) still plans the standing removals", async () => {
    const actions = await planOf("privileged-role-drift-guard", { approvedPrincipalIds: ["bg-1", "bg-2"] }, (p) => {
      if (bare(p) === "/roleManagement/directory/roleAssignments") return [asg("a1", "bg-1"), asg("a2", "bg-2"), asg("a3", "rogue")];
      if (bare(p) === "/roleManagement/directory/roleEligibilityScheduleInstances") return new Error("403 needs P2");
      return undefined;
    });
    expect(actions.map((a) => a.targetId)).toEqual(["a3"]);
  });
});

describe("break-glass-ca-exclusion-guardrail", () => {
  const BG1 = gid(201), BG2 = gid(202), BGG = gid(301), OTHER = gid(209);
  const users: Record<string, unknown> = {
    [BG1]: { id: BG1, userPrincipalName: "bg1@contoso.com", accountEnabled: true },
    [BG2]: { id: BG2, userPrincipalName: "bg2@contoso.com", accountEnabled: true },
  };
  const caAll = { id: "p-all", displayName: "MFA all", state: "enabled", conditions: { users: { includeUsers: ["All"], excludeUsers: [], includeGroups: [], excludeGroups: [] } } };
  const caBgOnly = { id: "p-bg", displayName: "BG sign-in alert", state: "enabled", conditions: { users: { includeUsers: [], excludeUsers: [], includeGroups: [BGG], excludeGroups: [] } } };
  const reader = (members: string[], policies: unknown[]) => (p: string) => {
    const b = bare(p);
    if (b === "/identity/conditionalAccess/policies") return policies;
    if (b === `/groups/${BGG}/members`) return members.map((id) => ({ id }));
    if (b.startsWith("/users/")) return users[b.slice(7)] ?? new Error("404 user not found");
    return undefined;
  };
  const params = (u: string[], g: string[] = []) => ({ breakGlassUsers: u, breakGlassGroups: g });

  test("refuses a break-glass group that holds anyone but the configured break-glass users", async () => {
    await expect(planOf("break-glass-ca-exclusion-guardrail", params([BG1, BG2], [BGG]), reader([BG1, OTHER], [caAll]))).rejects.toThrow(/not a configured break-glass user/i);
  });

  test("never excludes the break-glass group from a policy that only targets that group", async () => {
    const actions = await planOf("break-glass-ca-exclusion-guardrail", params([BG1, BG2], [BGG]), reader([BG1, BG2], [caBgOnly]));
    expect(actions).toEqual([]);
  });

  test("wants two emergency-access users before changing any policy", async () => {
    const def = getAutomation("break-glass-ca-exclusion-guardrail")!;
    const plan = await def.plan(fake(reader([], [caAll])).transport, { ...defaultParamsForAutomation(def), ...params([BG1]) });
    expect(plan.actions).toEqual([]);
    expect(plan.summary).toMatch(/two/i);
  });

  test("a configured user that does not exist fails the plan", async () => {
    await expect(planOf("break-glass-ca-exclusion-guardrail", params([BG1, OTHER]), reader([], [caAll]))).rejects.toThrow();
  });

  test("still excludes two verified users from a tenant-wide policy", async () => {
    const actions = await planOf("break-glass-ca-exclusion-guardrail", params([BG1, BG2]), reader([], [caAll]));
    expect(actions.map((a) => a.targetId)).toEqual(["p-all"]);
  });
});

describe("ca-baseline-and-named-location-guardrail", () => {
  const POL = gid(401), LOC = gid(402);
  const policy = (users: Record<string, unknown>) => ({ id: POL, displayName: "Require MFA", state: "disabled", conditions: { users } });
  const loc = (extra: Record<string, unknown> = {}) => ({ id: LOC, displayName: "HQ", isTrusted: false, ipRanges: [{ cidrAddress: "203.0.113.0/24" }], ...extra });
  const reader = (pol: unknown, location: unknown = loc()) => (p: string) => {
    const b = bare(p);
    if (b === `/identity/conditionalAccess/policies/${POL}`) return pol;
    if (b === `/identity/conditionalAccess/namedLocations/${LOC}`) return location;
    return undefined;
  };
  const enableParams = { enforcedEnabledPolicyIds: [POL] };
  const locParams = (cidrs: string[], extra: Record<string, unknown> = {}) => ({ namedLocationId: LOC, approvedCidrs: cidrs, ...extra });

  test("does not enable an all-users policy that excludes nobody (lockout risk); it reports it", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", enableParams, reader(policy({ includeUsers: ["All"], excludeUsers: [], excludeGroups: [] })));
    expect(actions).toEqual([]);
  });

  test("enables an all-users policy that keeps an emergency exclusion", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", enableParams, reader(policy({ includeUsers: ["All"], excludeUsers: [gid(1)] })));
    expect(actions.map((a) => a.actionType)).toEqual(["enable_ca_policy"]);
  });

  test("with break-glass IDs set, an all-users policy is only enabled when they are all excluded", async () => {
    const BG = gid(411), BG_GROUP = gid(412);
    const params = { ...enableParams, breakGlassIds: [BG, BG_GROUP] };
    const other = await planOf("ca-baseline-and-named-location-guardrail", params, reader(policy({ includeUsers: ["All"], excludeUsers: [gid(1)], excludeGroups: [] })));
    expect(other).toEqual([]);
    const ok = await planOf("ca-baseline-and-named-location-guardrail", params, reader(policy({ includeUsers: ["All"], excludeUsers: [BG], excludeGroups: [BG_GROUP] })));
    expect(ok.map((a) => a.actionType)).toEqual(["enable_ca_policy"]);
  });

  test("a policy for admin roles that excludes nobody is reported, not enabled", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", enableParams, reader(policy({ includeUsers: [], includeRoles: ["62e90394-69f5-4237-9190-012177145e10"], excludeUsers: [], excludeGroups: [] })));
    expect(actions).toEqual([]);
  });

  test("keeps the location's trust flag unless told otherwise", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", locParams(["198.51.100.0/24"]), reader(null));
    expect(actions).toHaveLength(1);
    const writes = await applyAll("ca-baseline-and-named-location-guardrail", locParams(["198.51.100.0/24"]), reader(null));
    expect(writes).toEqual([`PATCH /identity/conditionalAccess/namedLocations/${LOC}`]);
    expect((actions[0]!.plannedAfterState as { isTrusted: boolean }).isTrusted).toBe(false);
  });

  test("an untrusted location with the right ranges is not drift by default", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", locParams(["203.0.113.0/24"]), reader(null));
    expect(actions).toEqual([]);
  });

  test("marks it trusted only when asked", async () => {
    const actions = await planOf("ca-baseline-and-named-location-guardrail", locParams(["203.0.113.0/24"], { trustSetting: "trusted" }), reader(null));
    expect((actions[0]!.plannedAfterState as { isTrusted: boolean }).isTrusted).toBe(true);
  });

  for (const bad of ["0.0.0.0/0", "::/0", "10.0.0.0/4", "not-a-cidr", "300.1.1.1/24"]) {
    test(`refuses approved CIDR ${bad}`, async () => {
      await expect(planOf("ca-baseline-and-named-location-guardrail", locParams(["203.0.113.0/24", bad]), reader(null))).rejects.toThrow(/CIDR/);
    });
  }

  test("refuses a named location that is not an IP location", async () => {
    const country = { id: LOC, displayName: "Israel", countriesAndRegions: ["IL"] };
    await expect(planOf("ca-baseline-and-named-location-guardrail", locParams(["203.0.113.0/24"]), reader(null, country))).rejects.toThrow(/IP named location/);
  });
});

describe("user lifecycle automations never touch directory role holders", () => {
  const ADMIN = gid(501), USER = gid(502);
  const old = { lastSignInDateTime: daysAgo(500), lastNonInteractiveSignInDateTime: daysAgo(500) };
  const person = (id: string, extra: Record<string, unknown> = {}) => ({ id, userPrincipalName: `${id}@contoso.com`, mail: `${id}@partner.com`, userType: "Member", createdDateTime: daysAgo(900), signInActivity: old, employeeLeaveDateTime: daysAgo(10), externalUserState: "Accepted", ...extra });
  const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ["inactive-user-disable", {}, { accountEnabled: true }],
    ["leaver-offboarding", {}, { accountEnabled: true }],
    ["disabled-user-cleanup", {}, { accountEnabled: false }],
    ["stale-b2b-guest-cleanup", {}, { accountEnabled: true, userType: "Guest" }],
  ];
  for (const [id, params, extra] of cases) {
    test(id, async () => {
      const actions = await planOf(id, params, (p) => {
        if (bare(p) === "/users") return [person(ADMIN, extra), person(USER, extra)];
        if (bare(p) === "/roleManagement/directory/roleAssignments") return [{ principalId: ADMIN }];
        return undefined;
      });
      expect(actions.map((a) => a.targetId)).toEqual([USER]);
    });

    test(`${id}: PIM-eligible admins and role-assignable group members count as admins too`, async () => {
      const ELIGIBLE = gid(503), IN_GROUP = gid(504), ROLE_GROUP = gid(505);
      const actions = await planOf(id, params, (p) => {
        const b = bare(p);
        if (b === "/users") return [person(ELIGIBLE, extra), person(IN_GROUP, extra), person(USER, extra)];
        if (b === "/roleManagement/directory/roleEligibilityScheduleInstances") return [{ principalId: ELIGIBLE }];
        if (b === "/groups" && p.includes("isAssignableToRole")) return [{ id: ROLE_GROUP }];
        if (b === `/groups/${ROLE_GROUP}/members`) return [{ id: IN_GROUP }];
        return undefined;
      });
      expect(actions.map((a) => a.targetId)).toEqual([USER]);
    });
  }

  test("inactive-user-disable lists an old account with no sign-in recorded, never disables it", async () => {
    const read = (p: string) => (bare(p) === "/users" ? [{ id: USER, userPrincipalName: "never@contoso.com", accountEnabled: true, createdDateTime: daysAgo(400) }] : undefined);
    const def = getAutomation("inactive-user-disable")!;
    const plan = await def.plan(fake(read).transport, defaultParamsForAutomation(def));
    expect(plan.actions.map((a) => [a.targetId, a.actionType, a.reportOnly])).toEqual([[USER, "report_never_signed_in_user", true]]);
    expect(plan.actions[0]!.reason).toContain("no sign-in recorded");
    expect(await applyAll("inactive-user-disable", {}, read)).toEqual([]);
  });

  test("a tenant without PIM (eligibility read fails) still plans", async () => {
    const actions = await planOf("inactive-user-disable", {}, (p) => {
      const b = bare(p);
      if (b === "/users") return [person(USER, { accountEnabled: true })];
      if (b === "/roleManagement/directory/roleEligibilityScheduleInstances") return new Error("403 needs P2");
      return undefined;
    });
    expect(actions.map((a) => a.targetId)).toEqual([USER]);
  });
});

describe("least-privilege permissions on user writes", () => {
  const perms = (id: string) => getAutomation(id)!.requiredPermissions;
  test("disabling accounts does not ask for User.ReadWrite.All", () => {
    for (const id of ["inactive-user-disable", "leaver-offboarding", "high-risk-user-containment"]) {
      expect(perms(id)).not.toContain("User.ReadWrite.All");
      expect(perms(id)).toContain("User.EnableDisableAccount.All");
    }
  });
  test("leaver offboarding declares the session revoke scope", () => {
    expect(perms("leaver-offboarding")).toContain("User.RevokeSessions.All");
  });
  test("guest cleanup uses the narrow disable and delete scopes", () => {
    expect(perms("stale-b2b-guest-cleanup")).not.toContain("User.ReadWrite.All");
    expect(perms("stale-b2b-guest-cleanup")).toEqual(expect.arrayContaining(["User.EnableDisableAccount.All", "User.DeleteRestore.All"]));
  });
  test("no automation asks for Directory.Read.All when a narrower scope does", () => {
    for (const id of ["disabled-user-license-group-reclaim", "expired-app-secret-hygiene"]) expect(perms(id)).not.toContain("Directory.Read.All");
    expect(perms("stale-device-hygiene")).not.toContain("DeviceManagementManagedDevices.ReadWrite.All");
  });
  test("deleting and restoring users uses User.DeleteRestore.All", () => {
    expect(perms("disabled-user-cleanup")).toContain("User.DeleteRestore.All");
    expect(perms("disabled-user-cleanup")).not.toContain("User.ReadWrite.All");
  });
});

describe("high-risk-user-containment", () => {
  const RISKY = gid(601), SYNCED = gid(602);
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/identityProtection/riskyUsers") return [RISKY, SYNCED].map((id) => ({ id, userPrincipalName: `${id}@c.com`, riskLevel: "high", riskState: "atRisk" }));
    if (b === `/users/${RISKY}`) return { id: RISKY, accountEnabled: true, onPremisesSyncEnabled: null };
    if (b === `/users/${SYNCED}`) return { id: SYNCED, accountEnabled: true, onPremisesSyncEnabled: true };
    return undefined;
  };

  test("does not confirm compromise unless asked", async () => {
    const writes = await applyAll("high-risk-user-containment", {}, read);
    expect(writes.some((w) => w.includes("confirmCompromised"))).toBe(false);
  });

  test("an on-premises synced user is reported, not disabled in the cloud", async () => {
    const actions = await planOf("high-risk-user-containment", {}, read);
    expect(actions.map((a) => a.targetId)).toEqual([RISKY]);
  });

  test("a directory role holder is reported for a person, never disabled", async () => {
    const def = getAutomation("high-risk-user-containment")!;
    const plan = await def.plan(fake((p) => (bare(p) === "/roleManagement/directory/roleEligibilityScheduleInstances" ? [{ principalId: RISKY }] : read(p))).transport, defaultParamsForAutomation(def));
    const admin = plan.actions.find((a) => a.targetId === RISKY)!;
    expect(admin).toMatchObject({ actionType: "contain_privileged_risky_user", reportOnly: true });
  });

  test("an account that is already disabled is not contained again", async () => {
    const actions = await planOf("high-risk-user-containment", {}, (p) => (bare(p) === `/users/${RISKY}` ? { id: RISKY, accountEnabled: false } : read(p)));
    expect(actions).toEqual([]);
  });
});

describe("joiner-mover-group-sync", () => {
  const GRP = "0f1c0000-0000-4000-8000-000000000001";
  const users = [
    { id: gid(701), userPrincipalName: "a@c.com", department: "Sales" },
    { id: gid(702), userPrincipalName: "b@c.com", department: "Finance" },
  ];
  const reader = (group: Record<string, unknown>) => (p: string) => {
    const b = bare(p);
    if (b === "/users") return users;
    if (b === `/groups/${GRP}`) return { id: GRP, displayName: "Sales", groupTypes: [], securityEnabled: true, mailEnabled: false, ...group };
    if (b.startsWith(`/groups/${GRP}/members`)) return [{ id: gid(702) }];
    return undefined;
  };
  const rules = { rules: [`department=Sales => ${GRP}`] };

  test("is add-only by default", async () => {
    const actions = await planOf("joiner-mover-group-sync", rules, reader({}));
    expect(actions.map((a) => a.actionType)).toEqual(["add_group_member"]);
  });

  test("with removal off, a member who no longer matches is listed, never removed", async () => {
    const def = getAutomation("joiner-mover-group-sync")!;
    const plan = await def.plan(fake(reader({})).transport, { ...defaultParamsForAutomation(def), ...rules });
    const moved = plan.actions.filter((a) => a.targetId === gid(702));
    expect(moved.map((a) => [a.actionType, a.reportOnly])).toEqual([["report_group_member_no_longer_matches", true]]);
    expect((await applyAll("joiner-mover-group-sync", rules, reader({}))).filter((w) => w.startsWith("DELETE"))).toEqual([]);
  });

  test("with removal on, the same member is removed and not listed twice", async () => {
    const def = getAutomation("joiner-mover-group-sync")!;
    const plan = await def.plan(fake(reader({})).transport, { ...defaultParamsForAutomation(def), ...rules, removeNonMatching: true });
    expect(plan.actions.filter((a) => a.targetId === gid(702)).map((a) => a.actionType)).toEqual(["remove_group_member"]);
  });

  test("refuses a role-assignable group", async () => {
    await expect(planOf("joiner-mover-group-sync", rules, reader({ isAssignableToRole: true }))).rejects.toThrow(/role-assignable/);
  });

  test("refuses a mail-enabled security or distribution group", async () => {
    await expect(planOf("joiner-mover-group-sync", rules, reader({ mailEnabled: true }))).rejects.toThrow(/mail-enabled/);
  });

  test("reads members without an OData cast that needs advanced query headers", async () => {
    const def = getAutomation("joiner-mover-group-sync")!;
    const seen: string[] = [];
    await def.plan(fake((p) => (seen.push(p), reader({})(p))).transport, { ...defaultParamsForAutomation(def), ...rules });
    expect(seen.some((p) => p.includes("microsoft.graph.user"))).toBe(false);
  });
});

describe("license reclaim", () => {
  const U = gid(801);
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/subscribedSkus") return [{ skuId: "sku-known", skuPartNumber: "POWER_BI_PRO" }];
    if (b === "/users") return [{ id: U, userPrincipalName: "gone@c.com", assignedLicenses: [{ skuId: "sku-known", disabledPlans: [] }, { skuId: "sku-unknown", disabledPlans: [] }], licenseAssignmentStates: [] }];
    if (b.startsWith(`/users/${U}/memberOf`)) return [{ id: gid(802), displayName: "Team", groupTypes: [] }];
    return undefined;
  };

  test("never removes a SKU it cannot name (unknown to subscribedSkus)", async () => {
    const actions = await planOf("disabled-user-license-group-reclaim", { protectedSkuPartNumbers: [] }, read);
    const removed = actions.flatMap((a) => (a.meta as { removeSkuIds?: string[] }).removeSkuIds ?? []);
    expect(removed).toEqual(["sku-known"]);
  });

  test("never tries to change a mail-enabled security group or distribution list", async () => {
    const groups = [
      { id: gid(803), displayName: "DL", groupTypes: [], mailEnabled: true },
      { id: gid(804), displayName: "M365", groupTypes: ["Unified"], mailEnabled: true },
    ];
    const actions = await planOf("disabled-user-license-group-reclaim", { protectedSkuPartNumbers: [], removeGroupMemberships: true }, (p) => (bare(p).startsWith(`/users/${U}/memberOf`) ? groups : read(p)));
    expect(actions.filter((a) => a.actionType === "remove_group_member").map((a) => (a.beforeState as { groupId: string }).groupId)).toEqual([gid(804)]);
  });

  test("leaves group memberships alone by default", async () => {
    const actions = await planOf("disabled-user-license-group-reclaim", { protectedSkuPartNumbers: [] }, read);
    expect(actions.some((a) => a.actionType === "remove_group_member")).toBe(false);
  });

  test("licence writes use LicenseAssignment.ReadWrite.All, not User.ReadWrite.All", () => {
    for (const id of ["disabled-user-license-group-reclaim", "dormant-user-license-reclaim"]) {
      const perms = getAutomation(id)!.requiredPermissions;
      expect(perms).toContain("LicenseAssignment.ReadWrite.All");
      expect(perms).not.toContain("User.ReadWrite.All");
    }
  });
});

describe("expired-app-secret-hygiene", () => {
  const APP = gid(901), OWNER = gid(902);
  const reader = (owner: unknown) => (p: string) => {
    const b = bare(p);
    if (b === "/applications") return [{ id: APP, appId: APP, displayName: "Orphan", passwordCredentials: [], owners: [] }];
    if (b === `/users/${OWNER}`) return owner;
    return undefined;
  };
  for (const [name, owner] of [
    ["a missing user", new Error("404")],
    ["a disabled user", { id: OWNER, accountEnabled: false, userType: "Member" }],
    ["a guest", { id: OWNER, accountEnabled: true, userType: "Guest" }],
  ] as const) {
    test(`refuses ${name} as the fallback custodian`, async () => {
      // A missing user fails on the Graph 404 itself; the others name the custodian.
      await expect(planOf("expired-app-secret-hygiene", { fallbackOwnerUserId: OWNER }, reader(owner))).rejects.toThrow(owner instanceof Error ? /404/ : /custodian/i);
    });
  }
  test("assigns an enabled member custodian", async () => {
    const actions = await planOf("expired-app-secret-hygiene", { fallbackOwnerUserId: OWNER }, reader({ id: OWNER, accountEnabled: true, userType: "Member" }));
    expect(actions.map((a) => a.actionType)).toEqual(["assign_fallback_app_owner"]);
  });
});

describe("external-mailbox-forwarding-remediation", () => {
  const OK = gid(1001), DENIED = gid(1002), NOMAILBOX = gid(1003);
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/organization") return [{ verifiedDomains: [{ name: "contoso.com" }] }];
    if (b === "/users") return [OK, DENIED, NOMAILBOX].map((id) => ({ id, userPrincipalName: `${id}@contoso.com`, mail: `${id}@contoso.com`, assignedLicenses: [{ skuId: "x" }] }));
    if (b === `/users/${OK}/mailFolders/inbox/messageRules`) return [];
    if (b === `/users/${DENIED}/mailFolders/inbox/messageRules`) return new Error("Graph 403: Access is denied. Check credentials and try again.");
    if (b === `/users/${NOMAILBOX}/mailFolders/inbox/messageRules`) return new Error("Graph 404: MailboxNotEnabledForRESTAPI");
    return undefined;
  };

  test("a mailbox Argus could not read is reported, not counted as clean", async () => {
    const def = getAutomation("external-mailbox-forwarding-remediation")!;
    const plan = await def.plan(fake(read).transport, defaultParamsForAutomation(def));
    const unread = plan.actions.filter((a) => a.reportOnly);
    expect(unread.map((a) => a.targetId)).toEqual([DENIED]);
    expect(unread[0]!.reason).toMatch(/not checked/i);
  });

  test("is not paired with the DLP alerts report", () => {
    expect(getAutomation("external-mailbox-forwarding-remediation")!.pairedReportId ?? null).toBeNull();
  });
});

describe("risky-oauth-consent-revocation", () => {
  const GRAPH_SP = gid(1101), OTHER_API = gid(1102), BAD = gid(1103), GONE = gid(1104);
  const grant = (id: string, clientId: string, resourceId: string) => ({ id, clientId, resourceId, consentType: "Principal", principalId: gid(1), scope: "Mail.Send User.Read" });
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/organization") return [{ id: gid(9) }];
    if (b === "/oauth2PermissionGrants") return [grant("g-graph", BAD, GRAPH_SP), grant("g-other", BAD, OTHER_API), grant("g-gone", GONE, GRAPH_SP)];
    if (b === `/servicePrincipals/${BAD}`) return { id: BAD, appId: "bad-app", displayName: "Bad", appOwnerOrganizationId: gid(77) };
    if (b === `/servicePrincipals/${GONE}`) return new Error("Graph 500: transient");
    if (b === `/servicePrincipals/${GRAPH_SP}`) return { id: GRAPH_SP, appId: "00000003-0000-0000-c000-000000000000", displayName: "Microsoft Graph" };
    if (b === `/servicePrincipals/${OTHER_API}`) return { id: OTHER_API, appId: "custom-api", displayName: "Line-of-business API" };
    return undefined;
  };

  test("revokes only grants whose risky scope is on Microsoft Graph or Exchange", async () => {
    const actions = await planOf("risky-oauth-consent-revocation", {}, read);
    expect(actions.map((a) => a.targetId)).toEqual(["g-graph"]);
  });

  test("a client app it cannot read is reported, never revoked", async () => {
    const def = getAutomation("risky-oauth-consent-revocation")!;
    const plan = await def.plan(fake(read).transport, defaultParamsForAutomation(def));
    expect(plan.actions.filter((a) => a.reportOnly).map((a) => a.targetId)).toEqual(["g-gone"]);
  });

  test("is not paired with service principal sign-ins", () => {
    expect(getAutomation("risky-oauth-consent-revocation")!.pairedReportId ?? null).toBeNull();
  });

  test("a grant whose API can't be read is reported as not checked, never revoked or dropped", async () => {
    const BROKEN = gid(1105);
    const reader = (p: string) => {
      const b = bare(p);
      if (b === "/oauth2PermissionGrants") return [grant("g-broken", BAD, BROKEN), grant("g-broken-2", BAD, BROKEN)];
      if (b === `/servicePrincipals/${BROKEN}`) return new Error("Graph 500: transient");
      return read(p);
    };
    const def = getAutomation("risky-oauth-consent-revocation")!;
    const plan = await def.plan(fake(reader).transport, defaultParamsForAutomation(def));
    expect(plan.actions.map((a) => `${a.actionType} ${a.targetId} ${a.reportOnly === true}`)).toEqual([
      "oauth2_grant_not_checked g-broken true",
      "oauth2_grant_not_checked g-broken-2 true",
    ]);
  });
});

describe("risky-oauth-consent-revocation app-only permissions", () => {
  const GRAPH_SP = gid(1111), BAD = gid(1112), VERIFIED = gid(1113), OWN = gid(1114);
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/organization") return [{ id: gid(9) }];
    if (b === "/oauth2PermissionGrants") return [];
    if (b === "/servicePrincipals") return [{ id: GRAPH_SP, appId: "00000003-0000-0000-c000-000000000000", displayName: "Microsoft Graph", appRoles: [{ id: "r1", value: "Mail.Read" }, { id: "r2", value: "User.Read.All" }] }];
    if (b === `/servicePrincipals/${GRAPH_SP}/appRoleAssignedTo`)
      return [
        { id: "a-bad", appRoleId: "r1", principalId: BAD, principalType: "ServicePrincipal" },
        { id: "a-low", appRoleId: "r2", principalId: BAD, principalType: "ServicePrincipal" },
        { id: "a-verified", appRoleId: "r1", principalId: VERIFIED, principalType: "ServicePrincipal" },
        { id: "a-own", appRoleId: "r1", principalId: OWN, principalType: "ServicePrincipal" },
      ];
    if (b === `/servicePrincipals/${BAD}`) return { id: BAD, appId: "bad-app", displayName: "Bad", appOwnerOrganizationId: gid(77) };
    if (b === `/servicePrincipals/${VERIFIED}`) return { id: VERIFIED, appId: "v-app", appOwnerOrganizationId: gid(78), verifiedPublisher: { verifiedPublisherId: "42" } };
    if (b === `/servicePrincipals/${OWN}`) return { id: OWN, appId: "own-app", appOwnerOrganizationId: gid(9) };
    return undefined;
  };

  test("reports a high-risk app-only permission of an unverified external app, report only", async () => {
    const def = getAutomation("risky-oauth-consent-revocation")!;
    const plan = await def.plan(fake(read).transport, defaultParamsForAutomation(def));
    expect(plan.actions.map((a) => `${a.actionType} ${a.targetId} ${a.reportOnly === true}`)).toEqual(["report_app_only_permission a-bad true"]);
  });

  test("never removes an app-only permission", async () => {
    expect(await applyAll("risky-oauth-consent-revocation", {}, read)).toEqual([]);
  });

  test("an API whose app-only permissions can't be read is reported as not checked", async () => {
    const def = getAutomation("risky-oauth-consent-revocation")!;
    const plan = await def.plan(fake((p) => (bare(p).endsWith("/appRoleAssignedTo") ? new Error("Graph 503") : read(p))).transport, defaultParamsForAutomation(def));
    expect(plan.actions.map((a) => `${a.actionType} ${a.targetId} ${a.reportOnly === true}`)).toEqual([`app_role_assignments_not_checked ${GRAPH_SP} true`]);
  });
});

describe("risky-workload-identity-containment", () => {
  const TENANT = gid(1290);
  const sps: Record<string, Record<string, unknown>> = {
    [gid(1201)]: { appOwnerOrganizationId: gid(55), servicePrincipalType: "Application" },
    [gid(1202)]: { appOwnerOrganizationId: null, servicePrincipalType: "Application" },
    [gid(1203)]: { appOwnerOrganizationId: gid(55), servicePrincipalType: "ManagedIdentity" },
    [gid(1204)]: { appOwnerOrganizationId: "72f988bf-86f1-41af-91ab-2d7cd011db47", servicePrincipalType: "Application" },
    [gid(1205)]: { appOwnerOrganizationId: TENANT, servicePrincipalType: "Application" },
  };
  const read = (p: string) => {
    const b = bare(p);
    if (b === "/organization") return [{ id: TENANT }];
    if (b === "/identityProtection/riskyServicePrincipals") return Object.keys(sps).map((id) => ({ id, appId: id, riskLevel: "high", riskState: "atRisk" }));
    if (b === `/applications(appId='${gid(1205)}')`) return { id: "app-obj", passwordCredentials: [{ keyId: "live", endDateTime: daysAgo(-30) }, { keyId: "dead", endDateTime: daysAgo(30) }] };
    const id = b.replace("/servicePrincipals/", "");
    if (sps[id]) return { id, appId: id, accountEnabled: true, ...sps[id] };
    return undefined;
  };

  test("contains own and third-party application principals with a known owner, never Microsoft's", async () => {
    const actions = await planOf("risky-workload-identity-containment", {}, read);
    expect(actions.map((a) => a.targetId)).toEqual([gid(1201), gid(1205)]);
  });

  test("tells an app registered in this tenant from a third-party app by the tenant id", async () => {
    const actions = await planOf("risky-workload-identity-containment", {}, read);
    expect(actions[0]!.reason).toContain(`third-party app owned by tenant ${gid(55)}`);
    expect(actions[1]!.reason).toContain("app registered in this tenant");
  });

  test("lists the own app's live credentials to rotate as report-only lines, never writes them", async () => {
    const def = getAutomation("risky-workload-identity-containment")!;
    const plan = await def.plan(fake(read).transport, defaultParamsForAutomation(def));
    const rotate = plan.actions.filter((a) => a.actionType === "rotate_app_credential");
    expect(rotate.map((a) => `${a.targetId} ${a.reportOnly === true}`)).toEqual(["app-obj:live true"]);
    const writes = await applyAll("risky-workload-identity-containment", {}, read);
    expect(writes).toEqual([`PATCH /servicePrincipals/${gid(1201)}`, `PATCH /servicePrincipals/${gid(1205)}`]);
  });

  test("plans nothing when the tenant id can't be read", async () => {
    const def = getAutomation("risky-workload-identity-containment")!;
    const plan = await def.plan(fake((p) => (bare(p) === "/organization" ? [] : read(p))).transport, defaultParamsForAutomation(def));
    expect(plan.actions).toEqual([]);
    expect(plan.summary).toMatch(/tenant's id/);
  });

  test("does not confirm compromise unless asked", async () => {
    const writes = await applyAll("risky-workload-identity-containment", {}, read);
    expect(writes.some((w) => w.includes("confirmCompromised"))).toBe(false);
  });
});

describe("stale-device-hygiene", () => {
  const read = (p: string) =>
    bare(p) === "/deviceManagement/managedDevices"
      ? [{ id: gid(1301), deviceName: "OLD-PC", lastSyncDateTime: daysAgo(400), managementAgent: "mdm", operatingSystem: "Windows" }]
      : bare(p) === "/devices" ? [] : undefined;

  test("does not retire Intune devices unless a retire threshold is set", async () => {
    const actions = await planOf("stale-device-hygiene", {}, read);
    expect(actions.filter((a) => a.actionType === "retire_intune_device")).toEqual([]);
  });

  test("records a retire as requested, not as done", async () => {
    const actions = await planOf("stale-device-hygiene", { retireIntuneAfterDays: 90 }, read);
    expect(actions[0]!.plannedAfterState).toEqual({ retireRequested: true });
  });
});

describe("ownerless-m365-group-remediation", () => {
  const GRP = gid(1401), CUST = gid(1402);
  const reader = (custodian: unknown) => (p: string) => {
    const b = bare(p);
    if (b === "/groups") return [{ id: GRP, displayName: "Team", owners: [] }];
    if (b === `/users/${CUST}`) return custodian;
    if (b.startsWith(`/groups/${GRP}/members`)) return [];
    return undefined;
  };

  test("refuses a disabled fallback custodian", async () => {
    await expect(planOf("ownerless-m365-group-remediation", { fallbackOwnerUserId: CUST }, reader({ id: CUST, accountEnabled: false, userType: "Member" }))).rejects.toThrow(/custodian/i);
  });

  test("does not offer a rollback back to zero owners", async () => {
    const actions = await planOf("ownerless-m365-group-remediation", { fallbackOwnerUserId: CUST }, reader({ id: CUST, accountEnabled: true, userType: "Member" }));
    expect(actions).toHaveLength(1);
    expect(actions[0]!.rollbackPayload ?? null).toBeNull();
  });

  test("reads members without an OData cast", async () => {
    const seen: string[] = [];
    await planOf("ownerless-m365-group-remediation", { fallbackOwnerUserId: CUST, promoteActiveMemberFirst: true }, (p) => (seen.push(p), reader({ id: CUST, accountEnabled: true, userType: "Member" })(p)));
    expect(seen.some((p) => p.includes("microsoft.graph.user"))).toBe(false);
  });
});

describe("unsupported-os-lifecycle", () => {
  const GRP = gid(1501);
  const reader = (group: Record<string, unknown>) => (p: string) => {
    const b = bare(p);
    if (b === `/groups/${GRP}`) return { id: GRP, displayName: "Unsupported", groupTypes: [], ...group };
    if (b === "/deviceManagement/managedDevices") return [
      { id: "m1", deviceName: "OLD-1", operatingSystem: "Windows", osVersion: "10.0.19045", azureADDeviceId: "d1" },
      { id: "m2", deviceName: "LTSC-KIOSK", operatingSystem: "Windows", osVersion: "10.0.17763", azureADDeviceId: "d2" },
    ];
    if (b === "/devices") return [{ id: gid(1511), deviceId: "d1" }, { id: gid(1512), deviceId: "d2" }];
    if (b.startsWith(`/groups/${GRP}/members`)) return [];
    return undefined;
  };

  test("skips devices on the exemption list (LTSC, ESU)", async () => {
    const actions = await planOf("unsupported-os-lifecycle", { targetGroupId: GRP, excludedDeviceNames: ["ltsc-kiosk"] }, reader({}));
    expect(actions.map((a) => a.targetId)).toEqual([gid(1511)]);
  });

  test("refuses a role-assignable target group", async () => {
    await expect(planOf("unsupported-os-lifecycle", { targetGroupId: GRP }, reader({ isAssignableToRole: true }))).rejects.toThrow(/role-assignable/);
  });

  test("declares Device.ReadWrite.All for adding devices to a group", () => {
    // Microsoft Graph "Add members": an application needs GroupMember.ReadWrite.All and Device.ReadWrite.All for a device.
    expect(getAutomation("unsupported-os-lifecycle")!.requiredPermissions).toEqual(expect.arrayContaining(["GroupMember.ReadWrite.All", "Device.ReadWrite.All"]));
  });

  test("the default Windows floor is Windows 11 24H2, so 21H2 to 23H2 are flagged", async () => {
    const def = getAutomation("unsupported-os-lifecycle")!;
    expect(defaultParamsForAutomation(def).minWindowsVersion).toBe("10.0.26100");
    const read = (p: string) => {
      const b = bare(p);
      if (b === "/deviceManagement/managedDevices") return [
        { id: "m21", deviceName: "W11-21H2", operatingSystem: "Windows", osVersion: "10.0.22000.2538", azureADDeviceId: "d21" },
        { id: "m23", deviceName: "W11-23H2", operatingSystem: "Windows", osVersion: "10.0.22631.4460", azureADDeviceId: "d23" },
        { id: "m24", deviceName: "W11-24H2", operatingSystem: "Windows", osVersion: "10.0.26100.2033", azureADDeviceId: "d24" },
      ];
      if (b === "/devices") return [{ id: gid(1521), deviceId: "d21" }, { id: gid(1523), deviceId: "d23" }, { id: gid(1524), deviceId: "d24" }];
      return reader({})(p);
    };
    const actions = await planOf("unsupported-os-lifecycle", { targetGroupId: GRP }, read);
    expect(actions.map((a) => a.targetId)).toEqual([gid(1521), gid(1523)]);
  });

  test("devices without an OS version or an Entra object are listed as report-only lines, never written", async () => {
    const read = (p: string) => {
      const b = bare(p);
      if (b === "/deviceManagement/managedDevices") return [
        { id: "m-nover", deviceName: "NO-VERSION", operatingSystem: "Windows", azureADDeviceId: "d1" },
        { id: "m-noentra", deviceName: "NO-ENTRA", operatingSystem: "Windows", osVersion: "10.0.19045", azureADDeviceId: "00000000-0000-0000-0000-000000000000" },
        { id: "m-linux", deviceName: "LINUX", operatingSystem: "Linux", osVersion: "6.1", azureADDeviceId: "d2" },
      ];
      if (b === "/devices") return [{ id: gid(1511), deviceId: "d1" }, { id: gid(1512), deviceId: "d2" }];
      return reader({})(p);
    };
    const def = getAutomation("unsupported-os-lifecycle")!;
    const plan = await def.plan(fake(read).transport, { ...defaultParamsForAutomation(def), targetGroupId: GRP });
    // Linux has no minimum, so it is out of scope, not "not evaluated".
    expect(plan.actions.map((a) => `${a.actionType} ${a.targetId} ${a.reportOnly === true}`)).toEqual([
      "report_device_not_evaluated m-nover true",
      "report_device_not_evaluated m-noentra true",
    ]);
    expect(await applyAll("unsupported-os-lifecycle", { targetGroupId: GRP }, read)).toEqual([]);
  });

  test("reads members without an OData cast", async () => {
    const seen: string[] = [];
    await planOf("unsupported-os-lifecycle", { targetGroupId: GRP }, (p) => (seen.push(p), reader({})(p)));
    expect(seen.some((p) => p.includes("microsoft.graph.device"))).toBe(false);
  });
});

describe("high-risk automations", () => {
  test("exactly the automations that can grant themselves more access are flagged", () => {
    const flagged = listAutomations().filter((a) => tier0Permissions(a.requiredPermissions).length > 0).map((a) => a.id).sort();
    expect(flagged).toEqual(["expired-app-secret-hygiene", "privileged-role-drift-guard", "risky-workload-identity-containment"]);
  });
});

describe("risky-oauth-consent-revocation default scopes", () => {
  test("cover read-only mail and file access, the usual consent-phishing ask", () => {
    const def = getAutomation("risky-oauth-consent-revocation")!;
    const scopes = defaultParamsForAutomation(def).highRiskScopes as string[];
    expect(scopes).toEqual(expect.arrayContaining(["Mail.Read", "Files.Read.All", "Sites.Read.All"]));
  });
});
