import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-authorize-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { vaultService } = await import("../src/services/vault/vault");
const { clearAttempts } = await import("../src/services/graph/authorize-attempts");
const { AUTHORIZE_CALLBACK_PATH, OAUTH_BINDING_COOKIE } = await import("../src/lib/graph-consent");
const { POST: start } = await import("../src/app/api/integrations/[provider]/authorize/route");
const { GET: callback } = await import("../src/app/api/integrations/[provider]/authorize/callback/route");

const ORIGIN = "https://argus.example.com";
const ctx = { params: Promise.resolve({ provider: "microsoft365" }) };
const realFetch = globalThis.fetch;

beforeAll(() => {
  runMigrations();
  vaultService.set("tenantId", "tenant-1");
  vaultService.set("clientId", "client-1");
  vaultService.set("clientSecret", "fixture-secret");
});
afterAll(() => {
  globalThis.fetch = realFetch;
  delete process.env.ARGUS_PUBLIC_ORIGIN;
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clearAttempts();
  process.env.ARGUS_PUBLIC_ORIGIN = ORIGIN;
  globalThis.fetch = realFetch;
});

async function begin(user = "admin", session = "sess-1") {
  const res = await start(
    new Request("http://127.0.0.1:8180/api/integrations/microsoft365/authorize", {
      method: "POST",
      headers: { "x-argus-user": user, cookie: `argus_session=${session}`, "x-forwarded-host": "evil.example" },
    }),
    ctx,
  );
  const body = (await res.json()) as { data: { url: string; redirectUri: string } };
  const url = new URL(body.data.url);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const binding = new RegExp(`${OAUTH_BINDING_COOKIE}=([^;]+)`).exec(setCookie)?.[1] ?? "";
  return { url, state: url.searchParams.get("state") ?? "", binding, setCookie, redirectUri: body.data.redirectUri };
}

function back(state: string, binding: string, opts: { user?: string; session?: string; code?: string } = {}) {
  const q = new URLSearchParams({ code: opts.code ?? "the-code", state });
  return callback(
    new Request(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}?${q}`, {
      headers: {
        "x-argus-user": opts.user ?? "admin",
        cookie: `argus_session=${opts.session ?? "sess-1"}; ${OAUTH_BINDING_COOKIE}=${binding}`,
      },
    }),
    ctx,
  );
}

/** Token endpoint that fails and echoes the code back, to prove redaction. */
function failingTokenEndpoint(calls: string[]) {
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    calls.push(String(u));
    const code = new URLSearchParams(String(init?.body)).get("code");
    return new Response(JSON.stringify({ error: "invalid_grant", error_description: `bad code ${code}` }), { status: 400 });
  }) as typeof fetch;
}

describe("admin Authorize start", () => {
  test("uses ARGUS_PUBLIC_ORIGIN, not forwarded headers, and sends a PKCE challenge", async () => {
    const s = await begin();
    expect(s.redirectUri).toBe(`${ORIGIN}${AUTHORIZE_CALLBACK_PATH}`);
    expect(s.url.searchParams.get("redirect_uri")).toBe(s.redirectUri);
    expect(s.url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(s.url.searchParams.get("code_challenge")).toBeTruthy();
    expect(s.url.pathname).toBe("/tenant-1/oauth2/v2.0/authorize");
  });

  test("binding cookie is httpOnly, Secure, Lax and scoped to the callback path", async () => {
    const { setCookie, binding } = await begin();
    expect(binding).toBeTruthy();
    expect(setCookie).toContain(`Path=${AUTHORIZE_CALLBACK_PATH}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
  });

  test("a malformed ARGUS_PUBLIC_ORIGIN refuses to start", async () => {
    process.env.ARGUS_PUBLIC_ORIGIN = "http://argus.example.com";
    const res = await start(new Request(`${ORIGIN}/api/integrations/microsoft365/authorize`, { method: "POST" }), ctx);
    expect(res.status).toBe(400);
  });
});

describe("admin Authorize callback", () => {
  test("wrong browser, user or session never reaches the token endpoint", async () => {
    const calls: string[] = [];
    failingTokenEndpoint(calls);
    for (const opts of [{ binding: "forged" }, { user: "viewer" }, { session: "sess-2" }]) {
      const s = await begin();
      const res = await back(s.state, opts.binding ?? s.binding, opts);
      expect(await res.text()).toContain('"reason":"state"');
    }
    expect(calls).toHaveLength(0);
  });

  test("redeems with the stored verifier once; a replay is refused; errors are redacted", async () => {
    const calls: string[] = [];
    failingTokenEndpoint(calls);
    const s = await begin();
    const first = await back(s.state, s.binding, { code: "secret-code-123" });
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(first.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await first.text();
    expect(html).toContain("bad code [redacted]");
    expect(html).not.toContain("secret-code-123");
    expect(calls).toEqual(["https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token"]);

    const replay = await back(s.state, s.binding, { code: "secret-code-123" });
    expect(await replay.text()).toContain('"reason":"state"');
    expect(calls).toHaveLength(1);
  });
});
