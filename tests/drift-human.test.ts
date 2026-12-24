import { describe, test, expect } from "bun:test";
import type { DriftItem } from "../src/db/schema";
import { loadDriftPacks } from "../src/plugins/yaml-drift-packs";
import { explainDriftFailure, groupBaselineResources, humanizeDriftItem, summarizeWatchedGroups } from "../src/lib/drift-human";

function makeItem(over: Partial<DriftItem>): DriftItem {
  return {
    id: "id-1",
    packId: "identity-core",
    kind: "changed",
    resourceType: "microsoft.entra.conditionalaccesspolicy",
    resourceName: "AADConditionalAccessPolicy-MFA for partners",
    resourceKey: "k1",
    diffs: [],
    status: "open",
    label: "suspicious",
    context: {},
    firstSeenAt: "2026-12-15T10:00:00.000Z",
    lastSeenAt: "2026-12-15T10:00:00.000Z",
    resolvedBy: null,
    resolvedAt: null,
    ...over,
  };
}

describe("humanizeDriftItem", () => {
  test("translates Conditional Access policy disablement into plain English while keeping technical details", () => {
    const h = humanizeDriftItem(
      makeItem({
        diffs: [{ property: "State", expected: "enabled", current: "disabled" }],
        context: { actor: "alice@contoso.com", actorIp: "1.2.3.4", auditEvent: "Update CA policy" },
      }),
    );
    expect(h.area).toBe("Sign-in rules");
    expect(h.urgencyLabel).toBe("Urgent");
    expect(h.barTone).toBe("danger");
    expect(h.headline).toBe("Sign-in rule turned off: MFA for partners");
    expect(h.beforeHuman).toBe("Enabled");
    expect(h.nowHuman).toBe("Turned off");
    expect(h.actor).toBe("alice@contoso.com");
    expect(h.actorIp).toBe("1.2.3.4");
    expect(h.technical.resourceType).toBe("microsoft.entra.conditionalaccesspolicy");
    expect(h.technical.auditEvent).toBe("Update CA policy");
  });

  test("translates authorizationPolicy tenant creation change", () => {
    const h = humanizeDriftItem(
      makeItem({
        resourceType: "microsoft.entra.authorizationpolicy",
        resourceName: "AADAuthorizationPolicy",
        label: "review",
        diffs: [{ property: "DefaultUserRoleAllowedToCreateTenants", expected: false, current: true }],
      }),
    );
    expect(h.headline).toBe("Regular users can now create new tenants");
    expect(h.beforeHuman).toBe("Blocked for regular users");
    expect(h.nowHuman).toBe("Allowed for anyone");
    expect(h.urgencyLabel).toBe("Needs review");
    expect(h.barTone).toBe("warn");
  });

  test("translates Argus-native role holder and break-glass checks", () => {
    const roleItem = humanizeDriftItem(
      makeItem({
        kind: "new",
        resourceType: "argus.check.privileged-role-holders",
        resourceName: "Global Administrator",
        diffs: [{ property: "activeHolder", expected: "Approved admin list", current: "temp@contoso.com" }],
      }),
    );
    expect(roleItem.headline).toBe("New Global Administrator admin added");
    expect(roleItem.nowHuman).toBe("+ temp@contoso.com");

    const bgItem = humanizeDriftItem(
      makeItem({
        resourceType: "argus.check.break-glass-excluded-from-ca",
        resourceName: "Require MFA",
      }),
    );
    expect(bgItem.headline).toBe("Emergency account not excluded from Require MFA");
    expect(bgItem.beforeHuman).toBe("Excluded");
    expect(bgItem.nowHuman).toBe("Not excluded");
  });

  test("translates Intune, Exchange, Teams, and Purview drift items cleanly", () => {
    const intune = humanizeDriftItem(
      makeItem({
        packId: "intune-endpoint-security",
        resourceType: "microsoft.intune.devicecompliancepolicywindows10",
        resourceName: "Win10 Baseline Compliance",
        diffs: [{ property: "BitLockerEnabled", expected: true, current: false }],
      }),
    );
    expect(intune.area).toBe("Device compliance");
    expect(intune.headline).toBe("Device compliance rule changed: Win10 Baseline Compliance");

    const exo = humanizeDriftItem(
      makeItem({
        packId: "exchange-mail-security",
        resourceType: "microsoft.exchange.antiphishpolicy",
        resourceName: "Strict Anti-Phish",
        diffs: [{ property: "Enabled", expected: true, current: false }],
      }),
    );
    expect(exo.area).toBe("Mail security");
    expect(exo.headline).toBe("Anti-phishing policy changed: Strict Anti-Phish");

    const teams = humanizeDriftItem(
      makeItem({
        packId: "teams-governance",
        resourceType: "microsoft.teams.federationconfiguration",
        resourceName: "Global Federation",
        diffs: [{ property: "AllowFederatedUsers", expected: false, current: true }],
      }),
    );
    expect(teams.area).toBe("External & guest access");
    expect(teams.headline).toBe("Teams external access setting changed: Global Federation");

    const purview = humanizeDriftItem(
      makeItem({
        packId: "defender-purview-compliance",
        resourceType: "microsoft.securityandcompliance.dlpcompliancepolicy",
        resourceName: "PII Protection",
        kind: "missing",
      }),
    );
    expect(purview.area).toBe("Data loss prevention");
    expect(purview.headline).toBe("DLP policy removed: PII Protection");
    expect(purview.nowHuman).toBe("Removed");
  });
});

