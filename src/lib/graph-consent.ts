/**
 * Pure helpers for the Microsoft Graph admin-consent / permission-grant flow.
 * Kept DOM- and server-free so they can be shared by the client Settings page,
 * the server grant service, and unit tests without bundling server code.
 */

/**
 * The two scopes that must be admin-consented on the Argus app before the
 * programmatic grant (D2) can run. Until both are present, the one-click grant
 * has nothing to authenticate with and the Graph calls 403.
 */
export const BOOTSTRAP_SCOPES = ["Application.ReadWrite.All", "AppRoleAssignment.ReadWrite.All"] as const;

/** Result of parsing the admin-consent redirect return (`/settings/integrations?…`). */
export interface AdminConsentReturn {
  status: "success" | "error" | "none";
  tenant?: string;
  error?: string;
  errorDescription?: string;
}

/**
 * Parse Microsoft's admin-consent redirect query params. Microsoft returns either
 * `?admin_consent=True&tenant=<id>` on success, or `?error=…&error_description=…`
 * on failure; anything else is "none" (a normal page visit).
 */
export function parseAdminConsentReturn(params: URLSearchParams): AdminConsentReturn {
  const error = params.get("error");
  if (error) {
    return { status: "error", error, errorDescription: params.get("error_description") ?? undefined };
  }
  const consent = params.get("admin_consent");
  if (consent && consent.toLowerCase() === "true") {
    return { status: "success", tenant: params.get("tenant") ?? undefined };
  }
  return { status: "none" };
}

/** What the consent banner says after Microsoft sends the admin back. */
export interface ConsentOutcome {
  ok: boolean;
  text: string;
  /** Test the permissions again: something was granted. */
  recheck: boolean;
  /** Came back from the admin consent page, so the one-click grant can run. */
  adminConsent: boolean;
}

/** Result of "Authorize": from the popup's message, or from the page's query string. */
export function authorizeOutcome(r: { authorized?: string | null; partial?: string | null; reason?: string | null }): ConsentOutcome {
  if (r.authorized !== "ok") {
    return { ok: false, text: `Authorize failed: ${r.reason ?? "unknown error"}`, recheck: false, adminConsent: false };
  }
  return {
    ok: !r.partial,
    text: r.partial
      ? `Authorized, but still missing: ${r.partial}.`
      : "Authorized — permissions appended + granted. Re-testing…",
    recheck: true,
    adminConsent: false,
  };
}

/** Outcome in this page's query string (sign-in without a popup), or null on a normal visit. */
export function consentReturnOutcome(params: URLSearchParams): ConsentOutcome | null {
  const authorized = params.get("authorized");
  if (authorized) return authorizeOutcome({ authorized, partial: params.get("partial"), reason: params.get("reason") });
  const ret = parseAdminConsentReturn(params);
  if (ret.status === "none") return null;
  if (ret.status === "error") {
    return { ok: false, text: `Admin consent failed: ${ret.errorDescription ?? ret.error}`, recheck: false, adminConsent: false };
  }
  return {
    ok: true,
    text: `Admin consent authorized${ret.tenant ? ` for tenant ${ret.tenant}` : ""}. Re-testing…`,
    recheck: true,
    adminConsent: true,
  };
}

/** Whether both bootstrap scopes are present in the granted set, so D2 can run. */
export function hasBootstrapScopes(granted: string[]): boolean {
  const g = new Set(granted);
  return BOOTSTRAP_SCOPES.every((s) => g.has(s));
}

/**
 * Whether an appRoleAssignment POST error means the role is ALREADY assigned —
 * which is success for our purposes (idempotent grant). Graph returns `409` or a
 * `400` whose message says the assignment already exists. Pure.
 */
export function isAlreadyAssignedError(status: number | undefined, message?: string): boolean {
  if (status === 409) return true;
  if (status === 400 && message) return /already\s*exists?|already\s*assigned/i.test(message);
  return false;
}

/** Microsoft Graph's well-known application id (the resource we grant roles on). */
export const GRAPH_RESOURCE_APP_ID = "00000003-0000-0000-c000-000000000000";

/** The delegated scopes an admin consents so Argus can append + grant its own app permissions. */
export const DELEGATED_ADMIN_SCOPES = [
  "offline_access",
  "openid",
  "https://graph.microsoft.com/Application.ReadWrite.All",
  "https://graph.microsoft.com/AppRoleAssignment.ReadWrite.All",
] as const;

