import { SIGNIN_CALLBACK_PATH } from "@/lib/auth/paths";
import { hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { clearTokenCache } from "./auth";
import { resetGraphClient } from "./client";
import { generateSelfSignedCert, type GeneratedCert } from "./cert";
import { buildSharedMailboxScript } from "./mailboxes";
import { requiredScopes, testConnection } from "./connection-test";
import { mapScopesToRoleIds, buildRequiredResourceAccess, GRAPH_APP_ID } from "./permissions-grant";
import { auditDao } from "@/db/dao/audit";
import { recipientGroupsDao } from "@/db/dao/recipient-groups";
import { settingsDao } from "@/db/dao/settings";
import { DEFAULT_RECIPIENT_GROUP_NAME, STANDARD_RECIPIENT_GROUPS, ensureArgusGroup } from "./groups";
import { directoryWritesEnabled } from "./capabilities";
import { provisionSharedMailboxViaExo } from "./exchange-admin";
import { AUTHORIZE_CALLBACK_PATH, isAlreadyAssignedError } from "@/lib/graph-consent";
import { GraphApiError, NotFoundError, VaultError, ValidationError } from "@/lib/errors";
import { applySenderScope, graphBetaCall, type SenderScopeResult } from "./sender-scope";
import { configuredSenders } from "@/services/bounce/watcher";
import { integrationsDao } from "@/db/dao/integrations";
import { setupFlow, authorizeOrigin } from "./authorize-attempts";

// Microsoft's well-known first-party public client ID (Microsoft Graph Command Line Tools)
// used for one-time delegated Device Code sign-in to provision Argus's own app registration.
const AZURE_PUBLIC_CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e";
/** Delegated scopes for the one-time Device Code sign-in. Group writes only when opted in (H2). */
export function deployScopes(directoryWrites: boolean): string {
  return [
    "Application.ReadWrite.All",
    "AppRoleAssignment.ReadWrite.All",
    "RoleManagement.ReadWrite.Directory",
    // Exchange RBAC for Applications: limits Argus to its sender mailbox(es). Delegated, deploy only.
    "RoleManagement.ReadWrite.Exchange",
    ...(directoryWrites ? ["Group.ReadWrite.All"] : []),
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
  return deployScopes(directoryWritesEnabled())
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
  | "groups"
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
  provisionedGroups: Array<{ id: string; name: string; entraLinked: boolean }>;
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

function toMailNickname(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "argus-group"}-${crypto.randomUUID().slice(0, 6)}`;
}

function initialSteps(mode: "create" | "upgrade" | "scope"): DeployStep[] {
  if (mode === "scope") {
    return [
      { id: "login", label: "Sign in to Microsoft 365", status: "running", detail: "Waiting for device code authentication" },
      { id: "mailscope", label: "Limit Argus to its sender mailbox", status: "pending" },
    ];
  }
  return [
    { id: "login", label: "Sign in to Microsoft 365", status: "running", detail: "Waiting for device code authentication" },
    { id: "tenant", label: "Discover tenant & mailboxes", status: "pending" },
    { id: "cert", label: "Generate X.509 certificate locally", status: "pending" },
    { id: "app", label: mode === "upgrade" ? "Attach certificate to existing App Registration" : "Create Entra ID App Registration", status: "pending" },
    { id: "sp", label: "Provision Enterprise Service Principal", status: "pending" },
    { id: "grants", label: "Grant Microsoft Graph permissions", status: "pending" },
    { id: "groups", label: "Provision Entra ID recipient groups", status: "pending" },
    { id: "mailbox", label: "Create & configure sender mailbox", status: "pending" },
    { id: "vault", label: "Store encrypted keys & verify connection", status: "pending" },
    { id: "mailscope", label: "Limit Argus to its sender mailbox", status: "pending" },
  ];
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

export async function startDeploySession(
  opts: {
    mode?: "create" | "upgrade" | "scope";
    appName?: string;
    mailbox?: string;
    mailboxMode?: "existing" | "create";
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
  const flow = setupFlow();
  const firstApp = mode === "create" && !vaultService.get("tenantId") && !vaultService.get("clientId");
  if (flow === "auth-code" || (flow === "auto" && !firstApp)) {
    return startAuthCodeSession({ mode, appName, mailbox: opts.mailbox, mailboxMode: opts.mailboxMode, redirectUri });
  }
  const f = deps.fetch ?? fetch;

  let res: Response;
  try {
    res = await f("https://login.microsoftonline.com/organizations/oauth2/v2.0/devicecode", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: AZURE_PUBLIC_CLIENT_ID,
        scope: deployScopes(directoryWritesEnabled()),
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
    steps: initialSteps(mode),
    deviceCode: {
      userCode: body.user_code,
      verificationUri: body.verification_uri,
      expiresAt: new Date(now + expiresIn * 1000).toISOString(),
      intervalSec,
    },
    appName,
    mailbox: opts.mailbox?.trim() || undefined,
    mailboxMode: opts.mailboxMode ?? "existing",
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
  const steps = initialSteps(opts.mode);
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

class GraphStepError extends Error {
  readonly correlationId?: string;
  constructor(message: string, correlationId?: string) {
    super(message);
    this.correlationId = correlationId;
  }
}

/** Remember what was applied (shown on the Microsoft 365 page) and audit it. */
function saveMailScope(scope: SenderScopeResult): void {
  const cfg = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as Record<string, unknown>;
  integrationsDao.upsert("microsoft365", { config: { ...cfg, mailScope: { ...scope, appliedAt: new Date().toISOString() } } });
  auditDao.record({ action: "mail_scope_applied", provider: "microsoft365", outcome: "success", detail: { ...scope } });
}

async function graphReq(
  f: typeof fetch,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<{ status: number; ok: boolean; json: Record<string, unknown>; correlationId?: string }> {
  const res = await f(`https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const correlationId = res.headers.get("request-id") ?? res.headers.get("x-ms-request-id") ?? undefined;
  const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, ok: res.ok, json, correlationId };
}

async function runProvisioningPipeline(
  session: InternalDeploySession,
  accessToken: string,
  deps: ProvisionerDeps,
): Promise<void> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const probe = deps.testConnection ?? testConnection;

  const must = async (path: string, init?: RequestInit) => {
    const r = await graphReq(f, accessToken, path, init);
    if (!r.ok) {
      const errObj = r.json.error as { message?: string; innerError?: { "request-id"?: string } } | undefined;
      const cid = errObj?.innerError?.["request-id"] ?? r.correlationId;
      throw new GraphStepError(errObj?.message ?? `Graph ${path} returned HTTP ${r.status}`, cid);
    }
    return r;
  };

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

    const scopes = requiredScopes();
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
          // Admin-consent callback + Microsoft sign-in callback (same origin).
          web: { redirectUris: [session.redirectUri, session.redirectUri.replace(AUTHORIZE_CALLBACK_PATH, SIGNIN_CALLBACK_PATH)] },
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
    let spId: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const lookup = await must(`/servicePrincipals?$filter=appId eq '${appId}'&$select=id`);
      spId = (lookup.json.value as Array<{ id: string }> | undefined)?.[0]?.id;
      if (spId) break;
      const createSp = await graphReq(f, accessToken, "/servicePrincipals", {
        method: "POST",
        body: JSON.stringify({ appId }),
      });
      if (createSp.ok && typeof createSp.json.id === "string") {
        spId = createSp.json.id;
        break;
      }
      await sleep(1000);
    }
    if (!spId) throw new GraphStepError("Failed to provision Enterprise Service Principal for the app");
    setStep(session, "sp", { status: "done", detail: `Service Principal ${spId}` });

    // 5. Grant all required Graph application permissions
    activeStep = "grants";
    setStep(session, "grants", { status: "running" });
    const granted: string[] = [];
    for (const role of roles) {
      const assign = await graphReq(f, accessToken, `/servicePrincipals/${spId}/appRoleAssignments`, {
        method: "POST",
        body: JSON.stringify({
          principalId: spId,
          resourceId: graphSp.id,
          appRoleId: role.id,
        }),
      });
      const errMsg = (assign.json.error as { message?: string } | undefined)?.message;
      if (assign.ok || isAlreadyAssignedError(assign.status, errMsg)) {
        granted.push(role.value);
      } else {
        throw new GraphStepError(
          `Failed to grant ${role.value}: ${errMsg ?? `HTTP ${assign.status}`}`,
          assign.correlationId,
        );
      }
    }
    const missingScopes = scopes.filter((s) => !granted.includes(s));
    setStep(session, "grants", {
      status: "done",
      detail: `${granted.length}/${scopes.length} Graph permissions granted`,
    });

    // 6. Seed recipient_groups in SQLite. Entra Security Groups are created/linked
    // only when the operator opted in to directory writes (H2); otherwise local.
    activeStep = "groups";
    setStep(session, "groups", { status: "running" });
    const allowDirectoryWrites = directoryWritesEnabled();
    const existingEntraByName = new Map<string, { id: string; displayName: string }>();
    const existingGroupsRes = allowDirectoryWrites
      ? await graphReq(f, accessToken, "/groups?$select=id,displayName&$top=100")
      : { ok: false, status: 0, json: {} as Record<string, unknown>, correlationId: undefined };
    if (existingGroupsRes.ok && Array.isArray(existingGroupsRes.json.value)) {
      for (const g of existingGroupsRes.json.value as Array<{ id?: string; displayName?: string }>) {
        if (g.id && g.displayName) {
          existingEntraByName.set(g.displayName.toLowerCase(), { id: g.id, displayName: g.displayName });
        }
      }
    }

    const provisionedGroups: Array<{ id: string; name: string; entraLinked: boolean }> = [];
    for (const spec of STANDARD_RECIPIENT_GROUPS) {
      let entraGroupId: string | null = existingEntraByName.get(spec.name.toLowerCase())?.id ?? null;
      let entraDisplayName: string | null = existingEntraByName.get(spec.name.toLowerCase())?.displayName ?? null;
      let groupErr: string | null = null;

      if (!entraGroupId && allowDirectoryWrites) {
        const createdGroupRes = await graphReq(f, accessToken, "/groups", {
          method: "POST",
          body: JSON.stringify({
            displayName: spec.name,
            description: spec.description,
            mailEnabled: false,
            securityEnabled: true,
            mailNickname: toMailNickname(spec.name),
          }),
        });
        if (createdGroupRes.ok && typeof createdGroupRes.json.id === "string") {
          entraGroupId = createdGroupRes.json.id;
          entraDisplayName =
            typeof createdGroupRes.json.displayName === "string" ? createdGroupRes.json.displayName : spec.name;
        } else {
          const errObj = createdGroupRes.json.error as { message?: string } | undefined;
          groupErr = errObj?.message ?? `Entra group creation returned HTTP ${createdGroupRes.status}`;
        }
      }

      if (entraGroupId && me.id && allowDirectoryWrites) {
        const addMemberRes = await graphReq(
          f,
          accessToken,
          `/groups/${encodeURIComponent(entraGroupId)}/members/$ref`,
          {
            method: "POST",
            body: JSON.stringify({
              "@odata.id": `https://graph.microsoft.com/v1.0/directoryObjects/${me.id}`,
            }),
          },
        );
        const addErr = (addMemberRes.json.error as { message?: string } | undefined)?.message;
        if (!addMemberRes.ok && !isAlreadyAssignedError(addMemberRes.status, addErr)) {
          groupErr = addErr ?? `Could not add signed-in admin to group (${addMemberRes.status})`;
        }
      }

      const adminMember =
        entraGroupId && meAddress.includes("@")
          ? [{ id: me.id, displayName: me.displayName ?? meAddress, email: meAddress, source: "entra" as const }]
          : [];
      const localExisting = recipientGroupsDao.findByName(spec.name);
      const saved = localExisting
        ? (recipientGroupsDao.update(localExisting.id, {
            ...(entraGroupId
              ? {
                  entraGroupId,
                  entraDisplayName: entraDisplayName ?? spec.name,
                  managedByArgus: localExisting.managedByArgus || Boolean(entraGroupId),
                  lastSyncedAt: new Date().toISOString(),
                  lastSyncError: null,
                }
              : { lastSyncError: groupErr }),
            ...(entraGroupId && localExisting.cachedEntraMembers.length === 0 && adminMember.length > 0
              ? { cachedEntraMembers: adminMember }
              : {}),
          }) ?? localExisting)
        : recipientGroupsDao.create({
            name: spec.name,
            description: spec.description,
            entraGroupId,
            entraDisplayName,
            managedByArgus: Boolean(entraGroupId),
            staticMembers: [],
            cachedEntraMembers: adminMember,
            lastSyncedAt: entraGroupId ? new Date().toISOString() : null,
            lastSyncError: groupErr,
          });
      provisionedGroups.push({
        id: saved.id,
        name: saved.name,
        entraLinked: Boolean(entraGroupId),
      });
    }
    const argusGroup = provisionedGroups.find((g) => g.name === DEFAULT_RECIPIENT_GROUP_NAME);
    // A local Argus group gets the signed-in admin as its first member (an Entra group already has them).
    if (argusGroup) ensureArgusGroup(!argusGroup.entraLinked && meAddress.includes("@") ? meAddress : undefined);
    const entraGroupCount = provisionedGroups.filter((g) => g.entraLinked).length;
    setStep(session, "groups", {
      status: "done",
      detail:
        entraGroupCount > 0
          ? `${entraGroupCount}/${provisionedGroups.length} Entra ID groups ready${me.id ? " (signed-in admin added)" : ""}`
          : allowDirectoryWrites
            ? `${provisionedGroups.length} local recipient groups ready (Entra group sync skipped)`
            : `${provisionedGroups.length} local recipient groups ready (Manage Entra groups is off)`,
    });

    // 7. Create or activate dedicated Exchange Shared Mailbox automatically (fallback to admin mailbox if blocked)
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

    // 8. Store encrypted keys in vault + verify live cert auth (retry for key propagation)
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
    resetGraphClient();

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
        entraGroupsCount: entraGroupCount,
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

    // 9. Limit the app to its sender mailbox(es): read bounces there, nowhere else.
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
      provisionedGroups,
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
