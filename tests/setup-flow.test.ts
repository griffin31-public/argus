import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-setup-flow-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { getEnv } = await import("../src/config/env");
const { vaultService } = await import("../src/services/vault/vault");
const { generateSelfSignedCert } = await import("../src/services/graph/cert");
const { clearAttempts } = await import("../src/services/graph/authorize-attempts");
const { AUTHORIZE_CALLBACK_PATH, OAUTH_BINDING_COOKIE } = await import("../src/lib/graph-consent");
const { startDeploySession, pollDeploySession, completeDeployLogin } = await import("../src/services/graph/provisioner");
const { pollAutomationDeploySession, startAutomationDeploySession } = await import("../src/services/graph/automation-provisioner");
const { POST: deployStart } = await import("../src/app/api/integrations/[provider]/deploy/start/route");
const { GET: callback } = await import("../src/app/api/integrations/[provider]/authorize/callback/route");

const ORIGIN = "https://argus.example.com";
const realFetch = globalThis.fetch;
const cert = generateSelfSignedCert({ commonName: "argus-test" });

/** Records every request; answers the token endpoint and fails every Graph call. */
function recorder() {
  const calls: Array<{ url: string; body: string; auth: string }> = [];
  const f = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, body: String(init?.body ?? ""), auth: headers.authorization ?? "" });
    if (url.endsWith("/oauth2/v2.0/token")) {
      return new Response(JSON.stringify({ ["access" + "_token"]: "delegated-fixture" }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: "stop here" } }), { status: 403 });
  }) as typeof fetch;
  return { calls, f };
}

beforeAll(() => {
  runMigrations();
  vaultService.set("tenantId", "11111111-1111-1111-1111-111111111111");
  vaultService.set("clientId", "22222222-2222-2222-2222-222222222222");
  vaultService.set("clientSecret", "fixture-secret");
});
afterAll(() => {
  globalThis.fetch = realFetch;
  delete process.env.ARGUS_M365_SETUP_FLOW;
  delete process.env.ARGUS_PUBLIC_ORIGIN;
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clearAttempts();
  globalThis.fetch = realFetch;
  process.env.ARGUS_M365_SETUP_FLOW = "auth-code";
  process.env.ARGUS_PUBLIC_ORIGIN = ORIGIN;
  vaultService.set("clientPrivateKey", cert.privateKeyPem);
  vaultService.set("certThumbprintX5t", cert.x5t);
});