/** Path of the OAuth callback the Authorize flow redirects to (must be registered on the app). */
export const AUTHORIZE_CALLBACK_PATH = "/api/integrations/microsoft365/authorize/callback";

/** Short-lived httpOnly cookie that ties the authorize round-trip to the browser that started it. */
export const OAUTH_BINDING_COOKIE = "argus_oauth_bind";

/**
 * Build the delegated admin authorization-code URL. The admin signs in and consents
 * the delegated write scopes (dynamic consent — no pre-declaration needed); Argus then
 * uses that session to append + grant its application permissions. Pure.
 */
export function buildAdminAuthorizeUrl(
  tenantId: string,
  clientId: string,
  redirectUri: string,
  state: string,
  codeChallenge: string,
  scope: string = DELEGATED_ADMIN_SCOPES.join(" "),
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    response_mode: "query",
    redirect_uri: redirectUri,
    scope,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "consent",
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${params.toString()}`;
}

/**
 * Build a copy-paste Microsoft Graph PowerShell snippet that, run once by a Global
 * Admin in their OWN delegated session, **declares** the required application
 * permissions on the app registration (so the portal lists them) **and grants**
 * them via app-role assignments. Resolves scope names against the live Graph SP
 * (no hardcoded GUIDs); idempotent. Pure string builder.
 */
export function buildConsentSetupSnippet(
  clientId: string,
  scopes: string[],
  companion?: { appId: string; scopes: string[] },
): string {
  const id = clientId || "<your-app-client-id>";
  const quote = (list: string[]) => list.map((s) => `"${s}"`).join(", ");
  const list = scopes.length ? quote(scopes) : '"Mail.Send"';
  // A Microsoft first-party SP the app works through (e.g. UTCM): create it if missing, grant its read scopes.
  const companionLines = companion?.scopes.length
    ? [
        "# Microsoft's own service principal this app works through: create it if missing, then grant its read scopes",
        `$companionAppId = "${companion.appId}"`,
        `$companionScopes = @(${quote(companion.scopes)})`,
        '$companion = Get-MgServicePrincipal -Filter "appId eq \'$companionAppId\'"',
        "if (-not $companion) { $companion = New-MgServicePrincipal -AppId $companionAppId }",
        "foreach ($s in $companionScopes) {",
        '  $role = $graph.AppRoles | Where-Object { $_.Value -eq $s -and $_.AllowedMemberTypes -contains "Application" }',
        "  if ($role) { New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $companion.Id -PrincipalId $companion.Id -ResourceId $graph.Id -AppRoleId $role.Id -ErrorAction SilentlyContinue | Out-Null }",
        "}",
      ]
    : [];
  return [
    "# Argus — declare + grant Microsoft Graph application permissions (run once as a Global Admin)",
    'Connect-MgGraph -Scopes "Application.ReadWrite.All","AppRoleAssignment.ReadWrite.All"',
    `$clientId = "${id}"`,
    `$scopes = @(${list})`,
    `$graph = Get-MgServicePrincipal -Filter "appId eq '${GRAPH_RESOURCE_APP_ID}'"`,
    '$sp    = Get-MgServicePrincipal -Filter "appId eq '+"'$clientId'"+'"',
    '$appReg = Get-MgApplication -Filter "appId eq '+"'$clientId'"+'"',
    "$roleIds = @()",
    "foreach ($s in $scopes) {",
    '  $role = $graph.AppRoles | Where-Object { $_.Value -eq $s -and $_.AllowedMemberTypes -contains "Application" }',
    "  if ($role) {",
    "    $roleIds += $role.Id",
    "    New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $sp.Id -PrincipalId $sp.Id -ResourceId $graph.Id -AppRoleId $role.Id -ErrorAction SilentlyContinue | Out-Null",
    "  }",
    "}",
    "# Declare the roles on the app registration so the portal lists them",
    "$access = $roleIds | ForEach-Object { @{ Id = $_; Type = 'Role' } }",
    "$rra = @{ ResourceAppId = $graph.AppId; ResourceAccess = @($access) }",
    "Update-MgApplication -ApplicationId $appReg.Id -RequiredResourceAccess @($rra)",
    ...companionLines,
    'Write-Host "Done — permissions declared + granted. Return to Argus and click Re-validate."',
  ].join("\n");
}
