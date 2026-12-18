import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

const MASTER = "d".repeat(64);
const dir = mkdtempSync(join(tmpdir(), "argus-csp-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = MASTER;
delete process.env.ARGUS_AUTH_MODE;
delete process.env.ARGUS_ACCESS_KEY_MODE;

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { deriveAccessKey } = await import("../src/lib/auth/access");
const { contentSecurityPolicy, newNonce, NONCE_HEADER } = await import("../src/lib/csp");
const { proxy } = await import("../src/proxy");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const key = async () => deriveAccessKey(MASTER);
const get = async (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://localhost:8100${path}`, { headers: { authorization: `Bearer ${await key()}`, ...headers } }));

/** The request headers Next.js passes on to the page (x-middleware-request-*). */
const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name.toLowerCase()}`);

describe("contentSecurityPolicy", () => {
  test("scripts need the nonce; no eval, plugins or foreign framing in production", () => {
    const p = contentSecurityPolicy("abc");
    expect(p).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(p).not.toContain("unsafe-eval");
    expect(p).not.toMatch(/script-src[^;]*unsafe-inline/);
    for (const d of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "form-action 'self'", "default-src 'self'"]) {
      expect(p).toContain(d);
    }
  });

  test("development adds what the dev server needs", () => {
    const p = contentSecurityPolicy("abc", { dev: true });
    expect(p).toContain("'unsafe-eval'");
    expect(p).toContain("connect-src 'self' ws: wss:");
  });

  test("nonces are random", () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/u);
    expect(newNonce()).not.toBe(a);
  });
});

describe("proxy", () => {
  test("a page gets the policy with a fresh nonce, and Next.js gets the same nonce", async () => {
    const one = await get("/dashboard");
    const two = await get("/dashboard");
    const policy = one.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/u.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    expect(forwarded(one, NONCE_HEADER)).toBe(nonce!);
    expect(forwarded(one, "content-security-policy")).toBe(policy);
    expect(two.headers.get("content-security-policy")).not.toBe(policy);
  });

  test("the sign-in page (public) gets it too", async () => {
    const res = await proxy(new NextRequest("http://localhost:8100/login"));
    expect(res.headers.get("content-security-policy")).toContain("'nonce-");
  });

  test("a nonce sent by the client is never passed on", async () => {
    const res = await get("/dashboard", { [NONCE_HEADER]: "attacker" });
    expect(forwarded(res, NONCE_HEADER)).not.toBe("attacker");
  });

  test("API responses don't carry the page policy", async () => {
    const res = await get("/api/jobs");
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(forwarded(res, NONCE_HEADER)).toBeNull();
  });
});