describe("ARGUS_M365_SETUP_FLOW", () => {
  test("defaults to automatic bootstrap selection, also when empty", () => {
    delete process.env.ARGUS_M365_SETUP_FLOW;
    expect(getEnv().ARGUS_M365_SETUP_FLOW).toBe("auto");
    process.env.ARGUS_M365_SETUP_FLOW = "";
    expect(getEnv().ARGUS_M365_SETUP_FLOW).toBe("auto");
  });

  test("strict auth-code requires an existing app and never starts Device Code", async () => {
    const { calls, f } = recorder();
    const clientId = vaultService.get("clientId") ?? "";
    vaultService.remove("clientId");
    try {
      await expect(startDeploySession({ mode: "create", origin: ORIGIN }, { fetch: f })).rejects.toThrow(/setup script/);
    } finally {
      vaultService.set("clientId", clientId);
    }
    expect(calls).toHaveLength(0);
  });

  test("first-time create adopts the operator's app: same cert, no second app", async () => {
    vaultService.set("certPublicPem", cert.certPem);
    vaultService.set("certThumbprint", cert.thumbprintSha1Hex);
    vaultService.set("certExpiresAt", cert.notAfterIso);
    const writes: Array<{ method: string; url: string; body: string }> = [];
    const f = (async (u: string | URL | Request, init?: RequestInit) => {
      const url = String(u);
      const method = init?.method ?? "GET";
      if (method !== "GET") writes.push({ method, url, body: String(init?.body ?? "") });
      const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
      if (url.includes("/organization")) return json({ value: [{ id: "11111111-1111-1111-1111-111111111111", displayName: "Contoso" }] });
      if (url.includes("/me?")) return json({ id: "me" });
      if (url.includes("/users?")) return json({ value: [] });
      if (url.includes("/servicePrincipals?") && url.includes("00000003")) return json({ value: [{ id: "graph-sp", appRoles: [] }] });
      if (url.includes("/applications?")) return json({ value: [{ id: "app-obj", appId: "22222222-2222-2222-2222-222222222222", keyCredentials: [] }] });
      if (method === "PATCH") return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ error: { message: "stop here" } }), { status: 403 });
    }) as typeof fetch;
    const s = await startDeploySession({ mode: "create", origin: ORIGIN });
    const done = await completeDeployLogin(s.id, "delegated-fixture", { fetch: f, waitForPipeline: true });
    expect(done.steps.find((x) => x.id === "cert")?.detail).toContain("Using the app's certificate");
    expect(writes.some((w) => w.method === "POST" && w.url.endsWith("/applications"))).toBe(false);
    const patch = writes.find((w) => w.method === "PATCH");
    expect(patch?.url).toContain("/applications/app-obj");
    expect(JSON.parse(patch?.body ?? "{}").keyCredentials).toBeUndefined();
    expect(vaultService.get("certThumbprintX5t")).toBe(cert.x5t);
  });

  test("auth-code setup refuses a token from another tenant", async () => {
    const f = (async (u: string | URL | Request) =>
      String(u).includes("/organization")
        ? new Response(JSON.stringify({ value: [{ id: "99999999-9999-9999-9999-999999999999" }] }), { status: 200 })
        : new Response("{}", { status: 200 })) as typeof fetch;
    const s = await startDeploySession({ mode: "upgrade", origin: ORIGIN });
    const done = await completeDeployLogin(s.id, "delegated-fixture", { fetch: f, waitForPipeline: true });
    expect(done.phase).toBe("failed");
    expect(done.error).toContain("belongs to");
  });

  test("auth-code refuses a secret-only install", async () => {
    vaultService.remove("clientPrivateKey");
    await expect(startDeploySession({ mode: "scope", origin: ORIGIN })).rejects.toThrow(/certificate/);
  });

  test("auth-code session never calls the device-code endpoints, even when polled", async () => {
    const { calls, f } = recorder();
    const s = await startDeploySession({ mode: "scope", origin: ORIGIN }, { fetch: f });
    expect(s.authFlow).toBe("auth-code");
    expect(s.deviceCode).toBeUndefined();
    expect(s.phase).toBe("awaiting_login");
    const polled = await pollDeploySession(s.id, { fetch: f });
    expect(polled.phase).toBe("awaiting_login");
    expect(calls).toHaveLength(0);
  });

  test("completing the login hands the token to the pipeline once", async () => {
    const { calls, f } = recorder();
    const s = await startDeploySession({ mode: "scope", origin: ORIGIN });
    const done = await completeDeployLogin(s.id, "delegated-fixture", { fetch: f, waitForPipeline: true });
    expect(done.steps[0].status).toBe("done");
    expect(calls[0].auth).toBe("Bearer delegated-fixture");
    await expect(completeDeployLogin(s.id, "again", { fetch: f })).rejects.toThrow();
  });
});

