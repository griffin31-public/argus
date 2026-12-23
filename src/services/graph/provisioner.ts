import { hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { clearTokenCache } from "./auth";
import { resetGraphClient } from "./client";
import { generateSelfSignedCert, type GeneratedCert } from "./cert";
import { buildSharedMailboxScript } from "./mailboxes";
import { requiredScopes, testConnection } from "./connection-test";
import { mapScopesToRoleIds, buildRequiredResourceAccess, GRAPH_APP_ID } from "./permissions-grant";
import { auditDao } from "@/db/dao/audit";
import { settingsDao } from "@/db/dao/settings";
import { provisionSharedMailboxViaExo } from "./exchange-admin";
import { AUTHORIZE_CALLBACK_PATH } from "@/lib/graph-consent";
import { GraphApiError, NotFoundError, VaultError, ValidationError } from "@/lib/errors";
import { applySenderScope, graphBetaCall, type SenderScopeResult } from "./sender-scope";
import { configuredSenders } from "@/services/bounce/watcher";
import { integrationsDao } from "@/db/dao/integrations";
import { setupFlow, authorizeOrigin } from "./authorize-attempts";
import { driftOnReportingApp, requiredDriftScopes, utcmCompanionSp } from "./drift-client";
import { ensureServicePrincipal, grantAppRoles, graphReq, GraphStepError, mustGraphReq, provisionCompanionSp } from "./provision-helpers";

// Microsoft's well-known first-party public client ID (Microsoft Graph Command Line Tools)
// used for one-time delegated Device Code sign-in to provision Argus's own app registration.
const AZURE_PUBLIC_CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e";
/** Delegated scopes for the one-time Device Code sign-in. */
export function deployScopes(): string {
  return [
    "Application.ReadWrite.All",
    "AppRoleAssignment.ReadWrite.All",
    "RoleManagement.ReadWrite.Directory",
    // Exchange RBAC for Applications: limits Argus to its sender mailbox(es). Delegated, deploy only.
    "RoleManagement.ReadWrite.Exchange",
    "Organization.Read.All",
    "User.Read.All",
    "Directory.Read.All",
    "offline_access",
  ].join(" ");
}

/**
 * Delegated scopes for the Authorization Code sign-in, per mode. The mail limit only
 * reads the service principal and mailboxes and writes Exchange role assignments.
 * Other modes: the Device Code set without a refresh token (narrowed in Phase 2).
 */
export function authCodeDeployScopes(mode: "create" | "upgrade" | "scope"): string {
  if (mode === "scope") return ["Application.Read.All", "User.Read.All", "RoleManagement.ReadWrite.Exchange"].join(" ");
  return deployScopes()
    .split(" ")
    .filter((s) => s !== "offline_access")
    .join(" ");
}

/** Sign-in window for an Authorization Code deploy (matches the attempt lifetime). */
const AUTH_CODE_LOGIN_MS = 10 * 60_000;

const SESSION_TTL_MS = 15 * 60_000;

export type DeployStepId =
  | "login"
  | "tenant"
  | "cert"
  | "app"
  | "sp"
  | "grants"
  | "companion"
  | "mailbox"
  | "vault"
  | "mailscope";
export type DeployStepStatus = "pending" | "running" | "done" | "error";

export interface DeployStep {
  id: DeployStepId;
  label: string;
  status: DeployStepStatus;
  detail?: string;
  correlationId?: string;
}

export interface DeployResult {
  tenantId: string;
  tenantDisplayName: string;
  primaryDomain?: string;
  clientId: string;
  appDisplayName: string;
  certThumbprint: string;
  certExpiresAt: string;
  mailbox: string;
  mailboxMode: "existing" | "create";
  mailboxExists: boolean;
  mailboxCreated: boolean;
  mailboxNote?: string;
  dedicatedMailboxAddress: string;
  dedicatedMailboxExists: boolean;
  sharedMailboxScript?: string;
  grantedCount: number;
  missingScopes: string[];
  candidateMailboxes: Array<{ displayName: string; address: string }>;
}

export interface DeploySessionSnapshot {
  id: string;
  mode: "create" | "upgrade" | "scope";
  phase: "awaiting_login" | "running" | "succeeded" | "failed";
  /** How the admin signs in for this session (ARGUS_M365_SETUP_FLOW at start). */
  authFlow: "device-code" | "auth-code";
  steps: DeployStep[];
  /** Safe browser URL used to resume the pending sign-in after a reload. */
  authorizeUrl?: string;
  deviceCode?: {
    userCode: string;
    verificationUri: string;
    expiresAt: string;
    intervalSec: number;
  };
  result?: DeployResult;
  error?: string;
  correlationId?: string;
}

interface InternalDeploySession extends DeploySessionSnapshot {
  appName: string;
  mailbox?: string;
  mailboxMode: "existing" | "create";
  redirectUri: string;
  deviceCodeSecret: string;
  createdAtMs: number;
  expiresAtMs: number;
  lastPollMs: number;
  pipelineStarted?: boolean;
  /** Opt-in during first-run setup: include Drift Monitoring (UTCM) on the Reporting app. */
  includeDrift: boolean;
  /**
   * First-time setup with an app the operator already created (Authorization Code):
   * keep its certificate and app, grant and finish setup instead of creating a second app.
   */
  adopt?: boolean;
}

export interface ProvisionerDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  testConnection?: typeof testConnection;
  waitForPipeline?: boolean;
}

