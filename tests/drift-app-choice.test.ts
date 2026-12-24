import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-choice-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d5".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { seed } = await import("../src/db/seed");
const { integrationsDao } = await import("../src/db/dao/integrations");
const { auditDao } = await import("../src/db/dao/audit");
const { closeDb } = await import("../src/db/client");
const { vaultService } = await import("../src/services/vault/vault");
const {
  activeDriftApp,
  driftApp,
  driftAppChoice,
  driftOnReportingApp,
  requiredDriftScopes,
  requiredUtcmScopes,
  UTCM_APP_ID,
} = await import("../src/services/graph/drift-client");
const { generateSelfSignedCert } = await import("../src/services/graph/cert");
const { dedicatedApp } = await import("../src/services/graph/dedicated-apps");
const { GRAPH_APP_ID } = await import("../src/services/graph/permissions-grant");
const appRoute = await import("../src/app/api/integrations/[provider]/app/route");
const deployStart = await import("../src/app/api/integrations/[provider]/deploy/start/route");
const certRoute = await import("../src/app/api/integrations/[provider]/cert/route");
const tcm = await import("../src/services/graph/tcm");

const DRIFT = "microsoft365-drift";
const ctx = (provider: string) => ({ params: Promise.resolve({ provider }) });
const json = (method: string, body: unknown) =>
  new Request(`http://localhost/api/integrations/${DRIFT}/app`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeAll(() => {
  runMigrations();
  seed();
});
beforeEach(() => {
  vaultService.remove("drift_clientId");
  integrationsDao.upsert(DRIFT, { config: {} });
});
afterAll(() => {
  driftOnReportingApp.setGraphClientForTests(null);
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("which app drift runs on", () => {
  test("defaults to dedicated so standalone Drift setup is available when skipped in the wizard", () => {
    expect(driftAppChoice()).toBe("dedicated");
    expect(activeDriftApp()).toBe(driftApp);
    expect(dedicatedApp(DRIFT)?.profile.vaultPrefix).toBe("drift_");
    expect(dedicatedApp(DRIFT)?.profile.provider).toBe(DRIFT);
  });

  test("uses Reporting when provisioned alongside Reporting in Initial Setup", () => {
    integrationsDao.upsert(DRIFT, { config: { app: "reporting", provisionedWithReporting: true } });
    expect(driftAppChoice()).toBe("reporting");
    expect(activeDriftApp()).toBe(driftOnReportingApp);
    expect(dedicatedApp(DRIFT)?.profile.vaultPrefix).toBe("");
  });

  test("an install that already set up its own drift app keeps it", () => {
    vaultService.set("drift_clientId", "44444444-4444-4444-4444-444444444444");
    expect(driftAppChoice()).toBe("dedicated");
    expect(activeDriftApp()).toBe(driftApp);
  });
});

describe("PUT/GET /api/integrations/:provider/app", () => {
  test("stores the choice, clears the old test result and audits the switch", async () => {
    integrationsDao.upsert(DRIFT, { status: "connected", config: { app: "reporting", grantedScopes: ["Policy.Read.All"] } });
    const res = await appRoute.PUT(json("PUT", { app: "dedicated" }), ctx(DRIFT));
    expect(res.status).toBe(200);
    expect((await (await appRoute.GET(json("GET", undefined), ctx(DRIFT))).json()).data.app).toBe("dedicated");
    const row = integrationsDao.findByProvider(DRIFT);
    expect(row?.config).toEqual({ app: "dedicated" });
    expect(row?.status).toBe("disconnected");
    expect(auditDao.findLatest("drift_app_choice")?.detail).toEqual({ from: "reporting", to: "dedicated" });
  });

  test("rejects other integrations and unknown values", async () => {
    expect((await appRoute.PUT(json("PUT", { app: "dedicated" }), ctx("microsoft365"))).status).toBe(400);
    expect((await appRoute.PUT(json("PUT", { app: "automation" }), ctx(DRIFT))).status).toBe(400);
  });
});

describe("on the Reporting app, drift never touches Reporting's app or certificate", () => {
  beforeEach(() => {
    integrationsDao.upsert(DRIFT, { config: { app: "reporting", provisionedWithReporting: true } });
  });

  test("one-click deploy is refused", async () => {
    const req = new Request(`http://localhost/api/integrations/${DRIFT}/deploy/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "create" }),
    });
    const res = await deployStart.POST(req, ctx(DRIFT));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("Reporting app");
  });

  test("giving an extra role is allowed: it changes no app and no certificate", async () => {
    const cert = generateSelfSignedCert({ commonName: "Argus M365" });
    vaultService.set("tenantId", "11111111-1111-1111-1111-111111111111");
    vaultService.set("clientId", "22222222-2222-2222-2222-222222222222");
    vaultService.set("clientPrivateKey", cert.privateKeyPem);
    vaultService.set("certThumbprintX5t", cert.x5t);
    const start = (body: unknown) =>
      deployStart.POST(
        new Request(`http://localhost/api/integrations/${DRIFT}/deploy/start`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-argus-user": "admin", cookie: "argus_session=role-session" },
          body: JSON.stringify(body),
        }),
        ctx(DRIFT),
      );
    const res = await start({ mode: "role", utcmExtraRoles: ["Compliance Administrator"] });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.steps.map((s: { id: string }) => s.id)).toEqual(["login", "tenant", "companion"]);
    expect(data.authorizeUrl).toContain("login.microsoftonline.com");

    expect((await start({ mode: "role" })).status).toBe(400);
    expect((await start({ mode: "role", utcmExtraRoles: ["Global Administrator"] })).status).toBe(400);
  });

  test("generating a certificate is refused", async () => {
    const before = vaultService.get("clientPrivateKey");
    const res = await certRoute.POST(new Request(`http://localhost/api/integrations/${DRIFT}/cert`, { method: "POST" }), ctx(DRIFT));
    expect(res.status).toBe(400);
    expect(vaultService.get("clientPrivateKey")).toBe(before);
  });
});

