import { buildAdminAuthorizeUrl, AUTHORIZE_CALLBACK_PATH, OAUTH_BINDING_COOKIE } from "@/lib/graph-consent";
import { SESSION_COOKIE, USER_HEADER, readCookie } from "@/lib/auth/access";
import { authorizeOrigin, startAttempt, ATTEMPT_TTL_MS } from "@/services/graph/authorize-attempts";
import { vaultService } from "@/services/vault/vault";
import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string }> };

/**
 * POST /api/integrations/:provider/authorize — start the delegated admin Authorize
 * round-trip (authorization code + PKCE). Stores the attempt server side, bound to
 * this user, session and browser, and returns the Entra URL for the popup plus the
 * exact redirect URI that must be registered on the app once.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { provider } = await params;
    if (provider !== "microsoft365") throw new ValidationError("Authorize is only supported for microsoft365");
    const tenantId = vaultService.get("tenantId");
    const clientId = vaultService.get("clientId");
    if (!tenantId || !clientId) throw new ValidationError("Save Tenant ID and Client ID first.");

    const origin = authorizeOrigin(req);
    const attempt = startAttempt({
      tenantId,
      clientId,
      origin,
      user: req.headers.get(USER_HEADER) ?? "",
      sessionToken: readCookie(req.headers.get("cookie"), SESSION_COOKIE) ?? "",
    });

    const url = buildAdminAuthorizeUrl(tenantId, clientId, attempt.redirectUri, attempt.state, attempt.challenge);
    const res = ok({ url, redirectUri: attempt.redirectUri });
    res.cookies.set(OAUTH_BINDING_COOKIE, attempt.browserBinding, {
      httpOnly: true,
      secure: origin.startsWith("https://"),
      sameSite: "lax",
      path: AUTHORIZE_CALLBACK_PATH,
      maxAge: ATTEMPT_TTL_MS / 1000,
    });

    return res;
  } catch (err) {
    return fail(err);
  }
}