const g = globalThis as unknown as { __argusDeploySessions?: Map<string, InternalDeploySession> };
function store(): Map<string, InternalDeploySession> {
  if (!g.__argusDeploySessions) g.__argusDeploySessions = new Map();
  const now = Date.now();
  for (const [k, s] of g.__argusDeploySessions.entries()) {
    if (now - s.createdAtMs > SESSION_TTL_MS) g.__argusDeploySessions.delete(k);
  }
  return g.__argusDeploySessions;
}

function initialSteps(mode: "create" | "upgrade" | "scope", includeDrift = false): DeployStep[] {
  if (mode === "scope") {
    return [
      { id: "login", label: "Sign in to Microsoft 365", status: "running", detail: "Waiting for device code authentication" },
      { id: "mailscope", label: "Limit Argus to its sender mailbox", status: "pending" },
    ];
  }
  const steps: DeployStep[] = [
    { id: "login", label: "Sign in to Microsoft 365", status: "running", detail: "Waiting for device code authentication" },
    { id: "tenant", label: "Discover tenant & mailboxes", status: "pending" },
    { id: "cert", label: "Generate X.509 certificate locally", status: "pending" },
    { id: "app", label: mode === "upgrade" ? "Attach certificate to existing App Registration" : "Create Entra ID App Registration", status: "pending" },
    { id: "sp", label: "Provision Enterprise Service Principal", status: "pending" },
    { id: "grants", label: "Grant Microsoft Graph permissions", status: "pending" },
  ];
  if (includeDrift) {
    steps.push({ id: "companion", label: "Configure Microsoft UTCM service principal", status: "pending" });
  }
  steps.push(
    { id: "mailbox", label: "Create & configure sender mailbox", status: "pending" },
    { id: "vault", label: "Store encrypted keys & verify connection", status: "pending" },
    { id: "mailscope", label: "Limit Argus to its sender mailbox", status: "pending" },
  );
  return steps;
}

function setStep(s: InternalDeploySession, id: DeployStepId, patch: Partial<DeployStep>) {
  const step = s.steps.find((x) => x.id === id);
  if (step) Object.assign(step, patch);
}

function toSnapshot(s: InternalDeploySession): DeploySessionSnapshot {
  return {
    id: s.id,
    mode: s.mode,
    phase: s.phase,
    authFlow: s.authFlow,
    steps: s.steps.map((x) => ({ ...x })),
    ...(s.phase === "awaiting_login" && s.authorizeUrl ? { authorizeUrl: s.authorizeUrl } : {}),
    ...(s.deviceCode ? { deviceCode: { ...s.deviceCode } } : {}),
    ...(s.result ? { result: { ...s.result } } : {}),
    ...(s.error ? { error: s.error } : {}),
    ...(s.correlationId ? { correlationId: s.correlationId } : {}),
  };
}

function certificateExpired(): boolean {
  const expiresAt = vaultService.get("certExpiresAt");
  return Boolean(expiresAt) && Date.parse(expiresAt!) <= Date.now();
}