describe("Grant Missing provisions Microsoft's UTCM service principal", () => {
  test("creates the UTCM SP and grants its read scopes", async () => {
    integrationsDao.upsert(DRIFT, { config: { app: "reporting", provisionedWithReporting: true } });
    const driftScopes = await requiredDriftScopes();
    const utcmScopes = await requiredUtcmScopes();
    const appRoles = [...new Set([...driftScopes, ...utcmScopes])].map((value, i) => ({ id: `role-${i}`, value }));
    const nameOf = (id: string) => appRoles.find((r) => r.id === id)!.value;
    const grants = new Map<string, string[]>([["sp-argus", [...driftScopes]]]);
    let utcmPresent = false;

    const client = {
      api(path: string) {
        return {
          filter(f: string) {
            return {
              select() {
                return {
                  async get() {
                    if (f.includes(GRAPH_APP_ID)) return { value: [{ id: "sp-graph", appRoles }] };
                    if (f.includes(UTCM_APP_ID)) return { value: utcmPresent ? [{ id: "sp-utcm" }] : [] };
                    return { value: [{ id: "sp-argus", displayName: "Argus Reporting" }] };
                  },
                };
              },
            };
          },
          select() {
            return {
              async get() {
                if (path === "/organization") return { value: [{ id: "t1", displayName: "Contoso" }] };
                if (path === "/servicePrincipals/sp-graph") return { appRoles };
                const sp = /^\/servicePrincipals\/([^/]+)\/appRoleAssignments$/u.exec(path)?.[1];
                if (sp) {
                  return {
                    value: (grants.get(sp) ?? []).map((s) => ({
                      appRoleId: appRoles.find((r) => r.value === s)!.id,
                      resourceId: "sp-graph",
                    })),
                  };
                }
                return { value: [] };
              },
            };
          },
          async post(body: { appId?: string; principalId?: string; appRoleId?: string }) {
            if (path === "/servicePrincipals" && body.appId === UTCM_APP_ID) {
              utcmPresent = true;
              return { id: "sp-utcm" };
            }
            const sp = /^\/servicePrincipals\/([^/]+)\/appRoleAssignments$/u.exec(path)?.[1];
            if (sp && body.appRoleId) grants.set(sp, [...(grants.get(sp) ?? []), nameOf(body.appRoleId)]);
            return {};
          },
          patch: async () => ({}),
        };
      },
    };

    const result = await driftOnReportingApp.grantMissingPermissions({
      acquireToken: async () => "tok",
      clientId: "33333333-3333-3333-3333-333333333333",
      client,
    });
    expect(result.stillMissing).toEqual([]);
    expect(utcmPresent).toBe(true);
    expect((grants.get("sp-utcm") ?? []).sort()).toEqual(utcmScopes);
    expect(integrationsDao.findByProvider(DRIFT)?.status).toBe("connected");
  });
});

describe("TCM calls follow the choice", () => {
  test("on the Reporting app they go through the Reporting app's client", async () => {
    integrationsDao.upsert(DRIFT, { config: { app: "reporting", provisionedWithReporting: true } });
    const paths: string[] = [];
    const api = (path: string) => {
      const req = {
        version: () => req,
        middlewareOptions: () => req,
        get: async () => {
          paths.push(path);
          return { value: [{ id: "m1", displayName: "Argus identity core", mode: "monitorOnly", status: "active" }] };
        },
      };
      return req;
    };
    driftOnReportingApp.setGraphClientForTests({ api });
    expect((await tcm.listMonitors())[0].id).toBe("m1");
    expect(paths).toHaveLength(1);
  });
});