describe("deploy start + callback under auth-code", () => {
  async function begin(mode: "scope" | "upgrade" | "create" = "scope", provider = "microsoft365") {
    const res = await deployStart(
      new Request(`${ORIGIN}/api/integrations/${provider}/deploy/start`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-argus-user": "admin", cookie: "argus_session=sess-1" },
        body: JSON.stringify({ mode }),
      }),
      { params: Promise.resolve({ provider }) },
    );
    const body = (await res.json()) as {
      success: boolean;
      data: { id: string; authorizeUrl?: string };
      error?: { message: string };
    };
    const binding = new RegExp(`${OAUTH_BINDING_COOKIE}=([^;]+)`).exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
    return { res, body, binding };
  }

  test("start returns a PKCE URL with the setup scopes and no refresh token", async () => {
    const { body, binding } = await begin();
    expect(body.success).toBe(true);
    const u = new URL(body.data.authorizeUrl ?? "");
    expect(u.searchParams.get("redirect_uri")).toBe(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}`);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect((u.searchParams.get("scope") ?? "").split(" ").sort()).toEqual(
      ["Application.Read.All", "RoleManagement.ReadWrite.Exchange", "User.Read.All"],
    );
    const upgrade = await begin("upgrade");
    const upgradeScope = new URL(upgrade.body.data.authorizeUrl ?? "").searchParams.get("scope") ?? "";
    expect(upgradeScope).toContain("Application.ReadWrite.All");
    expect(upgradeScope).not.toContain("offline_access");
    expect(binding).toBeTruthy();
  });

  test("dedicated create signs in through the Reporting app and its callback starts that pipeline", async () => {
    const { calls, f } = recorder();
    const { body, binding } = await begin("create", "microsoft365-automation");
    expect(body.success).toBe(true);
    const u = new URL(body.data.authorizeUrl ?? "");
    expect(u.searchParams.get("client_id")).toBe("22222222-2222-2222-2222-222222222222");
    expect(u.searchParams.get("scope")).not.toContain("offline_access");
    globalThis.fetch = f;
    const res = await callback(
      new Request(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}?code=c-2&state=${u.searchParams.get("state")}`, {
        headers: { "x-argus-user": "admin", cookie: `argus_session=sess-1; ${OAUTH_BINDING_COOKIE}=${binding}` },
      }),
      { params: Promise.resolve({ provider: "microsoft365" }) },
    );
    expect(await res.text()).toContain('"deploy":"ok"');
    expect(new URLSearchParams(calls[0].body).get("client_secret")).toBeNull();
    const snap = await pollAutomationDeploySession(body.data.id, { fetch: f });
    expect(snap.authFlow).toBe("auth-code");
    expect(snap.steps[0].status).toBe("done");
    expect(calls.some((c) => c.url.includes("/devicecode"))).toBe(false);
  });

  test("callback redeems with certificate only and starts the session's pipeline", async () => {
    const { calls, f } = recorder();
    const { body, binding } = await begin();
    const state = new URL(body.data.authorizeUrl ?? "").searchParams.get("state") ?? "";
    globalThis.fetch = f;
    const res = await callback(
      new Request(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}?code=c-1&state=${state}`, {
        headers: { "x-argus-user": "admin", cookie: `argus_session=sess-1; ${OAUTH_BINDING_COOKIE}=${binding}` },
      }),
      { params: Promise.resolve({ provider: "microsoft365" }) },
    );
    expect(await res.text()).toContain('"deploy":"ok"');
    const token = new URLSearchParams(calls[0].body);
    expect(token.get("code_verifier")).toBeTruthy();
    expect(token.get("client_assertion")).toBeTruthy();
    expect(token.get("client_secret")).toBeNull();
    expect(token.get("scope")).not.toContain("offline_access");
    const snap = await pollDeploySession(body.data.id);
    expect(snap.steps[0].status).toBe("done");
    expect(snap.authorizeUrl).toBeUndefined();
  });

  test("a denied sign-in fails the deploy session", async () => {
    const { body, binding } = await begin();
    const state = new URL(body.data.authorizeUrl ?? "").searchParams.get("state") ?? "";
    await callback(
      new Request(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}?error=access_denied&error_description=User+declined&state=${state}`, {
        headers: { "x-argus-user": "admin", cookie: `argus_session=sess-1; ${OAUTH_BINDING_COOKIE}=${binding}` },
      }),
      { params: Promise.resolve({ provider: "microsoft365" }) },
    );
    const snap = await pollDeploySession(body.data.id);
    expect(snap.phase).toBe("failed");
    expect(snap.error).toContain("User declined");
  });
});