export async function startDeploySession(
  opts: {
    mode?: "create" | "upgrade" | "scope";
    appName?: string;
    mailbox?: string;
    mailboxMode?: "existing" | "create";
    includeDrift?: boolean;
    origin?: string;
    req?: Request;
  },
  deps: ProvisionerDeps = {},
): Promise<DeploySessionSnapshot> {
  if (!hasMasterKey()) {
    throw new VaultError("ARGUS_MASTER_KEY must be set before deploying to Microsoft 365");
  }
  const mode = opts.mode ?? "create";
  if (mode === "scope" && !vaultService.get("clientId")) {
    throw new ValidationError("Connect Microsoft 365 first: Argus has no app to limit yet");
  }
  if (mode === "upgrade" && !vaultService.get("clientId")) {
    throw new ValidationError("No existing Client ID in vault to upgrade");
  }

  const origin = opts.origin ?? (opts.req ? authorizeOrigin(opts.req) : "http://localhost:8100");
  const redirectUri = `${origin}${AUTHORIZE_CALLBACK_PATH}`;
  const appName = opts.appName?.trim() || "Argus M365";
  const includeDrift = Boolean(opts.includeDrift) && mode !== "scope";
  const flow = setupFlow();
  const firstApp = mode === "create" && !vaultService.get("tenantId") && !vaultService.get("clientId");
  // An update keeps the sender the admin chose; without it the deploy would pick or create one.
  const mailbox = opts.mailbox?.trim() || (mode === "upgrade" ? vaultService.get("mailbox")?.trim() : undefined) || undefined;
  // Microsoft refuses a sign-in through an app whose certificate expired, so renewing it needs a device code.
  const renewsExpired = mode === "upgrade" && certificateExpired();
  if (flow === "auth-code" || (flow === "auto" && !firstApp && !renewsExpired)) {
    return startAuthCodeSession({ mode, appName, mailbox, mailboxMode: opts.mailboxMode, includeDrift, redirectUri });
  }
  const f = deps.fetch ?? fetch;

  let res: Response;
  try {
    res = await f("https://login.microsoftonline.com/organizations/oauth2/v2.0/devicecode", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: AZURE_PUBLIC_CLIENT_ID,
        scope: deployScopes(),
      }),
    });
  } catch (err) {
    throw new GraphApiError(
      "Could not reach Microsoft login (login.microsoftonline.com). Check the server's internet connection and DNS settings.",
      { cause: err },
    );
  }
  const body = (await res.json().catch(() => ({}))) as {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    error_description?: string;
    correlation_id?: string;
  };
  if (!res.ok || !body.device_code || !body.user_code || !body.verification_uri) {
    throw new ValidationError(
      body.error_description ?? `Failed to start Microsoft device login (HTTP ${res.status})`,
    );
  }

  const now = Date.now();
  const expiresIn = body.expires_in ?? 900;
  const intervalSec = body.interval ?? 5;
  const session: InternalDeploySession = {
    id: crypto.randomUUID(),
    mode,
    phase: "awaiting_login",
    authFlow: "device-code",
    steps: initialSteps(mode, includeDrift),
    deviceCode: {
      userCode: body.user_code,
      verificationUri: body.verification_uri,
      expiresAt: new Date(now + expiresIn * 1000).toISOString(),
      intervalSec,
    },
    appName,
    mailbox,
    mailboxMode: opts.mailboxMode ?? "existing",
    includeDrift,
    redirectUri,
    deviceCodeSecret: body.device_code,
    createdAtMs: now,
    expiresAtMs: now + expiresIn * 1000,
    lastPollMs: 0,
  };
  store().set(session.id, session);
  return toSnapshot(session);
}

/**
 * Authorization Code variant: no Microsoft call here. The route starts a bound PKCE
 * attempt for this session; the callback hands the admin's token to
 * completeDeployLogin(). Only modes that reuse Argus's own app (and its certificate)
 * are supported; anything else is refused, never switched to Device Code.
 */
function startAuthCodeSession(opts: {
  mode: "create" | "upgrade" | "scope";
  appName: string;
  mailbox?: string;
  mailboxMode?: "existing" | "create";
  includeDrift: boolean;
  redirectUri: string;
}): DeploySessionSnapshot {
  if (!vaultService.get("tenantId") || !vaultService.get("clientId")) {
    throw new ValidationError(
      opts.mode === "create"
        ? "First create Argus's app in Entra ID: generate the certificate, run the setup script, then save the Tenant ID and Client ID it prints."
        : "Connect Microsoft 365 first: Authorization Code sign-in uses Argus's own app",
    );
  }
  if (!vaultService.get("clientPrivateKey") || !vaultService.get("certThumbprintX5t")) {
    throw new ValidationError(
      "Authorization Code sign-in needs Argus's app certificate, and this install only has a client secret. Add a certificate first.",
    );
  }
  const now = Date.now();
  const steps = initialSteps(opts.mode, opts.includeDrift);
  steps[0] = { ...steps[0], detail: "Waiting for Microsoft sign-in" };
  const session: InternalDeploySession = {
    id: crypto.randomUUID(),
    mode: opts.mode,
    phase: "awaiting_login",
    authFlow: "auth-code",
    steps,
    appName: opts.appName,
    mailbox: opts.mailbox?.trim() || undefined,
    mailboxMode: opts.mailboxMode ?? "existing",
    includeDrift: opts.includeDrift,
    redirectUri: opts.redirectUri,
    deviceCodeSecret: "",
    createdAtMs: now,
    expiresAtMs: now + AUTH_CODE_LOGIN_MS,
    lastPollMs: 0,
    adopt: opts.mode === "create",
  };
  store().set(session.id, session);
  return toSnapshot(session);
}

