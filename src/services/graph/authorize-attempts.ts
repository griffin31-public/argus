import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import { AUTHORIZE_CALLBACK_PATH, DELEGATED_ADMIN_SCOPES, OAUTH_BINDING_COOKIE, buildAdminAuthorizeUrl } from "@/lib/graph-consent";
import { SESSION_COOKIE, USER_HEADER, readCookie } from "@/lib/auth/access";
import { ConflictError, ValidationError } from "@/lib/errors";
import { getEnv } from "@/config/env";
import { canonicalOrigin, getPublicOrigin } from "@/lib/request-origin";

/**
 * Server-side records for the admin Authorize round-trip (authorization code + PKCE).
 * The browser only ever sees the opaque `state` (in the Entra URL) and a random
 * binding value (in an httpOnly cookie scoped to the callback path). The PKCE verifier,
 * the exact redirect URI and the tenant/client stay here. An attempt is consumed on
 * first lookup, whatever the outcome, so a code can be redeemed at most once.
 */

export const ATTEMPT_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 20;

/** What a successful callback does. Decided at start; never taken from the callback URL. */
export type AttemptPurpose =
  | { kind: "admin-authorize" }
  | { kind: "deploy"; sessionId: string }
  | { kind: "dedicated-deploy"; sessionId: string };

export interface AuthorizeAttempt {
  purpose: AttemptPurpose;
  /** Delegated scopes requested at start, sent again on the token exchange. */
  scope: string;
  tenantId: string;
  clientId: string;
  origin: string;
  redirectUri: string;
  verifier: string;
  user: string;
  sessionHash: string;
  bindingHash: string;
  expiresAt: number;
}

/** Who must come back with the code: same Argus user, same session, same browser. */
export interface AttemptBinding {
  user: string;
  sessionToken: string;
  browserBinding: string;
}

// ponytail: process-local store, so one web process only (the spec's first release).
// A shared encrypted store with atomic consume is needed before multi-replica web.
const g = globalThis as unknown as { __argusAuthorizeAttempts?: Map<string, AuthorizeAttempt> };
const attempts = (g.__argusAuthorizeAttempts ??= new Map<string, AuthorizeAttempt>());

const sha256 = (s: string) => createHash("sha256").update(s).digest("base64url");
const random = (bytes: number) => randomBytes(bytes).toString("base64url");
const sameHash = (a: string, b: string) => timingSafeEqual(Buffer.from(a), Buffer.from(b));

function prune(now: number): void {
  for (const [state, a] of attempts) if (a.expiresAt <= now) attempts.delete(state);
}

export function startAttempt(
  args: {
    tenantId: string;
    clientId: string;
    origin: string;
    user: string;
    sessionToken: string;
    purpose: AttemptPurpose;
    scope: string;
  },
  now = Date.now(),
): { state: string; browserBinding: string; challenge: string; redirectUri: string } {
  prune(now);
  if (attempts.size >= MAX_ATTEMPTS) {
    throw new ConflictError("Too many Authorize attempts in progress. Wait a few minutes and try again.");
  }
  const state = random(32);
  const verifier = random(48);
  const browserBinding = random(32);
  const redirectUri = `${args.origin}${AUTHORIZE_CALLBACK_PATH}`;
  attempts.set(state, {
    purpose: args.purpose,
    scope: args.scope,
    tenantId: args.tenantId,
    clientId: args.clientId,
    origin: args.origin,
    redirectUri,
    verifier,
    user: args.user,
    sessionHash: sha256(args.sessionToken),
    bindingHash: sha256(browserBinding),
    expiresAt: now + ATTEMPT_TTL_MS,
  });
  return { state, browserBinding, challenge: sha256(verifier), redirectUri };
}

/** Take the attempt for `state` out of the store. Null when unknown, expired or bound to someone else. */
export function consumeAttempt(state: string, binding: AttemptBinding, now = Date.now()): AuthorizeAttempt | null {
  const a = attempts.get(state);
  if (!a) return null;
  attempts.delete(state);
  if (a.expiresAt <= now) return null;
  const matches =
    a.user === binding.user &&
    sameHash(a.sessionHash, sha256(binding.sessionToken)) &&
    sameHash(a.bindingHash, sha256(binding.browserBinding));
  return matches ? a : null;
}

/**
 * The origin the Authorize redirect URI is built from: ARGUS_PUBLIC_ORIGIN when set
 * (request headers ignored), else the request's own origin (legacy installs).
 */
export function authorizeOrigin(req: Request): string {
  const configured = getEnv().ARGUS_PUBLIC_ORIGIN;
  if (!configured) return getPublicOrigin(req);
  try {
    return canonicalOrigin(configured);
  } catch (err) {
    throw new ValidationError(err instanceof Error ? err.message : String(err));
  }
}

/** Which way Microsoft 365 setup signs the admin in (ARGUS_M365_SETUP_FLOW). */
export function setupFlow(): "auto" | "device-code" | "auth-code" {
  return getEnv().ARGUS_M365_SETUP_FLOW;
}

/**
 * Start an attempt for this request's admin and browser: returns the Entra URL to open
 * and `attach`, which puts the browser-binding cookie on the response.
 */
export function beginAuthorize(
  req: Request,
  opts: { tenantId: string; clientId: string; purpose: AttemptPurpose; scope?: string },
): { url: string; redirectUri: string; attach: <R extends NextResponse>(res: R) => R } {
  const origin = authorizeOrigin(req);
  const scope = opts.scope ?? DELEGATED_ADMIN_SCOPES.join(" ");
  const a = startAttempt({
    tenantId: opts.tenantId,
    clientId: opts.clientId,
    origin,
    user: req.headers.get(USER_HEADER) ?? "",
    sessionToken: readCookie(req.headers.get("cookie"), SESSION_COOKIE) ?? "",
    purpose: opts.purpose,
    scope,
  });
  return {
    url: buildAdminAuthorizeUrl(opts.tenantId, opts.clientId, a.redirectUri, a.state, a.challenge, scope),
    redirectUri: a.redirectUri,
    attach: (res) => {
      res.cookies.set(OAUTH_BINDING_COOKIE, a.browserBinding, {
        httpOnly: true,
        secure: origin.startsWith("https://"),
        sameSite: "lax",
        path: AUTHORIZE_CALLBACK_PATH,
        maxAge: ATTEMPT_TTL_MS / 1000,
      });
      return res;
    },
  };
}

/** Test helper. */
export function clearAttempts(): void {
  attempts.clear();
}
