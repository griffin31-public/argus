import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-app-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d4".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { seed } = await import("../src/db/seed");
const { integrationsDao } = await import("../src/db/dao/integrations");
const { closeDb } = await import("../src/db/client");
const {
  driftApp,
  driftScopesFor,
  requiredDriftScopes,
  requiredUtcmScopes,
  utcmScopesFor,
  UTCM_APP_ID,
  UTCM_DIRECTORY_ROLES,
  givenUtcmRoles,
  utcmRoleAssigned,
} = await import("../src/services/graph/drift-client");
const { isReadOnlyScope } = await import("../src/services/graph/agents-client");
const { dedicatedApp, DEDICATED_APPS } = await import("../src/services/graph/dedicated-apps");
const { appVaultKeys, DRIFT_APP } = await import("../src/services/graph/entra-apps");
const { GRAPH_APP_ID } = await import("../src/services/graph/permissions-grant");
const {
  authCodeDeployScopesFor,
  completeAutomationDeployLogin,
  startAutomationDeploySession,
} = await import("../src/services/graph/automation-provisioner");
const { generateSelfSignedCert } = await import("../src/services/graph/cert");
const { vaultService } = await import("../src/services/vault/vault");
const { vaultInputSchema } = await import("../src/lib/validation");
const { graphPermissionDescription } = await import("../src/lib/graph-permission-info");
const { dedicatedConsentPath, M365_INTEGRATIONS } = await import("../src/lib/integration-settings");
const tcm = await import("../src/services/graph/tcm");