/** Retain only the public sign-in URL, never the PKCE verifier or access token. */
export function setDeployAuthorizeUrl(sessionId: string, url: string): void {
  const session = store().get(sessionId);
  if (session?.authFlow === "auth-code" && session.phase === "awaiting_login") session.authorizeUrl = url;
}

/** The Authorization Code callback verified the admin: run the pipeline with their token. */
export async function completeDeployLogin(
  sessionId: string,
  accessToken: string,
  deps: ProvisionerDeps = {},
): Promise<DeploySessionSnapshot> {
  const session = store().get(sessionId);
  if (!session) throw new NotFoundError(`Deploy session ${sessionId} not found`);
  if (session.authFlow !== "auth-code" || session.phase !== "awaiting_login" || session.pipelineStarted) {
    throw new ValidationError("This deployment is not waiting for a Microsoft sign-in");
  }
  if (Date.now() > session.expiresAtMs) {
    failDeployLogin(sessionId, "Microsoft sign-in took too long. Start again.");
    throw new ValidationError("Microsoft sign-in took too long. Start again.");
  }
  setStep(session, "login", { status: "done", detail: "Admin sign-in verified" });
  session.phase = "running";
  session.pipelineStarted = true;
  const p = runProvisioningPipeline(session, accessToken, deps);
  if (deps.waitForPipeline) await p;
  else void p;
  return toSnapshot(session);
}

/** The Authorization Code sign-in failed (denied, bad code, exchange error). */
export function failDeployLogin(sessionId: string, message: string): void {
  const session = store().get(sessionId);
  if (!session || session.phase !== "awaiting_login") return;
  session.phase = "failed";
  session.error = message;
  setStep(session, "login", { status: "error", detail: message });
}

/** The certificate already in the vault (adopt), shaped like a freshly generated one. */
function vaultCert(): GeneratedCert {
  const privateKeyPem = vaultService.get("clientPrivateKey");
  const x5t = vaultService.get("certThumbprintX5t");
  const certPem = vaultService.get("certPublicPem");
  if (!privateKeyPem || !x5t || !certPem) {
    throw new GraphStepError("Argus's app certificate is missing from the vault. Generate it again and re-run the setup script.");
  }
  const der = Buffer.from(certPem.replace(/-----[^-]+-----|\s/g, ""), "base64");
  return {
    privateKeyPem,
    certPem,
    certDerBase64: der.toString("base64"),
    thumbprintSha1Hex: vaultService.get("certThumbprint") ?? "",
    x5t,
    x5tS256: "",
    keyId: "",
    notBeforeIso: "",
    notAfterIso: vaultService.get("certExpiresAt") ?? "",
  };
}

/** Remember what was applied (shown on the Microsoft 365 page) and audit it. */
function saveMailScope(scope: SenderScopeResult): void {
  const cfg = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as Record<string, unknown>;
  integrationsDao.upsert("microsoft365", { config: { ...cfg, mailScope: { ...scope, appliedAt: new Date().toISOString() } } });
  auditDao.record({ action: "mail_scope_applied", provider: "microsoft365", outcome: "success", detail: { ...scope } });
}

