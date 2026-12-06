import { describe, expect, test } from "bun:test";
import { applySenderScope, senderFilter, type ScopeCall } from "../src/services/graph/sender-scope";

const ROLES = [
  { id: "role-read", displayName: "Application Mail.Read" },
  { id: "role-send", displayName: "Application Mail.Send" },
  { id: "role-rw", displayName: "Application Mail.ReadWrite" },
];

/** In-memory Exchange RBAC: records every call, so tests can assert idempotency. */
function fakeExchange() {
  const scopes: Array<{ id: string; displayName: string; customAttributes: Record<string, unknown> }> = [];
  const assignments: Array<{ id: string; principalId: string; roleDefinitionId: string; appScopeId: string }> = [];
  const calls: string[] = [];
  const call: ScopeCall = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    const b = body as Record<string, never>;
    if (path.startsWith("/roleManagement/exchange/roleDefinitions")) return { status: 200, json: { value: ROLES } };
    if (path === "/roleManagement/exchange/customAppScopes" && method === "GET") return { status: 200, json: { value: scopes } };
    if (path === "/roleManagement/exchange/customAppScopes" && method === "POST") {
      const s = { id: `scope-${scopes.length + 1}`, displayName: b.displayName, customAttributes: b.customAttributes };
      scopes.push(s);
      return { status: 201, json: s };
    }
    if (path.startsWith("/roleManagement/exchange/customAppScopes/") && method === "PATCH") {
      const s = scopes.find((x) => path.endsWith(x.id))!;
      s.customAttributes = b.customAttributes;
      return { status: 204, json: {} };
    }
    if (path.startsWith("/roleManagement/exchange/roleAssignments") && method === "GET") return { status: 200, json: { value: assignments } };
    if (path === "/roleManagement/exchange/roleAssignments" && method === "POST") {
      const a = { id: `asg-${assignments.length + 1}`, principalId: b.principalId, roleDefinitionId: b.roleDefinitionId, appScopeId: b.appScopeId };
      assignments.push(a);
      return { status: 201, json: a };
    }
    return { status: 404, json: {} };
  };
  return { call, scopes, assignments, calls };
}

describe("senderFilter", () => {
  test("one clause per sender, OR-ed, quotes doubled; anything that isn't an email address is refused", () => {
    expect(senderFilter(["argus@contoso.com", "o'neil@contoso.com"])).toBe(
      "PrimarySmtpAddress -eq 'argus@contoso.com' -or PrimarySmtpAddress -eq 'o''neil@contoso.com'",
    );
    expect(() => senderFilter(["x' -or PrimarySmtpAddress -like '*"])).toThrow();
    expect(() => senderFilter([])).toThrow();
  });
});

describe("applySenderScope", () => {
  test("creates one scope for the app's senders and assigns Mail.Read and Mail.Send on it (nothing broader)", async () => {
    const ex = fakeExchange();
    const r = await applySenderScope(ex.call, { spId: "sp-1", appId: "app-1", senders: ["argus@contoso.com"] });
    expect(ex.scopes).toHaveLength(1);
    expect(ex.scopes[0].customAttributes).toEqual({ Exclusive: false, RecipientFilter: "PrimarySmtpAddress -eq 'argus@contoso.com'" });
    expect(ex.assignments.map((a) => [a.principalId, a.roleDefinitionId, a.appScopeId])).toEqual([
      ["/ServicePrincipals/sp-1", "role-read", "scope-1"],
      ["/ServicePrincipals/sp-1", "role-send", "scope-1"],
    ]);
    expect(r).toMatchObject({ scopeId: "scope-1", senders: ["argus@contoso.com"], created: true });
  });

  test("running it again with a new sender updates the same scope and adds no duplicate assignments", async () => {
    const ex = fakeExchange();
    await applySenderScope(ex.call, { spId: "sp-1", appId: "app-1", senders: ["argus@contoso.com"] });
    const r = await applySenderScope(ex.call, { spId: "sp-1", appId: "app-1", senders: ["argus@contoso.com", "reports@contoso.com"] });
    expect(ex.scopes).toHaveLength(1);
    expect(ex.scopes[0].customAttributes.RecipientFilter).toBe(
      "PrimarySmtpAddress -eq 'argus@contoso.com' -or PrimarySmtpAddress -eq 'reports@contoso.com'",
    );
    expect(ex.assignments).toHaveLength(2);
    expect(r.created).toBe(false);
  });

  test("a tenant without the Exchange application roles fails clearly", async () => {
    const call: ScopeCall = async (_m, path) =>
      path.startsWith("/roleManagement/exchange/roleDefinitions") ? { status: 200, json: { value: [] } } : { status: 500, json: {} };
    await expect(applySenderScope(call, { spId: "sp", appId: "a", senders: ["argus@contoso.com"] })).rejects.toThrow(/Application Mail/);
  });
});
