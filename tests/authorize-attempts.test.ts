import { createHash } from "node:crypto";
import { beforeEach, describe, expect, test } from "bun:test";
import {
  MAX_ATTEMPTS,
  ATTEMPT_TTL_MS,
  clearAttempts,
  consumeAttempt,
  startAttempt,
} from "../src/services/graph/authorize-attempts";
import { canonicalOrigin } from "../src/lib/request-origin";
import { AUTHORIZE_CALLBACK_PATH, buildAdminAuthorizeUrl } from "../src/lib/graph-consent";
import { exchangeCodeForToken, redactSecrets } from "../src/services/graph/admin-authorize";

const who = { user: "admin", sessionToken: "session-a" };
const start = (now = 1_000) =>
  startAttempt(
    { tenantId: "t1", clientId: "c1", origin: "https://argus.example.com", purpose: { kind: "admin-authorize" }, scope: "s", ...who },
    now,
  );

beforeEach(() => clearAttempts());

describe("authorize attempts", () => {
  test("challenge is the S256 hash of the stored verifier; redirect comes from the origin", () => {
    const s = start();
    const a = consumeAttempt(s.state, { ...who, browserBinding: s.browserBinding }, 2_000);
    expect(a).not.toBeNull();
    expect(s.challenge).toBe(createHash("sha256").update(a!.verifier).digest("base64url"));
    expect(a!.verifier.length).toBeGreaterThanOrEqual(43);
    expect(a!.redirectUri).toBe(`https://argus.example.com${AUTHORIZE_CALLBACK_PATH}`);
    expect(s.redirectUri).toBe(a!.redirectUri);
    expect(a!.tenantId).toBe("t1");
    expect(a!.clientId).toBe("c1");
  });

  test("an attempt can be consumed only once", () => {
    const s = start();
    const b = { ...who, browserBinding: s.browserBinding };
    expect(consumeAttempt(s.state, b, 2_000)).not.toBeNull();
    expect(consumeAttempt(s.state, b, 2_000)).toBeNull();
  });

  test("wrong browser, user or session is rejected and burns the attempt", () => {
    for (const bad of [
      { ...who, browserBinding: "other" },
      { user: "someone-else", sessionToken: who.sessionToken },
      { user: who.user, sessionToken: "session-b" },
    ]) {
      const s = start();
      expect(consumeAttempt(s.state, { browserBinding: s.browserBinding, ...bad }, 2_000)).toBeNull();
      expect(consumeAttempt(s.state, { ...who, browserBinding: s.browserBinding }, 2_000)).toBeNull();
    }
  });

  test("unknown state is rejected", () => {
    expect(consumeAttempt("nope", { ...who, browserBinding: "x" }, 2_000)).toBeNull();
  });

  test("expired attempt is rejected", () => {
    const s = start(1_000);
    expect(consumeAttempt(s.state, { ...who, browserBinding: s.browserBinding }, 1_000 + ATTEMPT_TTL_MS)).toBeNull();
  });

  test("concurrent attempts are capped; expired ones free a slot", () => {
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) start(1_000);
    expect(() => start(1_000)).toThrow(/Too many/);
    expect(() => start(1_000 + ATTEMPT_TTL_MS)).not.toThrow();
  });
});

describe("canonicalOrigin", () => {
  test("accepts a bare https origin, with or without trailing slash", () => {
    expect(canonicalOrigin("https://argus.example.com")).toBe("https://argus.example.com");
    expect(canonicalOrigin("https://argus.example.com:8443/")).toBe("https://argus.example.com:8443");
    expect(canonicalOrigin("https://Argus.Example.com")).toBe("https://argus.example.com");
  });

  test("rejects http, credentials, path, query and fragment", () => {
    for (const bad of [
      "http://argus.example.com",
      "https://user:pw@argus.example.com",
      "https://argus.example.com/argus",
      "https://argus.example.com/?x=1",
      "https://argus.example.com/#x",
      "argus.example.com",
      "",
    ]) {
      expect(() => canonicalOrigin(bad)).toThrow();
    }
  });
});

describe("PKCE on the admin Authorize round-trip", () => {
  test("authorize URL carries the S256 challenge", () => {
    const u = new URL(buildAdminAuthorizeUrl("t", "c", "https://argus.local/cb", "st", "chal-123"));
    expect(u.searchParams.get("code_challenge")).toBe("chal-123");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });

  test("token exchange sends the code verifier", async () => {
    let sent = new URLSearchParams();
    const f = (async (_url: string, init: { body: URLSearchParams }) => {
      sent = init.body;
      return { ok: true, status: 200, json: async () => ({ ["access" + "_token"]: "fixture" }) };
    }) as unknown as typeof fetch;
    await exchangeCodeForToken(
      { tenantId: "t", clientId: "c", clientSecret: "s", code: "x", redirectUri: "r", codeVerifier: "v-123" },
      { fetch: f },
    );
    expect(sent.get("code_verifier")).toBe("v-123");
    expect(sent.get("grant_type")).toBe("authorization_code");
  });
});

describe("redactSecrets", () => {
  test("replaces every occurrence of each secret and ignores empty ones", () => {
    expect(redactSecrets("bad code abc for abc / st", ["abc", "st", "", undefined])).toBe(
      "bad code [redacted] for [redacted] / [redacted]",
    );
  });
});