async function runProvisioningPipeline(
  session: InternalDeploySession,
  accessToken: string,
  deps: ProvisionerDeps,
): Promise<void> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const probe = deps.testConnection ?? testConnection;
  const must = (path: string, init?: RequestInit) => mustGraphReq(f, accessToken, path, init);

  let activeStep: DeployStepId = "tenant";
  try {
    if (session.mode === "scope") {
      // Existing install or a changed sender: only (re)apply the sender-mailbox limit.
      activeStep = "mailscope";
      setStep(session, "mailscope", { status: "running" });
      const appId = vaultService.get("clientId") ?? "";
      const sp = await must(`/servicePrincipals?$filter=appId eq '${appId}'&$select=id`);
      const spId = (sp.json.value as Array<{ id: string }> | undefined)?.[0]?.id;
      if (!spId) throw new GraphStepError("Argus's app has no service principal in this tenant");
      const scope = await applySenderScope(graphBetaCall(accessToken, f), { spId, senders: configuredSenders() });
      saveMailScope(scope);
      setStep(session, "mailscope", { status: "done", detail: `Limited to ${scope.senders.join(", ")} (active within 2 hours)` });
      session.phase = "succeeded";
      return;
    }
    // 1. Discover tenant + signed-in admin + candidate mailboxes
    setStep(session, "tenant", { status: "running" });
    const orgRes = await must("/organization?$select=id,displayName,verifiedDomains");
    const org = (
      orgRes.json.value as
        | Array<{
            id: string;
            displayName?: string;
            verifiedDomains?: Array<{ name: string; isDefault?: boolean; isInitial?: boolean }>;
          }>
        | undefined
    )?.[0];
    if (!org?.id) throw new GraphStepError("Could not discover tenant from /organization", orgRes.correlationId);
    const primaryDomain =
      org.verifiedDomains?.find((d) => d.isDefault)?.name ?? org.verifiedDomains?.[0]?.name;
    const onmicrosoftDomain =
      org.verifiedDomains?.find((d) => d.isInitial)?.name ??
      org.verifiedDomains?.find((d) => d.name.toLowerCase().endsWith(".onmicrosoft.com"))?.name;

    if (session.authFlow === "auth-code" && org.id !== vaultService.get("tenantId")) {
      throw new GraphStepError(`Signed in to tenant ${org.id}, but Argus's app belongs to ${vaultService.get("tenantId")}`);
    }

    const meRes = await graphReq(f, accessToken, "/me?$select=id,displayName,mail,userPrincipalName");
    const me = meRes.json as { id?: string; displayName?: string; mail?: string; userPrincipalName?: string };
    const usersRes = await graphReq(f, accessToken, "/users?$select=displayName,mail,userPrincipalName&$top=20");
    const usersList = (usersRes.json.value as Array<{ displayName?: string; mail?: string; userPrincipalName?: string }> | undefined) ?? [];
    const candidateMailboxes = usersList
      .map((u) => {
        const address = (u.mail || u.userPrincipalName || "").trim();
        const upn = (u.userPrincipalName ?? "").trim();
        return {
          displayName: u.displayName ?? u.userPrincipalName ?? "",
          address,
          isExt: address.includes("#EXT#") || upn.includes("#EXT#"),
        };
      })
      .filter((u) => u.address.includes("@") && !u.isExt)
      .map(({ displayName, address }) => ({ displayName, address }));
    const meAddress = (me.mail || me.userPrincipalName || candidateMailboxes[0]?.address || "").trim();
    const suggestedDedicated = primaryDomain ? `argus@${primaryDomain}` : meAddress;
    let dedicatedMailboxExists = Boolean(
      suggestedDedicated &&
        candidateMailboxes.some((m) => m.address.toLowerCase() === suggestedDedicated.toLowerCase()),
    );
    setStep(session, "tenant", {
      status: "done",
      detail: `${org.displayName ?? org.id}${primaryDomain ? ` (${primaryDomain})` : ""}`,
    });

    // 2. Generate X.509 certificate locally
    activeStep = "cert";
    setStep(session, "cert", { status: "running" });
    const cert = session.adopt ? vaultCert() : generateSelfSignedCert({ commonName: session.appName });
    setStep(session, "cert", {
      status: "done",
      detail: `${session.adopt ? "Using the app's certificate · " : ""}SHA-1 ${cert.thumbprintSha1Hex.slice(0, 12)}… · expires ${cert.notAfterIso.slice(0, 10)}`,
    });

    // 3. Create or upgrade Entra App Registration
    activeStep = "app";
    setStep(session, "app", { status: "running" });
    const graphSpRes = await must(`/servicePrincipals?$filter=appId eq '${GRAPH_APP_ID}'&$select=id,appId,appRoles`);
    const graphSp = (graphSpRes.json.value as Array<{ id: string; appRoles?: Array<{ id: string; value: string }> }> | undefined)?.[0];
    if (!graphSp) throw new GraphStepError("Microsoft Graph service principal not found in tenant", graphSpRes.correlationId);

    const driftScopes = session.includeDrift ? await requiredDriftScopes() : [];
    const scopes = session.includeDrift
      ? [...new Set([...requiredScopes(), ...driftScopes])].sort()
      : requiredScopes();
    const roles = mapScopesToRoleIds(graphSp.appRoles ?? [], scopes);
    const keyCredential = {
      type: "AsymmetricX509Cert",
      usage: "Verify",
      key: cert.certDerBase64,
      displayName: `${session.appName} (${cert.notAfterIso.slice(0, 10)})`,
    };

    let appId = "";
    let appDisplayName = session.appName;
    if (session.mode === "upgrade" || session.adopt) {
      const existingClientId = (vaultService.get("clientId") ?? "").trim().replace(/'/g, "''");
      const existingRes = await must(`/applications?$filter=appId eq '${existingClientId}'&$select=id,appId,displayName,keyCredentials,requiredResourceAccess`);
      const existing = (existingRes.json.value as Array<{
        id: string;
        appId: string;
        displayName?: string;
        keyCredentials?: unknown[];
        requiredResourceAccess?: Array<{ resourceAppId: string; resourceAccess: Array<{ id: string; type: string }> }>;
      }> | undefined)?.[0];
      if (!existing) throw new GraphStepError(`Existing App Registration ${existingClientId} not found`);

      const mergedRra = buildRequiredResourceAccess(
        existing.requiredResourceAccess ?? [],
        GRAPH_APP_ID,
        roles.map((r) => r.id),
      );
      await must(`/applications/${existing.id}`, {
        method: "PATCH",
        // Adopt keeps the operator's certificate as is; upgrade adds the new one.
        body: JSON.stringify({
          ...(session.adopt ? {} : { keyCredentials: [...(existing.keyCredentials ?? []), keyCredential] }),
          requiredResourceAccess: mergedRra,
        }),
      });
      appId = existing.appId;
      appDisplayName = existing.displayName ?? appDisplayName;
    } else {
      const createdRes = await must("/applications", {
        method: "POST",
        body: JSON.stringify({
          displayName: session.appName,
          signInAudience: "AzureADMyOrg",
          // Admin-consent callback.
          web: { redirectUris: [session.redirectUri] },
          keyCredentials: [keyCredential],
          requiredResourceAccess: buildRequiredResourceAccess([], GRAPH_APP_ID, roles.map((r) => r.id)),
        }),
      });
      const created = createdRes.json as { appId?: string; displayName?: string };
      if (!created.appId) throw new GraphStepError("Created application missing appId", createdRes.correlationId);
      appId = created.appId;
      appDisplayName = created.displayName ?? session.appName;
    }
    setStep(session, "app", { status: "done", detail: `${appDisplayName} (${appId})` });

    // 4. Ensure Service Principal exists (retry briefly for Entra replication)
    activeStep = "sp";
    setStep(session, "sp", { status: "running" });
    const spId = await ensureServicePrincipal(f, accessToken, sleep, appId);
    if (!spId) throw new GraphStepError("Failed to provision Enterprise Service Principal for the app");
    setStep(session, "sp", { status: "done", detail: `Service Principal ${spId}` });

    // 5. Grant all required Graph application permissions
    activeStep = "grants";
    setStep(session, "grants", { status: "running" });
    const granted = await grantAppRoles(f, accessToken, spId, graphSp.id, roles);
    const missingScopes = scopes.filter((s) => !granted.includes(s));
    setStep(session, "grants", {
      status: "done",
      detail: `${granted.length}/${scopes.length} Graph permissions granted`,
    });

    // 5b. Optional: provision Microsoft's UTCM companion SP when Drift Monitoring is opted in
    let companionMissing: string[] = [];
    if (session.includeDrift) {
      activeStep = "companion";
      setStep(session, "companion", { status: "running" });
      const companion = await provisionCompanionSp({
        f,
        accessToken,
        sleep,
        graphSp,
        companion: utcmCompanionSp,
      });
      companionMissing = companion.missingScopes;
      setStep(session, "companion", {
        status: "done",
        detail: `${companion.grantedCount}/${companion.grantedCount + companionMissing.length} UTCM read scopes granted`,
      });
    }

    // 6. Create or activate dedicated Exchange Shared Mailbox automatically (fallback to admin mailbox if blocked)
    activeStep = "mailbox";
    setStep(session, "mailbox", { status: "running" });
    let resolvedMailbox = "";
    let mailboxCreated = false;
    let mailboxNote: string | undefined;

    if (session.mailbox) {
      resolvedMailbox = session.mailbox;
    } else if (dedicatedMailboxExists && suggestedDedicated) {
      resolvedMailbox = suggestedDedicated;
      mailboxNote = `Active sender: ${suggestedDedicated} (dedicated mailbox already exists)`;
      setStep(session, "mailbox", { status: "done", detail: mailboxNote });
    } else if (primaryDomain && suggestedDedicated.includes("@")) {
      setStep(session, "mailbox", {
        status: "running",
        detail: `Creating free Shared Mailbox ${suggestedDedicated} in Exchange Online…`,
      });
      const exoRes = await provisionSharedMailboxViaExo(
        {
          tenantId: org.id,
          onmicrosoftDomain,
          anchorFallback: meAddress || undefined,
          appId,
          spId,
          privateKeyPem: cert.privateKeyPem,
          x5t: cert.x5t,
          adminAccessToken: accessToken,
          mailboxAddress: suggestedDedicated,
          displayName: "Argus Reports",
        },
        { fetch: f, sleep },
      );
      if (exoRes.ok) {
        resolvedMailbox = suggestedDedicated;
        dedicatedMailboxExists = true;
        mailboxCreated = exoRes.created;
        mailboxNote = exoRes.note;
        setStep(session, "mailbox", {
          status: "done",
          detail: exoRes.created
            ? `Created & activated Shared Mailbox ${suggestedDedicated}`
            : `Activated existing Shared Mailbox ${suggestedDedicated}`,
        });
      } else {
        const prevMailbox = vaultService.get("mailbox")?.trim();
        const usablePrev =
          prevMailbox && prevMailbox.toLowerCase() !== suggestedDedicated.toLowerCase() ? prevMailbox : "";
        resolvedMailbox = usablePrev || meAddress;
        mailboxNote = `Using ${resolvedMailbox || "none"} (automatic Exchange creation skipped: ${exoRes.error ?? exoRes.note})`;
        setStep(session, "mailbox", { status: "done", detail: mailboxNote });
      }
    } else {
      resolvedMailbox = vaultService.get("mailbox") || meAddress;
      setStep(session, "mailbox", {
        status: "done",
        detail: resolvedMailbox ? `Active sender: ${resolvedMailbox}` : "No sender mailbox detected — configure in Advanced",
      });
    }

    if (session.mailbox) {
      setStep(session, "mailbox", { status: "done", detail: `Active sender: ${session.mailbox}` });
    }

    const sharedMailboxScript = !dedicatedMailboxExists
      ? buildSharedMailboxScript({
          address: suggestedDedicated || "argus@yourdomain.com",
          displayName: "Argus Reports",
          appId,
          appDisplayName,
        })
      : undefined;

    // 7. Store encrypted keys in vault + verify live cert auth (retry for key propagation)
    activeStep = "vault";
    setStep(session, "vault", { status: "running" });
    vaultService.set("tenantId", org.id);
    vaultService.set("clientId", appId);
    vaultService.set("clientPrivateKey", cert.privateKeyPem);
    vaultService.set("certThumbprint", cert.thumbprintSha1Hex);
    vaultService.set("certThumbprintX5t", cert.x5t);
    vaultService.set("certPublicPem", cert.certPem);
    vaultService.set("certExpiresAt", cert.notAfterIso);
    if (resolvedMailbox) vaultService.set("mailbox", resolvedMailbox);
    const currentSettings = settingsDao.get();
    const settingsPatch: { fromAddress?: string } = {};
    if (resolvedMailbox && (!currentSettings.fromAddress || mailboxCreated)) {
      settingsPatch.fromAddress = resolvedMailbox;
    }
    if (Object.keys(settingsPatch).length > 0) {
      settingsDao.update(settingsPatch);
    }
    clearTokenCache();
    driftOnReportingApp.clearTokenCache();
    driftOnReportingApp.resetGraphClient();
    resetGraphClient();

    if (session.includeDrift) {
      const driftMissing = driftScopes.filter((s) => !granted.includes(s));
      const driftGranted = driftScopes.filter((s) => granted.includes(s));
      integrationsDao.upsert("microsoft365-drift", {
        status: driftMissing.length === 0 && companionMissing.length === 0 ? "connected" : "error",
        errorMessage: companionMissing.length > 0 ? `UTCM service principal missing scopes: ${companionMissing.join(", ")}` : null,
        lastHealthCheck: new Date().toISOString(),
        config: {
          app: "reporting",
          provisionedWithReporting: true,
          tenantId: org.id,
          tenantDisplayName: org.displayName ?? org.id,
          appDisplayName,
          authMode: "certificate",
          grantedScopes: driftGranted,
          missingScopes: driftMissing,
        },
      });
      if (driftMissing.length === 0 && companionMissing.length === 0 && process.env.NODE_ENV !== "test") {
        void import("@/services/drift/baseline")
          .then(({ startFirstBaseline }) => startFirstBaseline())
          .catch((err) => console.warn("[argus] drift auto-baseline failed to start:", err));
      }
    }

    let verifiedOk = false;
    let lastVerifyErr: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const check = await probe();
      if (check.steps.auth.ok) {
        verifiedOk = check.ok;
        break;
      }
      lastVerifyErr = check.steps.auth.error;
      if (attempt < 2) await sleep(2000);
    }

    auditDao.record({
      action: session.mode === "upgrade" ? "azure_cert_upgrade" : session.adopt ? "azure_app_adopted" : "azure_one_click_deploy",
      provider: "microsoft365",
      outcome: missingScopes.length === 0 ? "success" : "partial",
      detail: {
        tenantId: org.id,
        clientId: appId,
        certThumbprint: cert.thumbprintSha1Hex,
        grantedCount: granted.length,
        includeDrift: session.includeDrift,
        mailbox: resolvedMailbox || null,
        mailboxCreated,
        ...(mailboxNote ? { mailboxNote } : {}),
        verifiedOk,
        ...(lastVerifyErr ? { verifyNote: lastVerifyErr } : {}),
      },
    });

    setStep(session, "vault", {
      status: "done",
      detail: verifiedOk
        ? "Encrypted keys saved & certificate auth verified live"
        : "Saved encrypted keys (Entra key propagation may take a few seconds)",
    });

    // 8. Limit the app to its sender mailbox(es): read bounces there, nowhere else.
    // Not fatal: the deploy works without it, and the Microsoft 365 page offers it again.
    activeStep = "mailscope";
    setStep(session, "mailscope", { status: "running" });
    try {
      const scope = await applySenderScope(graphBetaCall(accessToken, f), { spId, senders: configuredSenders() });
      saveMailScope(scope);
      setStep(session, "mailscope", { status: "done", detail: `Limited to ${scope.senders.join(", ")} (active within 2 hours)` });
    } catch (scopeErr) {
      const msg = scopeErr instanceof Error ? scopeErr.message : String(scopeErr);
      auditDao.record({ action: "mail_scope_applied", provider: "microsoft365", outcome: "error", detail: { error: msg } });
      setStep(session, "mailscope", { status: "done", detail: `Skipped: ${msg}. You can apply it later on the Microsoft 365 page.` });
    }

    const mailboxExists = Boolean(
      resolvedMailbox &&
        (dedicatedMailboxExists ||
          candidateMailboxes.some((m) => m.address.toLowerCase() === resolvedMailbox.toLowerCase())),
    );

    session.result = {
      tenantId: org.id,
      tenantDisplayName: org.displayName ?? org.id,
      primaryDomain,
      clientId: appId,
      appDisplayName,
      certThumbprint: cert.thumbprintSha1Hex,
      certExpiresAt: cert.notAfterIso,
      mailbox: resolvedMailbox,
      mailboxMode: session.mailboxMode,
      mailboxExists,
      mailboxCreated,
      ...(mailboxNote ? { mailboxNote } : {}),
      dedicatedMailboxAddress: suggestedDedicated,
      dedicatedMailboxExists,
      ...(sharedMailboxScript ? { sharedMailboxScript } : {}),
      grantedCount: granted.length,
      missingScopes,
      candidateMailboxes,
    };
    session.phase = "succeeded";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const cid = err instanceof GraphStepError ? err.correlationId : undefined;
    setStep(session, activeStep, { status: "error", detail: message, ...(cid ? { correlationId: cid } : {}) });
    session.phase = "failed";
    session.error = message;
    session.correlationId = cid;
    auditDao.record({
      action: session.mode === "upgrade" ? "azure_cert_upgrade" : session.adopt ? "azure_app_adopted" : "azure_one_click_deploy",
      provider: "microsoft365",
      outcome: "error",
      detail: { step: activeStep, error: message, ...(cid ? { correlationId: cid } : {}) },
    });
  }
}

