import { describe, expect, test } from "bun:test";
import {
  checkGraphFieldsInDirs,
  checkGraphRead,
  checkGraphWrite,
  collectGraphReads,
  collectGraphWrites,
  splitPath,
} from "@/plugins/graph-schema/check";
import { GRAPH_ROUTES, GRAPH_WRITE_ROUTES, type GraphApiFields } from "@/plugins/graph-schema/routes";
import GRAPH_FIELDS from "@/plugins/graph-schema/graph-fields.generated.json";
import { AUTOMATION_TARGET_TYPES } from "@/services/automations/target-types";

const GENERATED = GRAPH_FIELDS as Record<"v1.0" | "beta", GraphApiFields>;
/** v1.0 field names by type. */
const FIELDS = Object.fromEntries(Object.entries(GENERATED["v1.0"].types).map(([t, f]) => [t, Object.keys(f)]));

describe("Graph field check", () => {
  test("every YAML read and write in the repo uses known routes and real Graph fields", () => {
    const { reads, writes, errors } = checkGraphFieldsInDirs(process.cwd());
    expect(errors).toEqual([]);
    expect(reads).toBeGreaterThan(50);
    expect(writes).toBeGreaterThan(40);
  });

  test("every route type has a generated field list (run bun run graph:fields)", () => {
    for (const r of [...GRAPH_ROUTES, ...GRAPH_WRITE_ROUTES]) for (const t of r.types ?? []) expect(FIELDS[t]?.length ?? 0).toBeGreaterThan(0);
  });

  test("fields carry the kind of value they take", () => {
    const user = GENERATED["v1.0"].types.User;
    expect(user.accountEnabled).toBe("boolean");
    expect(user.businessPhones).toBe("array");
    expect(GENERATED["v1.0"].types.ConditionalAccessPolicy.state).toBe("enum:ConditionalAccessPolicyState");
    expect(GENERATED["v1.0"].enums.ConditionalAccessPolicyState).toContain("enabledForReportingButNotEnforced");
  });

  test("inherited fields are included", () => {
    expect(FIELDS.User).toContain("userPrincipalName");
    expect(FIELDS.User).toContain("deletedDateTime"); // from DirectoryObject
    expect(FIELDS.User).toContain("id"); // from Entity
  });

  test("a misspelled field fails", () => {
    expect(checkGraphRead({ file: "r.yaml", path: "/users", api: "v1.0", select: ["id", "userPrincpalName"] })).toEqual([
      'r.yaml: "userPrincpalName" is not a field of User (v1.0)',
    ]);
  });

  test("an unknown path fails", () => {
    expect(checkGraphRead({ file: "r.yaml", path: "/users/{id}/drive", api: "v1.0", select: [] })[0]).toContain("is not in src/plugins/graph-schema/routes.ts");
  });

  test("select on a CSV report fails", () => {
    expect(checkGraphRead({ file: "r.yaml", path: "/reports/getOneDriveUsageAccountDetail(period='D7')", api: "v1.0", select: ["x"] })).toHaveLength(1);
  });

  test("polymorphic reads accept fields of any listed type", () => {
    expect(checkGraphRead({ file: "a.yaml", path: "/groups/{id}/members", api: "v1.0", select: ["id", "userPrincipalName", "deviceId"] })).toEqual([]);
  });

  test("reads are collected from graph blocks, read steps, readOne and $select in paths, not from writes", () => {
    const doc = {
      graph: { api: "beta", path: "/auditLogs/signIns", select: ["id"] },
      plan: {
        readOne: "/users/{{input.owner}}?$select=id,accountEnabled",
        steps: [{ read: { path: "/groups/{{id}}/members?$select=id&$top=999", as: "m", list: true } }],
        actions: [{ rollback: { method: "PATCH", path: "/users/{{targetId}}" } }],
      },
      apply: { writes: [{ method: "PATCH", path: "/users/{{targetId}}" }] },
    };
    const reads = collectGraphReads(doc, "x.yaml").map((r) => `${r.api} ${r.path} ${r.select.join(",")}`);
    expect(reads.sort()).toEqual(["beta /auditLogs/signIns id", "v1.0 /groups/{id}/members id", "v1.0 /users/{id} id,accountEnabled"]);
  });

  test("a beta read is checked against the beta type", () => {
    const read = { file: "r.yaml", path: "/auditLogs/signIns", select: ["id", "signInEventTypes"] };
    expect(checkGraphRead({ ...read, api: "beta" })).toEqual([]);
    expect(checkGraphRead({ ...read, api: "v1.0" })).toEqual(['r.yaml: "signInEventTypes" is not a field of SignIn (v1.0)']);
  });

  test("splitPath normalises placeholders and reads $select", () => {
    expect(splitPath("/users/{{ meta.userId }}/mailFolders/inbox/messageRules?$select=id,actions")).toEqual({
      path: "/users/{id}/mailFolders/inbox/messageRules",
      select: ["id", "actions"],
    });
  });
});

