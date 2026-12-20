import { NextResponse } from "next/server";
import { exchangeCodeForToken, appendAndGrant, redactSecrets } from "@/services/graph/admin-authorize";
import { authorizeOrigin, consumeAttempt, type AuthorizeAttempt } from "@/services/graph/authorize-attempts";
import { completeDeployLogin, failDeployLogin } from "@/services/graph/provisioner";
import { completeAutomationDeployLogin, failAutomationDeployLogin } from "@/services/graph/automation-provisioner";
import { SESSION_COOKIE, USER_HEADER, readCookie } from "@/lib/auth/access";
import { requiredScopes, testConnection } from "@/services/graph/connection-test";
import { vaultService } from "@/services/vault/vault";
import { auditDao } from "@/db/dao/audit";
import { AUTHORIZE_CALLBACK_PATH, OAUTH_BINDING_COOKIE } from "@/lib/graph-consent";
import { getPublicOrigin } from "@/lib/request-origin";
import { newNonce } from "@/lib/csp";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string }> };

function sameApp(a: AuthorizeAttempt): boolean {
  return vaultService.get("tenantId") === a.tenantId && vaultService.get("clientId") === a.clientId;
}

function popupBridgeHtml(origin: string, payload: Record<string, string | undefined>, fallbackUrl: string): NextResponse {
  const safePayload = JSON.stringify({ type: "argus-oauth-complete", ...payload });
  const safeUrl = JSON.stringify(fallbackUrl);
  // Its own policy: only this one inline script (by nonce) may run on the page.
  const nonce = newNonce();
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Argus Authorization</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#111;color:#eee">
<p>Authorization finished. Returning to Argus…</p>
<script nonce="${nonce}">
(function(){
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(${safePayload}, ${JSON.stringify(origin)});
      window.close();
      return;
    }
  } catch (e) {}
  window.location.replace(${safeUrl});
})();
</script>
<noscript><a href="${fallbackUrl.replace(/"/g, "&quot;")}">Continue to Argus</a></noscript>
</body></html>`;
  return new NextResponse(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

/**
 * GET /api/integrations/:provider/authorize/callback — the OAuth redirect target.
 * Validates CSRF state, exchanges the code for the admin's delegated token, then
 * declares + grants Argus's application permissions and persists verified status.
 */
export async function GET(req: Request, { params }: Ctx) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");
  const cookie = req.headers.get("cookie");
  // Consume first, whatever happens next: a state is good for one callback only.
  const attempt = state
    ? consumeAttempt(state, {
        user: req.headers.get(USER_HEADER) ?? "",
        sessionToken: readCookie(cookie, SESSION_COOKIE) ?? "",
        browserBinding: readCookie(cookie, OAUTH_BINDING_COOKIE) ?? "",
      })
    : null;
  const scrub = (text: string) => redactSecrets(text, [code, state, attempt?.verifier]);

  let origin = attempt?.origin;
  if (!origin) {
    try {
      origin = authorizeOrigin(req);
    } catch {
      origin = getPublicOrigin(req);
    }
  }
  const back = (payload: Record<string, string | undefined>) => {
    const qs = new URLSearchParams(
      Object.entries(payload).filter((e): e is [string, string] => typeof e[1] === "string"),
    ).toString();
    const res = popupBridgeHtml(origin, payload, `${origin}/settings/integrations?${qs}`);
    res.cookies.set(OAUTH_BINDING_COOKIE, "", { path: AUTHORIZE_CALLBACK_PATH, maxAge: 0 });
    return res;
  };

  /** Setup sign-in (Device Code replacement): hand the token to the deploy session, never to the browser. */
  const completeDeploy = async (
    a: AuthorizeAttempt,
    session: { complete: (token: string) => Promise<unknown>; fail: (reason: string) => void },
  ) => {
    const done = (payload: Record<string, string | undefined>) => back({ deploy: "ok", ...payload });
    const failed = (reason: string) => {
      session.fail(reason);
      return done({ deploy: "err", reason });
    };
    if (oauthError) return failed(scrub(url.searchParams.get("error_description") ?? oauthError));
    if (!code) return failed("Microsoft returned no authorization code.");
    if (!sameApp(a)) return failed("Tenant or client changed during sign-in. Start again.");
    try {
      // Certificate only: no client-secret fallback on the new setup path.
      const token = await exchangeCodeForToken({
        tenantId: a.tenantId,
        clientId: a.clientId,
        privateKeyPem: vaultService.get("clientPrivateKey"),
        x5t: vaultService.get("certThumbprintX5t"),
        code,
        redirectUri: a.redirectUri,
        codeVerifier: a.verifier,
        scope: a.scope,
      });
      await session.complete(token);
      return done({});
    } catch (err) {
      return failed(scrub(err instanceof Error ? err.message : String(err)));
    }
  };

  try {
    const { provider } = await params;
    if (provider !== "microsoft365") return back({ authorized: "err", reason: "provider" });
    if (!attempt) return back({ authorized: "err", reason: "state" });
    const purpose = attempt.purpose;
    if (purpose.kind === "deploy") {
      return await completeDeploy(attempt, {
        complete: (token) => completeDeployLogin(purpose.sessionId, token),
        fail: (reason) => failDeployLogin(purpose.sessionId, reason),
      });
    }
    if (purpose.kind === "dedicated-deploy") {
      return await completeDeploy(attempt, {
        complete: (token) => completeAutomationDeployLogin(purpose.sessionId, token),
        fail: (reason) => failAutomationDeployLogin(purpose.sessionId, reason),
      });
    }
    if (oauthError) return back({ authorized: "err", reason: scrub(url.searchParams.get("error_description") ?? oauthError) });
    if (!code) return back({ authorized: "err", reason: "state" });

    // The app must still be the one the attempt was started for.
    if (!sameApp(attempt)) {
      return back({ authorized: "err", reason: "Tenant or client changed during sign-in. Start Authorize again." });
    }

    const token = await exchangeCodeForToken({
      tenantId: attempt.tenantId,
      clientId: attempt.clientId,
      clientSecret: vaultService.get("clientSecret"),
      privateKeyPem: vaultService.get("clientPrivateKey"),
      x5t: vaultService.get("certThumbprintX5t"),
      code,
      redirectUri: attempt.redirectUri,
      codeVerifier: attempt.verifier,
    });
    const result = await appendAndGrant(token, attempt.clientId, requiredScopes(), {});

    auditDao.record({
      action: "admin_authorize",
      provider: "microsoft365",
      outcome: result.stillMissing.length === 0 ? "success" : "partial",
      detail: { declared: result.declared, granted: result.granted, stillMissing: result.stillMissing },
    });

    // Persist connected status + discovered tenant details before returning to UI.
    await testConnection().catch(() => {});

    return back(
      result.stillMissing.length === 0
        ? { authorized: "ok" }
        : { authorized: "ok", partial: result.stillMissing.join(",") },
    );
  } catch (err) {
    const message = scrub(err instanceof Error ? err.message : String(err));
    auditDao.record({ action: "admin_authorize", provider: "microsoft365", outcome: "error", detail: { error: message } });
    return back({ authorized: "err", reason: message });
  }
}