describe("summarizeWatchedGroups and groupBaselineResources", () => {
  test("summarizes Contoso-style 158 resources cleanly with Role Definitions collapsed by default", () => {
    const pack = loadDriftPacks().entries.find((e) => e.pack.id === "identity-core")!.pack;
    const resources = [
      { resourceType: "microsoft.entra.conditionalaccesspolicy", displayName: "AADConditionalAccessPolicy-Require MFA", properties: {} },
      { resourceType: "microsoft.entra.namedlocationpolicy", displayName: "AADNamedLocationPolicy-Office", properties: {} },
      { resourceType: "microsoft.entra.securitydefaults", displayName: "AADSecurityDefaults", properties: {} },
      { resourceType: "microsoft.entra.authorizationpolicy", displayName: "AADAuthorizationPolicy", properties: {} },
      ...Array.from({ length: 143 }, (_, i) => ({
        resourceType: "microsoft.entra.roledefinition",
        displayName: `AADRoleDefinition-Role ${i}`,
        properties: {},
      })),
    ];

    const summary = summarizeWatchedGroups(pack, {
      id: "b1",
      packId: pack.id,
      version: 1,
      resources,
      snapshotJobId: null,
      approvedBy: "admin",
      approvedAt: "2026-12-15T10:00:00.000Z",
      createdAt: "2026-12-15T10:00:00.000Z",
    });
    expect(summary.groups).toHaveLength(4);
    expect(summary.roleDefinitionsCount).toBe(143);

    const groups = groupBaselineResources(resources);
    const rolesGroup = groups.find((g) => g.id === "roles");
    expect(rolesGroup?.count).toBe(143);
    expect(rolesGroup?.defaultOpen).toBe(false);
    expect(groups.find((g) => g.id === "ca")?.defaultOpen).toBe(true);
  });

  test("summarizes Intune, Exchange, Teams, and Purview watched groups accurately", () => {
    const allPacks = loadDriftPacks().entries.map((e) => e.pack);
    for (const id of [
      "intune-endpoint-security",
      "exchange-mail-security",
      "teams-governance",
      "defender-purview-compliance",
    ]) {
      const pack = allPacks.find((p) => p.id === id)!;
      const summary = summarizeWatchedGroups(pack, null);
      expect(summary.groups).toHaveLength(3);
      expect(summary.roleDefinitionsCount).toBe(0);
    }
  });
});

test("the retention pack says it watches retention policies only", () => {
  const pack = loadDriftPacks().entries.find((e) => e.pack.id === "purview-retention")!.pack;
  expect(pack.watch.map((w) => ("tcm" in w ? w.tcm : w.check))).toEqual(["microsoft.securityandcompliance.retentioncompliancepolicy"]);
  expect(summarizeWatchedGroups(pack, null).groups.map((g) => g.title)).toEqual(["Retention policies"]);
});

describe("explainDriftFailure", () => {
  test("classifies missing license, missing scopes, unsupported types, workload roles, and generic fallback", () => {
    const lic = explainDriftFailure({
      workload: "purview",
      rawError: "Tenant does not have a valid Purview compliance license",
    });
    expect(lic.reason).toBe("license");
    expect(lic.badge).toBe("Missing license");
    expect(lic.summary).toContain("license");

    const scopes = explainDriftFailure({
      workload: "intune",
      errorDetails: [
        'Error during Export: [Forbidden] : {"Message":"Application is not authorized to perform this operation. Application must have one of the following scopes: DeviceManagementConfiguration.Read.All, DeviceManagementConfiguration.ReadWrite.All - Operation ID"}',
        'Application must have one of the following scopes: DeviceManagementApps.Read.All, DeviceManagementApps.ReadWrite.All - Url',
      ],
    });
    expect(scopes.reason).toBe("permissions");
    expect(scopes.badge).toBe("Missing permissions");
    expect(scopes.action).toContain("DeviceManagementConfiguration.Read.All");
    expect(scopes.action).toContain("DeviceManagementApps.Read.All");
    expect(scopes.action).not.toContain("ReadWrite");

    const unsupported = explainDriftFailure({
      workload: "purview",
      rawError: "ResourceType 'microsoft.securityandcompliance.sensitivitylabel' is not supported.",
    });
    expect(unsupported.reason).toBe("unsupported");
    expect(unsupported.badge).toBe("Unsupported");
    expect(unsupported.action).toContain("microsoft.securityandcompliance.sensitivitylabel");

    const teams = explainDriftFailure({
      workload: "teams",
      errorDetails: ['Error retrieving data: {"code":"Forbidden","message":"Access Denied."}'],
    });
    expect(teams.reason).toBe("role");
    expect(teams.badge).toBe("Needs tenant role");
    expect(teams.action).toContain("Teams Reader");

    const exo = explainDriftFailure({
      workload: "exchange",
      errorDetails: ["microsoft.exchange.antiphishpolicy: Errors encountered while establishing connection with underlying workload"],
    });
    expect(exo.reason).toBe("role");
    expect(exo.badge).toBe("Needs tenant role");
    expect(exo.action).toContain("Exchange.ManageAsApp");

    const purviewDenied = explainDriftFailure({
      workload: "purview",
      errorDetails: ["Errors encountered while establishing connection with underlying workload"],
    });
    expect(purviewDenied.reason).toBe("role");
    expect(purviewDenied.badge).toBe("License or role needed");
    expect(purviewDenied.summary).toContain("Purview");

    const generic = explainDriftFailure({
      workload: "entra",
      rawError: "Upstream gateway timed out\nstack frame",
    });
    expect(generic.reason).toBe("error");
    expect(generic.badge).toBe("Setup failed");
    expect(generic.action).toBe("Upstream gateway timed out");
  });
});
