import { describe, expect, test } from "bun:test";
import { applySenderScope, validSenders, type ScopeCall } from "../src/services/graph/sender-scope";

const ROLES = [
  { id: "role-read", displayName: "Application Mail.Read" },
  { id: "role-send", displayName: "Application Mail.Send" },
  { id: "role-rw", displayName: "Application Mail.ReadWrite" },
];
const USERS: Record<string, string> = { "argus@contoso.com": "u-argus", "reports@contoso.com": "u-reports" };

type Asg = { id: string; principalId: string; roleDefinitionId: string; directoryScopeId: string | null; appScopeId: string | null };

/**
 * In-memory Exchange RBAC. `widen` simulates what a real tenant did on 2026-12-06:
 * accept the request but store the assignment tenant-wide.
 */
function fakeExchange(opts: { widen?: boolean; seed?: Asg[] } = {}) {
  const assignments: Asg[] = [...(opts.seed ?? [])];
  const calls: string[] = [];
  let n = assignments.length;
  const call: ScopeCall = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    const b = body as Asg;
    if (path.startsWith("/roleManagement/exchange/roleDefinitions")) return { status: 200, json: { value: ROLES } };
    const user = /^\/users\/([^?]+)/.exec(path);
    if (user) {
      const id = USERS[decodeURIComponent(user[1])];
      return id ? { status: 200, json: { id } } : { status: 404, json: { error: { message: "not found" } } };
    }
    if (path === "/roleManagement/exchange/roleAssignments" && method === "GET") {
      // Two pages, like a real tenant with built-in assignments.
      return { status: 200, json: { value: [{ id: "builtin", principalId: "/ServicePrincipals/other", roleDefinitionId: "x" }], "@odata.nextLink": "https://graph.microsoft.com/beta/roleManagement/exchange/roleAssignments?page=2" } };
    }
    if (path.endsWith("?page=2")) return { status: 200, json: { value: assignments } };
    if (path === "/roleManagement/exchange/roleAssignments" && method === "POST") {
      const a: Asg = { id: `asg-${++n}`, principalId: b.principalId, roleDefinitionId: b.roleDefinitionId, directoryScopeId: opts.widen ? "/" : b.directoryScopeId, appScopeId: null };
      assignments.push(a);
      return { status: 201, json: { ...a, directoryScopeId: b.directoryScopeId } }; // the POST echo looks right either way
    }
    const one = /^\/roleManagement\/exchange\/roleAssignments\/(.+)$/.exec(path);
    if (one && method === "GET") {
      const a = assignments.find((x) => x.id === one[1]);
      return a ? { status: 200, json: { ...a } } : { status: 404, json: {} };
    }
    if (one && method === "DELETE") {
      const i = assignments.findIndex((x) => x.id === one[1]);
      if (i >= 0) assignments.splice(i, 1);
      return { status: 204, json: {} };
    }
    return { status: 404, json: {} };
  };
  return { call, assignments, calls };
}

describe("validSenders", () => {
  test("dedupes case-insensitively and refuses anything that is not a plain email address", () => {
    expect(validSenders(["argus@contoso.com", "ARGUS@contoso.com"])).toEqual(["argus@contoso.com"]);
    expect(() => validSenders(["x' -or PrimarySmtpAddress -like '*"])).toThrow();
    expect(() => validSenders([])).toThrow();
  });
});

describe("applySenderScope", () => {
  test("one Mail.Read and one Mail.Send assignment per sender, scoped to that sender's user object only", async () => {
    const ex = fakeExchange();
    const r = await applySenderScope(ex.call, { spId: "sp-1", senders: ["argus@contoso.com"] });
    expect(ex.assignments.map((a) => [a.principalId, a.roleDefinitionId, a.directoryScopeId, a.appScopeId])).toEqual([
      ["/ServicePrincipals/sp-1", "role-read", "/Users/u-argus", null],
      ["/ServicePrincipals/sp-1", "role-send", "/Users/u-argus", null],
    ]);
    expect(r).toMatchObject({ senders: ["argus@contoso.com"], scopes: ["/Users/u-argus"], removed: 0 });
  });

  test("if Exchange stores it broader than asked (tenant-wide), it is deleted again and the call fails", async () => {
    const ex = fakeExchange({ widen: true });
    await expect(applySenderScope(ex.call, { spId: "sp-1", senders: ["argus@contoso.com"] })).rejects.toThrow(/broader assignment/);
    expect(ex.assignments).toEqual([]);
  });

  test("re-running after a sender change keeps what still fits, adds the new sender, removes the old and any tenant-wide one", async () => {
    const seed: Asg[] = [
      { id: "old-read", principalId: "/ServicePrincipals/sp-1", roleDefinitionId: "role-read", directoryScopeId: "/Users/u-argus", appScopeId: null },
      { id: "wide", principalId: "/ServicePrincipals/sp-1", roleDefinitionId: "role-send", directoryScopeId: "/", appScopeId: null },
    ];
    const ex = fakeExchange({ seed });
    const r = await applySenderScope(ex.call, { spId: "sp-1", senders: ["reports@contoso.com"] });
    expect(r.removed).toBe(2);
    expect(ex.assignments.map((a) => [a.roleDefinitionId, a.directoryScopeId])).toEqual([
      ["role-read", "/Users/u-reports"],
      ["role-send", "/Users/u-reports"],
    ]);
    const again = await applySenderScope(ex.call, { spId: "sp-1", senders: ["reports@contoso.com"] });
    expect(again.removed).toBe(0);
    expect(ex.assignments).toHaveLength(2);
  });

  test("a tenant without the Exchange application roles fails clearly", async () => {
    const call: ScopeCall = async (_m, path) =>
      path.startsWith("/roleManagement/exchange/roleDefinitions") ? { status: 200, json: { value: [] } } : { status: 500, json: {} };
    await expect(applySenderScope(call, { spId: "sp", senders: ["argus@contoso.com"] })).rejects.toThrow(/Application Mail/);
  });
});
