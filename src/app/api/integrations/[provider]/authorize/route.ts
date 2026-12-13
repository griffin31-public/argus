import { beginAuthorize } from "@/services/graph/authorize-attempts";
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

    const attempt = beginAuthorize(req, { tenantId, clientId, purpose: { kind: "admin-authorize" } });
    return attempt.attach(ok({ url: attempt.url, redirectUri: attempt.redirectUri }));
  } catch (err) {
    return fail(err);
  }
}
