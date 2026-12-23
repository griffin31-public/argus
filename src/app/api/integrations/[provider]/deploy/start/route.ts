import { z } from "zod";
import { authCodeDeployScopes, failDeployLogin, startDeploySession, setDeployAuthorizeUrl } from "@/services/graph/provisioner";
import { beginAuthorize, type AttemptPurpose } from "@/services/graph/authorize-attempts";
import { vaultService } from "@/services/vault/vault";
import {
  authCodeDeployScopesFor,
  failAutomationDeployLogin,
  startAutomationDeploySession,
  setAutomationDeployAuthorizeUrl,
} from "@/services/graph/automation-provisioner";
import { dedicatedApp, isSharedApp } from "@/services/graph/dedicated-apps";
import { UTCM_OPT_IN_ROLES } from "@/services/graph/drift-client";
import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  mode: z.enum(["create", "upgrade", "scope", "role"]).default("create"),
  appName: z.string().min(1).max(80).optional(),
  mailbox: z.string().email().optional().or(z.literal("")),
  mailboxMode: z.enum(["existing", "create"]).default("existing"),
  includeDrift: z.boolean().default(false),
  // Omitted: "all" for a new app, "active" for an upgrade (see defaultScopeMode).
  scopeMode: z.enum(["all", "active"]).optional(),
  // Mode "role" only: opt-in roles for Microsoft's UTCM service principal, e.g. Compliance Administrator.
  utcmExtraRoles: z.array(z.enum(UTCM_OPT_IN_ROLES)).max(UTCM_OPT_IN_ROLES.length).optional(),
});

type Ctx = { params: Promise<{ provider: string }> };

/** POST /api/integrations/:provider/deploy/start — begin one-click Azure deployment. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { provider } = await params;
    const raw = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid deployment parameters");
    }

    const app = dedicatedApp(provider);
    if (app) {
      // On the Reporting app there is nothing to deploy, but a pack can still need an extra role.
      if (isSharedApp(app) && parsed.data.mode !== "role") throw new ValidationError("Drift Monitoring is already configured to run on the Reporting app.");
      // The sender-mailbox limit is a Reporting app setting only.
      if (parsed.data.mode === "scope") throw new ValidationError("The sender-mailbox limit applies to the Reporting app");
      if (parsed.data.mode !== "role" && parsed.data.utcmExtraRoles?.length) {
        throw new ValidationError("Give an extra role on its own, from the drift pack that needs it");
      }
      const session = await startAutomationDeploySession({
        app,
        mode: parsed.data.mode,
        appName: parsed.data.appName,
        scopeMode: parsed.data.scopeMode,
        extraCompanionRoles: app.companionSp ? parsed.data.utcmExtraRoles : undefined,
        req,
      });
      if (session.authFlow !== "auth-code") return ok(session);
      return withSignIn(req, session, { kind: "dedicated-deploy", sessionId: session.id }, authCodeDeployScopesFor(app), () =>
        failAutomationDeployLogin(session.id, "Could not start the Microsoft sign-in."),
      );
    }

    if (provider !== "microsoft365") {
      throw new ValidationError(
        "One-click deployment is only supported for microsoft365 and the dedicated Microsoft 365 apps",
      );
    }

    if (parsed.data.mode === "role") throw new ValidationError("Only Drift Monitoring can give an extra role");
    const session = await startDeploySession({
      mode: parsed.data.mode,
      appName: parsed.data.appName,
      mailbox: parsed.data.mailbox || undefined,
      mailboxMode: parsed.data.mailboxMode,
      includeDrift: parsed.data.includeDrift,
      req,
    });
    if (session.authFlow !== "auth-code") return ok(session);
    return withSignIn(req, session, { kind: "deploy", sessionId: session.id }, authCodeDeployScopes(parsed.data.mode), () =>
      failDeployLogin(session.id, "Could not start the Microsoft sign-in."),
    );
  } catch (err) {
    return fail(err);
  }
}

/**
 * Authorization Code: the admin signs in through Argus's own (Reporting) app and the
 * callback completes this session. The URL is single use and bound to this browser.
 */
function withSignIn<T extends { id: string }>(
  req: Request,
  session: T,
  purpose: AttemptPurpose,
  scope: string,
  onError: () => void,
) {
  try {
    const attempt = beginAuthorize(req, {
      tenantId: vaultService.get("tenantId") ?? "",
      clientId: vaultService.get("clientId") ?? "",
      purpose,
      scope,
    });
    if (purpose.kind === "deploy") setDeployAuthorizeUrl(session.id, attempt.url);
    else if (purpose.kind === "dedicated-deploy") setAutomationDeployAuthorizeUrl(session.id, attempt.url);
    return attempt.attach(ok({ ...session, authorizeUrl: attempt.url }));
  } catch (err) {
    onError();
    throw err;
  }
}