export async function pollDeploySession(
  sessionId: string,
  deps: ProvisionerDeps = {},
): Promise<DeploySessionSnapshot> {
  const session = store().get(sessionId);
  if (!session) throw new NotFoundError(`Deploy session ${sessionId} not found`);

  if (session.phase !== "awaiting_login") {
    return toSnapshot(session);
  }
  if (session.authFlow === "auth-code") {
    // Completion comes from the web callback only; polling just reports progress.
    if (Date.now() > session.expiresAtMs) failDeployLogin(sessionId, "Microsoft sign-in took too long. Start again.");
    return toSnapshot(session);
  }
  if (Date.now() > session.expiresAtMs) {
    session.phase = "failed";
    session.error = "Device login code expired. Start deployment again.";
    setStep(session, "login", { status: "error", detail: session.error });
    return toSnapshot(session);
  }

  const f = deps.fetch ?? fetch;
  const res = await f("https://login.microsoftonline.com/organizations/oauth2/v2.0/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: AZURE_PUBLIC_CLIENT_ID,
      device_code: session.deviceCodeSecret,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
    correlation_id?: string;
  };
  session.lastPollMs = Date.now();

  if (res.ok && body.access_token) {
    setStep(session, "login", { status: "done", detail: "Admin sign-in verified" });
    session.phase = "running";
    if (!session.pipelineStarted) {
      session.pipelineStarted = true;
      const p = runProvisioningPipeline(session, body.access_token, deps);
      if (deps.waitForPipeline) await p;
      else void p;
    }
    return toSnapshot(session);
  }

  if (body.error === "authorization_pending") {
    return toSnapshot(session);
  }
  if (body.error === "slow_down" && session.deviceCode) {
    session.deviceCode.intervalSec += 5;
    return toSnapshot(session);
  }

  const errMsg = body.error_description?.split(/\r?\n/)[0] ?? body.error ?? `Device login failed (${res.status})`;
  setStep(session, "login", { status: "error", detail: errMsg, ...(body.correlation_id ? { correlationId: body.correlation_id } : {}) });
  session.phase = "failed";
  session.error = errMsg;
  session.correlationId = body.correlation_id;
  return toSnapshot(session);
}
