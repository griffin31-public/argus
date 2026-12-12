import { describe, expect, test } from "bun:test";
import { checkGraphFieldsInDirs, checkGraphRead, collectGraphReads, splitPath } from "@/plugins/graph-schema/check";
import { GRAPH_ROUTES } from "@/plugins/graph-schema/routes";
import GRAPH_FIELDS from "@/plugins/graph-schema/graph-fields.generated.json";
import { AUTOMATION_TARGET_TYPES } from "@/services/automations/target-types";

const FIELDS = GRAPH_FIELDS as Record<string, string[]>;

describe("Graph field check", () => {
  test("every YAML read in the repo uses known routes and real Graph fields", () => {
    const { reads, errors } = checkGraphFieldsInDirs(process.cwd());
    expect(errors).toEqual([]);
    expect(reads).toBeGreaterThan(50);
  });

  test("every route type has a generated field list (run bun run graph:fields)", () => {
    for (const r of GRAPH_ROUTES) for (const t of r.types) expect(FIELDS[t]?.length ?? 0).toBeGreaterThan(0);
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

  test("splitPath normalises placeholders and reads $select", () => {
    expect(splitPath("/users/{{ meta.userId }}/mailFolders/inbox/messageRules?$select=id,actions")).toEqual({
      path: "/users/{id}/mailFolders/inbox/messageRules",
      select: ["id", "actions"],
    });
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