describe("Graph write check", () => {
  const write = (over: Partial<Parameters<typeof checkGraphWrite>[0]>) =>
    checkGraphWrite({ file: "a.yaml", method: "PATCH", path: "/users/{id}", api: "v1.0", body: {}, rollback: false, ...over });

  test("a body field the type doesn't have fails", () => {
    expect(write({ body: { accountEnabled: false, acountEnabled: false } })).toEqual([
      'a.yaml: "acountEnabled" is not a field of User (PATCH /users/{id})',
    ]);
  });

  test("a literal value of the wrong kind fails", () => {
    expect(write({ body: { accountEnabled: "false" } })).toEqual(['a.yaml: "accountEnabled" must be true or false, not "false" (PATCH /users/{id})']);
    expect(write({ path: "/identity/conditionalAccess/policies/{id}", body: { state: "on" } })).toEqual([
      'a.yaml: "state" must be one of enabled, disabled, enabledForReportingButNotEnforced, not "on" (PATCH /identity/conditionalAccess/policies/{id})',
    ]);
    expect(write({ method: "POST", path: "/users/{id}/assignLicense", body: { addLicenses: [], removeLicenses: "sku" } })[0]).toContain('"removeLicenses" must be a list');
  });

  test("a bad rollback field fails and says it is in the rollback", () => {
    expect(write({ path: "/servicePrincipals/{id}", body: { enabled: true }, rollback: true })).toEqual([
      'a.yaml: "enabled" is not a field of ServicePrincipal (PATCH /servicePrincipals/{id}, rollback)',
    ]);
  });

  test("values built at run time are not checked", () => {
    expect(write({ body: { accountEnabled: { $: { field: "user.accountEnabled", default: true } }, displayName: "{{name}}" } })).toEqual([]);
    expect(write({ body: { $: { field: "meta.patchBody" } } })).toEqual([]);
  });

  test("an unknown write route, a body on a call that takes none, and a wrong action parameter fail", () => {
    expect(write({ method: "PUT", path: "/users/{id}" })[0]).toContain("is not in src/plugins/graph-schema/routes.ts");
    expect(write({ method: "POST", path: "/users/{id}/revokeSignInSessions", body: { force: true } })).toEqual([
      "a.yaml: this call takes no body (POST /users/{id}/revokeSignInSessions)",
    ]);
    expect(write({ method: "POST", path: "/users/{id}/revokeSignInSessions", body: {} })).toEqual([]);
    expect(write({ method: "POST", path: "/identityProtection/riskyUsers/confirmCompromised", body: { userId: ["1"] } })).toEqual([
      'a.yaml: "userId" is not a parameter of this action (POST /identityProtection/riskyUsers/confirmCompromised)',
    ]);
  });

  test("only real value-tree expressions skip the check: a mistyped $if is checked like a literal", () => {
    expect(write({ path: "/users/{id}", body: { accountEnabled: { $if: [], then: true, else: false } } })).toEqual([]);
    expect(write({ path: "/users/{id}", body: { accountEnabled: { $iff: [], then: true } } })[0]).toContain('"accountEnabled" must be true or false');
  });

  test("@odata.type picks one of the route's types", () => {
    const path = "/identity/conditionalAccess/namedLocations/{id}";
    expect(write({ path, body: { "@odata.type": "#microsoft.graph.ipNamedLocation", isTrusted: true } })).toEqual([]);
    expect(write({ path, body: { "@odata.type": "#microsoft.graph.ipNamedLocation", countriesAndRegions: ["US"] } })).toEqual([
      `a.yaml: "countriesAndRegions" is not a field of IpNamedLocation (PATCH ${path})`,
    ]);
  });

  test("writes are collected from apply.writes and rollbacks, with their api", () => {
    const doc = {
      plan: {
        read: { path: "/users", select: ["id"] },
        actions: [{ rollback: { method: "PATCH", path: "/users/{{targetId}}", body: { accountEnabled: true } } }],
      },
      apply: { writes: [{ method: "post", path: "/users/{{targetId}}/revokeSignInSessions", body: {} }, { api: "beta", method: "DELETE", path: "/users/{{targetId}}" }] },
    };
    expect(collectGraphWrites(doc, "x.yaml").map((w) => `${w.api} ${w.method} ${w.path} ${w.rollback}`)).toEqual([
      "v1.0 PATCH /users/{id} true",
      "v1.0 POST /users/{id}/revokeSignInSessions false",
      "beta DELETE /users/{id} false",
    ]);
  });
});

describe("automation target types", () => {
  test("every target type names a Graph type Argus knows", () => {
    const allTypes = new Set(Object.keys(FIELDS));
    for (const graphType of Object.values(AUTOMATION_TARGET_TYPES)) {
      if (graphType === "PasswordCredential") continue; // a part of Application, never read on its own
      expect(allTypes.has(graphType)).toBe(true);
    }
  });
});

describe("planned action target types", () => {
  test("a target type outside the list fails the contract", async () => {
    const { checkPlannedActions } = await import("@/services/automations/contract");
    const base = { targetId: "1", targetLabel: "a", actionType: "note", reason: "r", beforeState: {}, reportOnly: true };
    expect(checkPlannedActions([{ ...base, targetType: "user" }])).toEqual([]);
    expect(checkPlannedActions([{ ...base, targetType: "disabledUser" }])[0]).toContain('targetType "disabledUser" is not one of');
  });
});