describe("automatic first-install bootstrap", () => {
  async function withoutIdentity<T>(tenant: string | undefined, client: string | undefined, run: () => Promise<T>): Promise<T> {
    const savedTenant = vaultService.get("tenantId");
    const savedClient = vaultService.get("clientId");
    if (tenant === undefined) vaultService.remove("tenantId"); else vaultService.set("tenantId", tenant);
    if (client === undefined) vaultService.remove("clientId"); else vaultService.set("clientId", client);
    try { return await run(); }
    finally {
      if (savedTenant === undefined) vaultService.remove("tenantId"); else vaultService.set("tenantId", savedTenant);
      if (savedClient === undefined) vaultService.remove("clientId"); else vaultService.set("clientId", savedClient);
    }
  }
  test("a fresh install requests device code and registers callbacks for its configured public origin", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    await withoutIdentity(undefined, undefined, async () => {
      const calls: string[] = [];
      const f = (async (input: string | URL | Request) => {
        calls.push(String(input));
        return Response.json({ device_code: "device-secret", user_code: "ABCD-1234", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 5 });
      }) as typeof fetch;
      globalThis.fetch = f;
      const response = await deployStart(new Request("http://127.0.0.1:8180/api/integrations/microsoft365/deploy/start", { method: "POST", body: JSON.stringify({ mode: "create" }) }), { params: Promise.resolve({ provider: "microsoft365" }) });
      const body = await response.json() as { data: { authFlow: string; deviceCode: { userCode: string }; authorizeUrl?: string } };
      expect(response.status).toBe(200);
      expect(body.data.authFlow).toBe("device-code");
      expect(body.data.deviceCode.userCode).toBe("ABCD-1234");
      expect(body.data.authorizeUrl).toBeUndefined();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(JSON.stringify(body)).not.toContain("device-secret");
      expect(calls).toEqual(["https://login.microsoftonline.com/organizations/oauth2/v2.0/devicecode"]);
    });
  });

  test("an incomplete saved identity never starts a new device-code bootstrap", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    for (const [tenant, client] of [["saved-tenant", undefined], [undefined, "saved-client"]]) {
      await withoutIdentity(tenant, client, async () => {
        const { calls, f } = recorder();
        await expect(startDeploySession({ mode: "create", origin: ORIGIN }, { fetch: f })).rejects.toThrow();
        expect(calls).toHaveLength(0);
      });
    }
  });

  test("existing certificate-backed app uses PKCE and preserves its link when polled", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    const { calls, f } = recorder();
    globalThis.fetch = f;
    for (const mode of ["create", "upgrade", "scope"]) {
      const response = await deployStart(new Request(`${ORIGIN}/api/integrations/microsoft365/deploy/start`, { method: "POST", headers: { "x-argus-user": "admin", cookie: "argus_session=auto-session" }, body: JSON.stringify({ mode }) }), { params: Promise.resolve({ provider: "microsoft365" }) });
      const body = await response.json() as { data: { id: string; authFlow: string; authorizeUrl: string } };
      expect(response.status).toBe(200);
      expect(body.data.authFlow).toBe("auth-code");
      const url = new URL(body.data.authorizeUrl);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("redirect_uri")).toBe(ORIGIN + AUTHORIZE_CALLBACK_PATH);
      expect((await pollDeploySession(body.data.id, { fetch: f })).authorizeUrl).toBe(body.data.authorizeUrl);
    }
    expect(calls).toHaveLength(0);
  });

  test("an expired PKCE session no longer returns its sign-in link", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    const response = await deployStart(new Request(`${ORIGIN}/api/integrations/microsoft365/deploy/start`, { method: "POST", headers: { "x-argus-user": "admin", cookie: "argus_session=expiry-session" }, body: JSON.stringify({ mode: "scope" }) }), { params: Promise.resolve({ provider: "microsoft365" }) });
    const body = await response.json() as { data: { id: string; authorizeUrl: string } };
    expect(body.data.authorizeUrl).toBeTruthy();
    const originalNow = Date.now;
    const later = originalNow() + 11 * 60_000;
    try {
      Date.now = () => later;
      const snapshot = await pollDeploySession(body.data.id);
      expect(snapshot.phase).toBe("failed");
      expect(snapshot.authorizeUrl).toBeUndefined();
    } finally { Date.now = originalNow; }
  });

  test("secret-only saved app cannot silently fall back to device code", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    vaultService.remove("clientPrivateKey");
    const { calls, f } = recorder();
    await expect(startDeploySession({ mode: "create", origin: ORIGIN }, { fetch: f })).rejects.toThrow(/certificate/);
    expect(calls).toHaveLength(0);
  });

  test("dedicated apps require Reporting first and use its PKCE afterward", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    const { calls, f } = recorder();
    await withoutIdentity(undefined, undefined, async () => {
      await expect(startAutomationDeploySession({ mode: "create", origin: ORIGIN }, { fetch: f })).rejects.toThrow(/Reporting app.*first/);
    });
    globalThis.fetch = f;
    const response = await deployStart(new Request(`${ORIGIN}/api/integrations/microsoft365-automation/deploy/start`, { method: "POST", headers: { "x-argus-user": "admin", cookie: "argus_session=auto-session" }, body: JSON.stringify({ mode: "create" }) }), { params: Promise.resolve({ provider: "microsoft365-automation" }) });
    const body = await response.json() as { data: { id: string; authFlow: string; authorizeUrl: string } };
    expect(response.status).toBe(200);
    expect(body.data.authFlow).toBe("auth-code");
    expect((await pollAutomationDeploySession(body.data.id, { fetch: f })).authorizeUrl).toBe(body.data.authorizeUrl);
    expect(calls).toHaveLength(0);
  });

  test("blocked first sign-in fails visibly without switching authentication flows", async () => {
    process.env.ARGUS_M365_SETUP_FLOW = "auto";
    await withoutIdentity(undefined, undefined, async () => {
      const calls: string[] = [];
      const f = (async (input: string | URL | Request) => {
        const url = String(input); calls.push(url);
        return url.endsWith("/devicecode")
          ? Response.json({ device_code: "device-secret", user_code: "ABCD-1234", verification_uri: "https://microsoft.com/devicelogin" })
          : Response.json({ error: "access_denied", error_description: "Device code is blocked by tenant policy." }, { status: 400 });
      }) as typeof fetch;
      const session = await startDeploySession({ mode: "create", origin: ORIGIN }, { fetch: f });
      const failed = await pollDeploySession(session.id, { fetch: f });
      expect(failed.phase).toBe("failed");
      expect(failed.authFlow).toBe("device-code");
      expect(failed.error).toContain("blocked by tenant policy");
      expect(failed.authorizeUrl).toBeUndefined();
      expect(calls).toHaveLength(2);
      expect(calls.some((url) => url.includes("/authorize"))).toBe(false);
    });
  });
});