beforeAll(() => runMigrations());
afterAll(() => {
  driftApp.setGraphClientForTests(null);
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("drift app profile, vault hygiene and seed", () => {
  test("is its own dedicated app with drift_ vault keys and seeded integration row", () => {
    seed();
    expect(integrationsDao.findByProvider("microsoft365-drift")?.status).toBe("disconnected");
    // This file covers drift on its own app; tests/drift-app-choice.test.ts covers the Reporting app.
    integrationsDao.upsert("microsoft365-drift", { config: { app: "dedicated" } });
    expect(dedicatedApp("microsoft365-drift")).toBe(driftApp);
    expect(DEDICATED_APPS).toContain(driftApp);
    expect(appVaultKeys(DRIFT_APP).clientId).toBe("drift_clientId");
    expect(M365_INTEGRATIONS.find((i) => i.provider === "microsoft365-drift")?.href).toBe("/settings/integrations/drift");
    expect(dedicatedConsentPath("microsoft365-drift")).toBe("/settings/integrations/drift");
    expect(dedicatedConsentPath("toString")).toBeNull();
    expect(graphPermissionDescription("ConfigurationMonitoring.ReadWrite.All")).toContain("configuration monitoring");
  });

  test("masks drift_clientSecret and drift_clientPrivateKey and validates drift GUIDs", () => {
    vaultService.set("drift_clientSecret", "super-secret-value-12345");
    vaultService.set("drift_clientPrivateKey", "-----BEGIN PRIVATE KEY-----\nabcdef\n-----END PRIVATE KEY-----");
    const listed = vaultService.list();
    expect(listed.find((e) => e.key === "drift_clientSecret")?.masked).toBe("••••••••");
    expect(listed.find((e) => e.key === "drift_clientPrivateKey")?.masked).toBe("••••••••");
    vaultService.remove("drift_clientSecret");
    vaultService.remove("drift_clientPrivateKey");

    expect(vaultInputSchema.safeParse({ drift_clientId: "not-a-guid" }).success).toBe(false);
    expect(vaultInputSchema.safeParse({ drift_tenantId: "not-a-guid" }).success).toBe(false);
    expect(vaultInputSchema.safeParse({ drift_clientId: "11111111-1111-1111-1111-111111111111" }).success).toBe(true);
  });
});

describe("drift permissions & UTCM companion permissions", () => {
  test("come from the watches plus self-inspection, with one write scope only", () => {
    expect(driftScopesFor([{ watch: [{ tcm: "microsoft.entra.securitydefaults", newItems: false }] }])).toEqual([
      "Application.Read.All",
      "AuditLog.Read.All",
      "ConfigurationMonitoring.ReadWrite.All",
      "Organization.Read.All",
    ]);
    expect(driftScopesFor([{ watch: [{ check: "privileged-role-holders", roles: ["Global Administrator"], include: ["active"] }] }])).toEqual([
      "Application.Read.All",
      "AuditLog.Read.All",
      "Directory.Read.All",
      "Organization.Read.All",
      "RoleManagement.Read.Directory",
    ]);
  });

  test("the shipped packs need exactly these on the drift app", async () => {
    const scopes = await requiredDriftScopes();
    expect(scopes).toEqual([
      "Application.Read.All",
      "AuditLog.Read.All",
      "ConfigurationMonitoring.ReadWrite.All",
      "Directory.Read.All",
      "GroupMember.Read.All",
      "Organization.Read.All",
      "Policy.Read.All",
      "RoleManagement.Read.Directory",
      "User.Read.All",
    ]);
    expect(scopes.filter((s) => /\.(ReadWrite|Manage|Send)(\.|$)/u.test(s))).toEqual(["ConfigurationMonitoring.ReadWrite.All"]);
  });

  test("Microsoft's UTCM service principal only ever gets read-only scopes", async () => {
    expect(utcmScopesFor([{ watch: [{ check: "break-glass-excluded-from-ca" }] }])).toEqual([]);
    const utcmScopes = await requiredUtcmScopes();
    expect(utcmScopes).toEqual([
      "Agreement.Read.All",
      "Application.Read.All",
      "DeviceManagementApps.Read.All",
      "DeviceManagementConfiguration.Read.All",
      "DeviceManagementManagedDevices.Read.All",
      "Group.Read.All",
      "Organization.Read.All",
      "Policy.Read.All",
      "RoleManagement.Read.Directory",
      "User.Read.All",
    ]);
    for (const s of utcmScopes) expect(isReadOnlyScope(s)).toBe(true);
  });
});

describe("one-click deploy & connection test provision and verify Microsoft's UTCM SP", () => {
  test("UTCM only gets read-only Entra roles", () => {
    expect([...UTCM_DIRECTORY_ROLES]).toEqual(["Global Reader", "Security Reader"]);
  });

  test("the drift deploy sign-in can assign Entra roles; other dedicated apps can't", () => {
    expect(authCodeDeployScopesFor(driftApp).split(" ")).toContain("RoleManagement.ReadWrite.Directory");
    expect(authCodeDeployScopesFor(driftApp).split(" ")).not.toContain("offline_access");
    for (const app of DEDICATED_APPS.filter((a) => !a.companionSp)) {
      expect(authCodeDeployScopesFor(app).split(" ")).not.toContain("RoleManagement.ReadWrite.Directory");
    }
  });

  test("deploys the drift app AND provisions + grants Microsoft's UTCM SP (03b07b79-...)", async () => {
    // Reporting app identity is needed to start an auth-code deploy session.
    const reportingCert = generateSelfSignedCert({ commonName: "Argus Reporting" });
    vaultService.set("tenantId", "11111111-1111-1111-1111-111111111111");
    vaultService.set("clientId", "22222222-2222-2222-2222-222222222222");
    vaultService.set("clientPrivateKey", reportingCert.privateKeyPem);
    vaultService.set("certThumbprintX5t", reportingCert.x5t);

    const driftScopes = await requiredDriftScopes();
    const utcmScopes = await requiredUtcmScopes();
    const allNames = [...new Set([...driftScopes, ...utcmScopes])];
    const appRoles = allNames.map((value, idx) => ({
      id: `00000000-0000-0000-0000-${String(idx + 1).padStart(12, "0")}`,
      value,
    }));

    const createdSps: string[] = [];
    const dirAssignments: string[] = [];
    const EXO_APP_ID = "00000002-0000-0ff1-ce00-000000000000";
    const roleGrantsBySp = new Map<string, string[]>();
    const newDriftAppId = "33333333-3333-3333-3333-333333333333";

    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

      if (url.includes("/organization")) {
        return json(200, { value: [{ id: "11111111-1111-1111-1111-111111111111", displayName: "Contoso", verifiedDomains: [{ name: "contoso.com", isDefault: true }] }] });
      }
      if (url.includes(`appId eq '${GRAPH_APP_ID}'`)) {
        return json(200, { value: [{ id: "sp-graph", appId: GRAPH_APP_ID, appRoles }] });
      }
      if (method === "GET" && url.includes("/applications?") && url.includes(`appId eq '${newDriftAppId}'`)) {
        return json(200, { value: [{ id: "obj-drift-app", appId: newDriftAppId, displayName: "Argus M365 Drift Monitoring", keyCredentials: [], requiredResourceAccess: [] }] });
      }
      if (method === "PATCH" && url.endsWith("/applications/obj-drift-app")) {
        return new Response(null, { status: 204 });
      }
      if (method === "POST" && url.endsWith("/applications")) {
        return json(201, { id: "obj-drift-app", appId: newDriftAppId, displayName: "Argus M365 Drift Monitoring" });
      }
      if (method === "GET" && url.includes(`appId eq '${newDriftAppId}'`)) {
        return json(200, { value: createdSps.includes(newDriftAppId) ? [{ id: "sp-drift" }] : [] });
      }
      if (method === "GET" && url.includes(`appId eq '${UTCM_APP_ID}'`)) {
        return json(200, { value: createdSps.includes(UTCM_APP_ID) ? [{ id: "sp-utcm" }] : [] });
      }
      if (method === "GET" && url.includes(`appId eq '${EXO_APP_ID}'`)) {
        return json(200, { value: [{ id: "sp-exo", appRoles: [{ id: "exo-manage-as-app", value: "Exchange.ManageAsApp" }] }] });
      }
      if (method === "GET" && url.includes("/roleManagement/directory/roleDefinitions")) {
        const name = decodeURIComponent(url).match(/displayName eq '([^']+)'/)?.[1] ?? "";
        return json(200, { value: [{ id: `def-${name}` }] });
      }
      if (method === "GET" && url.includes("/roleManagement/directory/roleAssignments")) {
        const def = decodeURIComponent(url).match(/roleDefinitionId eq '([^']+)'/)?.[1] ?? "";
        return json(200, { value: dirAssignments.includes(def) ? [{ id: "existing" }] : [] });
      }
      if (method === "POST" && url.endsWith("/roleManagement/directory/roleAssignments")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { principalId: string; roleDefinitionId: string; directoryScopeId: string };
        expect(body.principalId).toBe("sp-utcm");
        expect(body.directoryScopeId).toBe("/");
        dirAssignments.push(body.roleDefinitionId);
        return json(201, { id: `ra-${body.roleDefinitionId}` });
      }
      if (method === "POST" && url.endsWith("/servicePrincipals")) {
        const { appId } = JSON.parse(String(init?.body ?? "{}")) as { appId: string };
        createdSps.push(appId);
        return json(201, { id: appId === UTCM_APP_ID ? "sp-utcm" : "sp-drift" });
      }
      if (method === "POST" && url.includes("/appRoleAssignments")) {
        const spId = url.split("/servicePrincipals/")[1]?.split("/")[0] ?? "";
        const { appRoleId } = JSON.parse(String(init?.body ?? "{}")) as { appRoleId: string };
        const roleName =
          appRoleId === "exo-manage-as-app" ? "Exchange.ManageAsApp" : (appRoles.find((r) => r.id === appRoleId)?.value ?? appRoleId);
        roleGrantsBySp.set(spId, [...(roleGrantsBySp.get(spId) ?? []), roleName]);
        return json(201, { id: `grant-${spId}-${appRoleId}` });
      }
      return json(404, { error: { message: `Unhandled ${method} ${url}` } });
    }) as unknown as typeof fetch;

    const prevFlow = process.env.ARGUS_M365_SETUP_FLOW;
    process.env.ARGUS_M365_SETUP_FLOW = "auth-code";
    try {
      const session = await startAutomationDeploySession(
        { app: driftApp, mode: "create", origin: "http://localhost:8100" },
        { fetch: fakeFetch },
      );
      expect(session.steps.map((s) => s.id)).toContain("companion");

      const done = await completeAutomationDeployLogin(session.id, "delegated-admin-token", {
        fetch: fakeFetch,
        sleep: async () => {},
        waitForPipeline: true,
        testConnection: async () => ({
          ok: true,
          authMode: "certificate",
          steps: {
            auth: { ok: true, latencyMs: 5 },
            permissions: { ok: true, readable: true, granted: driftScopes, missing: [] },
            mailbox: { ok: true },
          },
        }),
      });

      expect(done.phase).toBe("succeeded");
      expect(createdSps).toEqual([newDriftAppId, UTCM_APP_ID]);
      expect((roleGrantsBySp.get("sp-drift") ?? []).sort()).toEqual(driftScopes);
      expect((roleGrantsBySp.get("sp-utcm") ?? []).sort()).toEqual([...utcmScopes, "Exchange.ManageAsApp"].sort());
      expect(dirAssignments.sort()).toEqual(["def-Global Reader", "def-Security Reader"]);
      expect(done.result?.companionSp).toEqual({
        appId: UTCM_APP_ID,
        spId: "sp-utcm",
        grantedCount: utcmScopes.length,
        missingScopes: [],
        rolesAssigned: ["Exchange.ManageAsApp", "Global Reader", "Security Reader"],
      });
      expect(utcmRoleAssigned("Compliance Administrator")).toBe(false);

      // The extra role comes on its own, from the pack: same app, same certificate.
      const thumbprint = vaultService.get("drift_certThumbprint");
      const give = async (deps: { fetch: typeof fetch }) => {
        const role = await startAutomationDeploySession(
          { app: driftApp, mode: "role", extraCompanionRoles: ["Compliance Administrator"], origin: "http://localhost:8100" },
          deps,
        );
        expect(role.steps.map((s) => s.id)).toEqual(["login", "tenant", "companion"]);
        return completeAutomationDeployLogin(role.id, "delegated-admin-token", { ...deps, sleep: async () => {}, waitForPipeline: true });
      };

      // Signed in to another tenant: nothing is written there.
      const assignedBefore = dirAssignments.length;
      const elsewhere = (async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).includes("/organization")
          ? Response.json({ value: [{ id: "99999999-9999-9999-9999-999999999999", displayName: "Fabrikam" }] })
          : fakeFetch(input, init)) as typeof fetch;
      const refused = await give({ fetch: elsewhere });
      expect(refused.phase).toBe("failed");
      expect(refused.error).toContain("No role was given");
      expect(dirAssignments).toHaveLength(assignedBefore);
      expect(utcmRoleAssigned("Compliance Administrator")).toBe(false);

      const given = await give({ fetch: fakeFetch });
      expect(given.phase).toBe("succeeded");
      expect(given.steps.every((s) => s.status === "done")).toBe(true);
      expect(createdSps).toEqual([newDriftAppId, UTCM_APP_ID]);
      expect(dirAssignments).toContain("def-Compliance Administrator");
      expect(vaultService.get("drift_certThumbprint")).toBe(thumbprint);
      expect(utcmRoleAssigned("Compliance Administrator")).toBe(true);
      expect(givenUtcmRoles()).toEqual([{ name: "Compliance Administrator", grantedAt: expect.any(String) }]);

      await expect(startAutomationDeploySession({ app: driftApp, mode: "role" }, { fetch: fakeFetch })).rejects.toThrow("Choose the role");
    } finally {
      if (prevFlow === undefined) delete process.env.ARGUS_M365_SETUP_FLOW;
      else process.env.ARGUS_M365_SETUP_FLOW = prevFlow;
    }
  });

  test("testConnection flags when Microsoft's UTCM SP is missing and succeeds once granted", async () => {
    const driftScopes = await requiredDriftScopes();
    const utcmScopes = await requiredUtcmScopes();
    const allNames = [...new Set([...driftScopes, ...utcmScopes])];
    const appRoles = allNames.map((value, idx) => ({ id: `role-${idx}`, value }));

    let utcmPresent = false;
    const probeClient = {
      api(path: string) {
        return {
          filter(f: string) {
            return {
              select() {
                return {
                  async get() {
                    if (path === "/servicePrincipals" && f.includes(UTCM_APP_ID)) {
                      return { value: utcmPresent ? [{ id: "sp-utcm", displayName: "UTCM" }] : [] };
                    }
                    return { value: [{ id: "sp-drift", displayName: "Argus Drift" }] };
                  },
                };
              },
            };
          },
          select() {
            return {
              async get() {
                if (path === "/organization") return { value: [{ id: "t1", displayName: "Contoso" }] };
                if (path === "/servicePrincipals/sp-drift/appRoleAssignments") {
                  return { value: driftScopes.map((s) => ({ appRoleId: appRoles.find((r) => r.value === s)!.id, resourceId: "sp-graph" })) };
                }
                if (path === "/servicePrincipals/sp-utcm/appRoleAssignments") {
                  return { value: utcmScopes.map((s) => ({ appRoleId: appRoles.find((r) => r.value === s)!.id, resourceId: "sp-graph" })) };
                }
                if (path === "/servicePrincipals/sp-graph") return { appRoles };
                return { value: [] };
              },
            };
          },
          post: async () => ({}),
          patch: async () => ({}),
        };
      },
    };

    const missingUtcm = await driftApp.testConnection({
      acquireToken: async () => "tok",
      clientId: "33333333-3333-3333-3333-333333333333",
      client: probeClient,
    });
    expect(missingUtcm.ok).toBe(false);
    expect(missingUtcm.steps.permissions.error).toContain(UTCM_APP_ID);
    expect(integrationsDao.findByProvider("microsoft365-drift")?.status).toBe("error");

    utcmPresent = true;
    const healthy = await driftApp.testConnection({
      acquireToken: async () => "tok",
      clientId: "33333333-3333-3333-3333-333333333333",
      client: probeClient,
    });
    expect(healthy.ok).toBe(true);
    expect(integrationsDao.findByProvider("microsoft365-drift")?.status).toBe("connected");
  });
});

describe("TCM calls use the drift app", () => {
  test("reads and writes go through the drift app's Graph client", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const api = (path: string) => {
      const req = {
        version: () => req,
        middlewareOptions: () => req,
        get: async () => {
          calls.push({ method: "GET", path });
          return path.includes("configurationMonitors")
            ? { value: [{ id: "m1", displayName: "Argus identity core", mode: "monitorOnly", status: "active" }] }
            : { id: "j1", status: "running" };
        },
        post: async () => {
          calls.push({ method: "POST", path });
          return { id: "j2", status: "notStarted" };
        },
      };
      return req;
    };
    driftApp.setGraphClientForTests({ api });

    expect((await tcm.listMonitors())[0].id).toBe("m1");
    expect((await tcm.getSnapshotJob("j1")).status).toBe("running");
    expect((await tcm.createSnapshot({ displayName: "Argus identity core", resources: ["microsoft.entra.securitydefaults"] })).id).toBe("j2");
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "POST"]);
    expect(calls[2].path).toBe("/admin/configurationManagement/configurationSnapshots/createSnapshot");
  });
});
