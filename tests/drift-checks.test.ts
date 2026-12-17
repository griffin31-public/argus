import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-checks-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d3".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { settingsDao } = await import("../src/db/dao/settings");
const { driftBaselinesDao, driftItemsDao, driftPacksDao } = await import("../src/db/dao/drift");
const { runBreakGlassExclusionCheck, runLiveEntraBaselineDiff, runPrivilegedRoleCheck } = await import(
  "../src/services/drift/checks"
);
const { syncPackTcmDrifts } = await import("../src/services/drift/sync");

beforeAll(() => {
  runMigrations();
});
beforeEach(() => {
  settingsDao.update({ protectedPrincipals: [], protectedMode: "report" });
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("Argus-native drift checks", () => {
  test("runPrivilegedRoleCheck flags unapproved active and PIM eligible holders (and handles P2 403 gracefully)", async () => {
    driftPacksDao.upsert("identity-core", { enabled: true });
    driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "admin",
      resources: [
        {
          resourceType: "argus.check.privileged-role-holders",
          displayName: "Global Administrator",
          properties: { holders: ["approved-ga-id"] },
        },
      ],
    });

    const t = {
      get: async <T>(path: string) => {
        if (path.includes("roleDefinitions")) {
          return { value: [{ id: "rd-ga", displayName: "Global Administrator" }] as T[], latencyMs: 1 };
        }
        if (path.includes("roleAssignments")) {
          return {
            value: [
              { id: "a1", principalId: "approved-ga-id", roleDefinitionId: "rd-ga" },
              { id: "a2", principalId: "rogue-ga-id", roleDefinitionId: "rd-ga" },
            ] as T[],
            latencyMs: 1,
          };
        }
        if (path.includes("roleEligibilityScheduleInstances")) {
          throw new Error("403 Forbidden (no P2)");
        }
        return { value: [] as T[], latencyMs: 1 };
      },
      getOne: async <T>(path: string) => {
        if (path.includes("rogue-ga-id")) {
          return { data: { userPrincipalName: "rogue@contoso.com" } as T, latencyMs: 1 };
        }
        return { data: {} as T, latencyMs: 1 };
      },
    };

    const res = await runPrivilegedRoleCheck(
      "identity-core",
      { check: "privileged-role-holders", roles: ["Global Administrator"], include: ["active", "eligible"] },
      t,
    );
    expect(res.found).toBe(1);
    const items = driftItemsDao.listOpen();
    expect(items).toHaveLength(1);
    expect(items[0].label).toBe("suspicious");
    expect(items[0].diffs[0].current).toBe("rogue@contoso.com");
  });

  test("runBreakGlassExclusionCheck flags enabled All-users CA policy missing break-glass exclusion", async () => {
    settingsDao.update({
      protectedPrincipals: [{ kind: "user", value: "bg1@contoso.com", breakGlass: true }],
      protectedMode: "report",
    });

    const t = {
      get: async <T>(path: string) => {
        if (path.includes("conditionalAccess/policies")) {
          return {
            value: [
              {
                id: "ca-1",
                displayName: "Require MFA for All",
                state: "enabled",
                conditions: { users: { includeUsers: ["All"], excludeUsers: [] } },
              },
              {
                id: "ca-2",
                displayName: "Require MFA Safe",
                state: "enabled",
                conditions: { users: { includeUsers: ["All"], excludeUsers: ["bg-uid-1"] } },
              },
            ] as T[],
            latencyMs: 1,
          };
        }
        return { value: [] as T[], latencyMs: 1 };
      },
      getOne: async <T>(path: string) => {
        if (path.includes("/users/")) {
          return { data: { id: "bg-uid-1", userPrincipalName: "bg1@contoso.com" } as T, latencyMs: 1 };
        }
        return { data: {} as T, latencyMs: 1 };
      },
    };

    const res = await runBreakGlassExclusionCheck("identity-core", t);
    expect(res.found).toBe(1);
    const bgItem = driftItemsDao.listOpen().find((i) => i.resourceType === "argus.check.break-glass-excluded-from-ca");
    expect(bgItem?.resourceName).toBe("Require MFA for All");
    expect(bgItem?.label).toBe("suspicious");
  });

  test("runLiveEntraBaselineDiff detects new/changed/missing CA policies and Security Defaults, survives TCM sync, and resolves when restored", async () => {
    driftPacksDao.upsert("identity-core", { enabled: true, monitorId: "mon-live" });
    driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "admin",
      resources: [
        {
          resourceType: "microsoft.entra.conditionalaccesspolicy",
          displayName: "AADConditionalAccessPolicy-Require MFA",
          properties: { DisplayName: "Require MFA", State: "enabled" },
        },
        {
          resourceType: "microsoft.entra.conditionalaccesspolicy",
          displayName: "AADConditionalAccessPolicy-Block Legacy",
          properties: { DisplayName: "Block Legacy", State: "enabled" },
        },
        {
          resourceType: "microsoft.entra.namedlocationpolicy",
          displayName: "AADNamedLocationPolicy-Office",
          properties: { DisplayName: "Office", IsTrusted: true },
        },
        {
          resourceType: "microsoft.entra.securitydefaults",
          displayName: "AADSecurityDefaults",
          properties: { DisplayName: "Security Defaults", IsEnabled: true },
        },
      ],
    });

    let restored = false;
    const t = {
      get: async <T>(path: string) => {
        if (path.includes("conditionalAccess/policies")) {
          return {
            value: (restored
              ? [
                  { id: "ca-1", displayName: "Require MFA", state: "enabled" },
                  { id: "ca-2", displayName: "Block Legacy", state: "enabled" },
                ]
              : [
                  { id: "ca-1", displayName: "Require MFA", state: "disabled" },
                  { id: "ca-3", displayName: "New Admin MFA", state: "enabledForReportingButNotEnforced" },
                ]) as T[],
            latencyMs: 1,
          };
        }
        if (path.includes("namedLocations")) {
          return { value: [{ id: "loc-1", displayName: "Office", isTrusted: true }] as T[], latencyMs: 1 };
        }
        return { value: [] as T[], latencyMs: 1 };
      },
      getOne: async <T>(path: string) => {
        if (path.includes("identitySecurityDefaultsEnforcementPolicy")) {
          return { data: { isEnabled: restored } as T, latencyMs: 1 };
        }
        if (path.includes("directoryAudits")) {
          return {
            data: {
              value: [
                {
                  id: "aud-1",
                  activityDisplayName: "Add conditional access policy",
                  activityDateTime: "2026-12-15T13:45:00Z",
                  initiatedBy: { user: { userPrincipalName: "admin@contoso.com", ipAddress: "10.1.2.3" } },
                  targetResources: [{ id: "ca-3", displayName: "New Admin MFA" }],
                },
              ],
            } as T,
            latencyMs: 1,
          };
        }
        return { data: {} as T, latencyMs: 1 };
      },
    };

    const res = await runLiveEntraBaselineDiff("identity-core", t);
    expect(res.found).toBe(4);

    // TCM poll returning [] must NOT wipe live-diff findings
    await syncPackTcmDrifts("identity-core", { transport: t });

    const liveItems = driftItemsDao.listOpen().filter((i) => i.context?.source === "live-diff");
    expect(liveItems).toHaveLength(4);
    const added = liveItems.find((i) => i.kind === "new" && i.resourceName === "New Admin MFA");
    expect(added?.label).toBe("review");
    expect(added?.context?.actor).toBe("admin@contoso.com");
    expect(liveItems.find((i) => i.kind === "changed" && i.resourceName === "Require MFA")?.label).toBe("suspicious");
    expect(liveItems.find((i) => i.kind === "missing" && i.resourceName === "Block Legacy")?.label).toBe("suspicious");
    expect(liveItems.find((i) => i.resourceType === "microsoft.entra.securitydefaults")?.label).toBe("suspicious");

    restored = true;
    const afterRestore = await runLiveEntraBaselineDiff("identity-core", t);
    expect(afterRestore.resolved).toBe(4);
    expect(driftItemsDao.listOpen().filter((i) => i.context?.source === "live-diff")).toHaveLength(0);
  });
});
