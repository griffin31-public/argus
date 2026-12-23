import { hasMasterKey } from "@/config/env";
import { vaultService } from "@/services/vault/vault";
import { generateSelfSignedCert } from "./cert";
import { mapScopesToRoleIds, buildRequiredResourceAccess, GRAPH_APP_ID } from "./permissions-grant";
import { automationApp, type testAutomationConnection } from "./automation-client";
import type { CompanionServicePrincipal, EntraAppClient } from "./entra-app-client";
import { appVaultKeys, ROLE_GRANT_AUDIT_ACTION } from "./entra-apps";
import { auditDao } from "@/db/dao/audit";
import { AUTHORIZE_CALLBACK_PATH } from "@/lib/graph-consent";
import { GraphApiError, NotFoundError, VaultError, ValidationError } from "@/lib/errors";
import { setupFlow, authorizeOrigin } from "./authorize-attempts";
import {
  ensureServicePrincipal,
  grantAppRoles,
  graphReq,
  GraphStepError,
  mustGraphReq,
  provisionCompanionSp,
} from "./provision-helpers";

const AZURE_PUBLIC_CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e";
const DEPLOY_SCOPES = [
  "Application.ReadWrite.All",
  "AppRoleAssignment.ReadWrite.All",
  "Organization.Read.All",
  "Directory.Read.All",
  "offline_access",
].join(" ");

/**
 * Delegated scopes for the Device Code sign-in. Assigning Entra roles to a companion SP
 * (UTCM for drift) needs RoleManagement.ReadWrite.Directory, so only that app asks for it.
 */
export function deviceDeployScopesFor(app: EntraAppClient): string {
  if (!app.companionSp?.directoryRoles?.length) return DEPLOY_SCOPES;
  return `${DEPLOY_SCOPES} RoleManagement.ReadWrite.Directory`;
}

/** Delegated scopes for the Authorization Code sign-in: the Device Code set without a refresh token. */
export function authCodeDeployScopesFor(app: EntraAppClient): string {
  return deviceDeployScopesFor(app)
    .split(" ")
    .filter((s) => s !== "offline_access")
    .join(" ");
}

/** Sign-in window for an Authorization Code deploy (matches the attempt lifetime). */
const AUTH_CODE_LOGIN_MS = 10 * 60_000;

const SESSION_TTL_MS = 15 * 60_000;

/** `role` only assigns the opted-in roles to the companion service principal: no app or certificate change. */
export type AutomationDeployMode = "create" | "upgrade" | "role";
export type AutomationDeployStepId = "login" | "tenant" | "cert" | "app" | "sp" | "grants" | "companion" | "vault";
export type AutomationDeployStepStatus = "pending" | "running" | "done" | "error";

export interface AutomationDeployStep {
  id: AutomationDeployStepId;
  label: string;
  status: AutomationDeployStepStatus;
  detail?: string;
  correlationId?: string;
}

export interface AutomationDeployResult {
  tenantId: string;
  tenantDisplayName: string;
  primaryDomain?: string;
  clientId: string;
  appDisplayName: string;
  certThumbprint: string;
  certExpiresAt: string;
  grantedCount: number;
  missingScopes: string[];
  companionSp?: {
    appId: string;
    spId: string;
    grantedCount: number;
    missingScopes: string[];
    rolesAssigned?: string[];
  };
}

export interface AutomationDeploySnapshot {
  id: string;
  mode: AutomationDeployMode;
  phase: "awaiting_login" | "running" | "succeeded" | "failed";
  /** How the admin signs in for this session (ARGUS_M365_SETUP_FLOW at start). */
  authFlow: "device-code" | "auth-code";
  steps: AutomationDeployStep[];
  authorizeUrl?: string;
  deviceCode?: {
    userCode: string;
    verificationUri: string;
    expiresAt: string;
    intervalSec: number;
  };
  result?: AutomationDeployResult;
  error?: string;
  correlationId?: string;
}

interface InternalAutomationDeploySession extends AutomationDeploySnapshot {
  /** Which dedicated app is being deployed (automation or AI agents). */
  app: EntraAppClient;
  appName: string;
  scopeMode: "all" | "active";
  /** Extra Entra roles for the companion SP that the admin opted into for this deploy. */
  extraCompanionRoles: string[];
  redirectUri: string;
  deviceCodeSecret: string;
  createdAtMs: number;
  expiresAtMs: number;
  pipelineStarted?: boolean;
}

export interface AutomationProvisionerDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  testConnection?: typeof testAutomationConnection;
  waitForPipeline?: boolean;
}

const g = globalThis as unknown as {
  __argusAutomationDeploySessions?: Map<string, InternalAutomationDeploySession>;
};

function store(): Map<string, InternalAutomationDeploySession> {
  if (!g.__argusAutomationDeploySessions) g.__argusAutomationDeploySessions = new Map();
  const now = Date.now();
  for (const [k, s] of g.__argusAutomationDeploySessions.entries()) {
    if (now - s.createdAtMs > SESSION_TTL_MS) g.__argusAutomationDeploySessions.delete(k);
  }
  return g.__argusAutomationDeploySessions;
}

function initialSteps(mode: AutomationDeployMode, app: EntraAppClient): AutomationDeployStep[] {
  if (mode === "role") {
    return [
      { id: "login", label: "Sign in to Microsoft 365", status: "running", detail: "Waiting for device code authentication" },
      { id: "tenant", label: "Verify tenant boundary", status: "pending" },
      { id: "companion", label: "Give the role to Microsoft's monitoring service", status: "pending" },
    ];
  }
  const name = app.profile.label.replace(/^Microsoft 365 /u, "");
  const steps: AutomationDeployStep[] = [
    {
      id: "login",
      label: "Sign in to Microsoft 365",
      status: "running",
      detail: "Waiting for device code authentication",
    },
    { id: "tenant", label: "Verify tenant boundary", status: "pending" },
    { id: "cert", label: "Generate dedicated X.509 certificate", status: "pending" },
    {
      id: "app",
      label:
        mode === "upgrade"
          ? `Attach certificate to ${name} App Registration`
          : `Create isolated ${name} App Registration`,
      status: "pending",
    },
    { id: "sp", label: "Provision Enterprise Service Principal", status: "pending" },
    {
      id: "grants",
      label:
        app.profile.grantStepLabel ??
        (app.profile.readOnly ? "Grant read-only Graph permissions" : "Grant scoped Graph remediation permissions"),
      status: "pending",
    },
  ];
  if (app.companionSp) {
    steps.push({
      id: "companion",
      label: `Configure ${app.companionSp.label} service principal`,
      status: "pending",
    });
  }
  steps.push({ id: "vault", label: "Encrypt keys in isolated vault & verify auth", status: "pending" });
  return steps;
}

function setStep(
  s: InternalAutomationDeploySession,
  id: AutomationDeployStepId,
  patch: Partial<AutomationDeployStep>,
) {
  const step = s.steps.find((x) => x.id === id);
  if (step) Object.assign(step, patch);
}

function toSnapshot(s: InternalAutomationDeploySession): AutomationDeploySnapshot {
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

/**
 * Scope mode when the caller makes no choice. A new app gets every scope the catalog needs:
 * on a fresh tenant no policy is active yet, so "active" would grant only the two baseline
 * read scopes and every automation would need a second Global Admin consent. An upgrade
 * defaults to "active": it only adds to the app's existing permissions, never removes.
 */
export function defaultScopeMode(mode: AutomationDeployMode): "all" | "active" {
  return mode === "create" ? "all" : "active";
}

/** Graph application permissions a deploy requests for `app`. */
export function deployScopes(
  app: EntraAppClient,
  opts: { mode: AutomationDeployMode; scopeMode?: "all" | "active" },
): Promise<string[]> {
  const scopeMode = opts.scopeMode ?? defaultScopeMode(opts.mode);
  return app.requiredScopes({ activeOnly: scopeMode === "active" });
}

export async function startAutomationDeploySession(
  opts: {
    mode?: AutomationDeployMode;
    appName?: string;
    scopeMode?: "all" | "active";
    /** Extra Entra roles for the companion SP, only when the admin asked for them (e.g. Compliance Administrator). */
    extraCompanionRoles?: string[];
    origin?: string;
    req?: Request;
    /** The dedicated app to deploy; the Automation app by default. */
    app?: EntraAppClient;
  },
  deps: AutomationProvisionerDeps = {},
): Promise<AutomationDeploySnapshot> {
  const app = opts.app ?? automationApp;
  if (!hasMasterKey()) {
    throw new VaultError(`ARGUS_MASTER_KEY must be set before deploying ${app.profile.label}`);
  }
  const mode = opts.mode ?? "create";
  if (mode === "role" && !(app.companionSp && opts.extraCompanionRoles?.length)) {
    throw new ValidationError("Choose the role to give");
  }
  if (mode !== "create" && !vaultService.get(appVaultKeys(app.profile).clientId)) {
    throw new ValidationError(`No existing ${app.profile.label} Client ID in vault to update`);
  }

  const origin = opts.origin ?? (opts.req ? authorizeOrigin(opts.req) : "http://localhost:8100");
  const redirectUri = `${origin}${AUTHORIZE_CALLBACK_PATH}`;
  const appName = opts.appName?.trim() || app.profile.defaultAppName;
  if (setupFlow() !== "device-code") {
    return startAuthCodeSession({
      app,
      mode,
      appName,
      scopeMode: opts.scopeMode,
      extraCompanionRoles: opts.extraCompanionRoles,
      redirectUri,
    });
  }
  const f = deps.fetch ?? fetch;

  let res: Response;
  try {
    res = await f("https://login.microsoftonline.com/organizations/oauth2/v2.0/devicecode", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: AZURE_PUBLIC_CLIENT_ID,
        scope: deviceDeployScopesFor(app),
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
  };
  if (!res.ok || !body.device_code || !body.user_code || !body.verification_uri) {
    throw new ValidationError(
      body.error_description ?? `Failed to start Microsoft device login (HTTP ${res.status})`,
    );
  }

  const now = Date.now();
  const expiresIn = body.expires_in ?? 900;
  const intervalSec = body.interval ?? 5;
  const session: InternalAutomationDeploySession = {
    id: crypto.randomUUID(),
    mode,
    phase: "awaiting_login",
    authFlow: "device-code",
    steps: initialSteps(mode, app),
    deviceCode: {
      userCode: body.user_code,
      verificationUri: body.verification_uri,
      expiresAt: new Date(now + expiresIn * 1000).toISOString(),
      intervalSec,
    },
    app,
    appName,
    scopeMode: opts.scopeMode ?? defaultScopeMode(mode),
    extraCompanionRoles: opts.extraCompanionRoles ?? [],
    redirectUri,
    deviceCodeSecret: body.device_code,
    createdAtMs: now,
    expiresAtMs: now + expiresIn * 1000,
  };
  store().set(session.id, session);
  return toSnapshot(session);
}

/**
 * Authorization Code variant. The admin signs in through the Reporting app (its
 * certificate, its registered callback); the delegated token is the setup authority
 * for this one dedicated app only. The dedicated app keeps its own certificate and
 * grants; no private key crosses between the two.
 */
function startAuthCodeSession(opts: {
  app: EntraAppClient;
  mode: AutomationDeployMode;
  appName: string;
  scopeMode?: "all" | "active";
  extraCompanionRoles?: string[];
  redirectUri: string;
}): AutomationDeploySnapshot {
  if (!vaultService.get("tenantId") || !vaultService.get("clientId")) {
    throw new ValidationError(
      `Connect Microsoft 365 (the Reporting app) first: ${opts.app.profile.label} setup signs in through it`,
    );
  }
  if (!vaultService.get("clientPrivateKey") || !vaultService.get("certThumbprintX5t")) {
    throw new ValidationError(
      "Authorization Code sign-in needs the Reporting app's certificate, and this install only has a client secret. Add a certificate first.",
    );
  }
  const now = Date.now();
  const steps = initialSteps(opts.mode, opts.app);
  steps[0] = { ...steps[0], detail: "Waiting for Microsoft sign-in" };
  const session: InternalAutomationDeploySession = {
    id: crypto.randomUUID(),
    mode: opts.mode,
    phase: "awaiting_login",
    authFlow: "auth-code",
    steps,
    app: opts.app,
    appName: opts.appName,
    scopeMode: opts.scopeMode ?? defaultScopeMode(opts.mode),
    extraCompanionRoles: opts.extraCompanionRoles ?? [],
    redirectUri: opts.redirectUri,
    deviceCodeSecret: "",
    createdAtMs: now,
    expiresAtMs: now + AUTH_CODE_LOGIN_MS,
  };
  store().set(session.id, session);
  return toSnapshot(session);
}

/** Retain the public sign-in URL for setup-card reload recovery. */
export function setAutomationDeployAuthorizeUrl(sessionId: string, url: string): void {
  const session = store().get(sessionId);
  if (session?.authFlow === "auth-code" && session.phase === "awaiting_login") session.authorizeUrl = url;
}

/** The Authorization Code callback verified the admin: run the pipeline with their token. */
export async function completeAutomationDeployLogin(
  sessionId: string,
  accessToken: string,
  deps: AutomationProvisionerDeps = {},
): Promise<AutomationDeploySnapshot> {
  const session = store().get(sessionId);
  if (!session) throw new NotFoundError(`Deploy session ${sessionId} not found`);
  if (session.authFlow !== "auth-code" || session.phase !== "awaiting_login" || session.pipelineStarted) {
    throw new ValidationError("This deployment is not waiting for a Microsoft sign-in");
  }
  if (Date.now() > session.expiresAtMs) {
    failAutomationDeployLogin(sessionId, "Microsoft sign-in took too long. Start again.");
    throw new ValidationError("Microsoft sign-in took too long. Start again.");
  }
  setStep(session, "login", { status: "done", detail: "Admin sign-in verified" });
  session.phase = "running";
  session.pipelineStarted = true;
  const p = runAutomationProvisioningPipeline(session, accessToken, deps);
  if (deps.waitForPipeline) await p;
  else void p;
  return toSnapshot(session);
}

/** The Authorization Code sign-in failed (denied, bad code, exchange error). */
export function failAutomationDeployLogin(sessionId: string, message: string): void {
  const session = store().get(sessionId);
  if (!session || session.phase !== "awaiting_login") return;
  session.phase = "failed";
  session.error = message;
  setStep(session, "login", { status: "error", detail: message });
}

function auditAction(session: InternalAutomationDeploySession): string {
  if (session.mode === "role") return ROLE_GRANT_AUDIT_ACTION;
  return session.mode === "upgrade" ? session.app.profile.upgradeAuditAction : session.app.profile.deployAuditAction;
}

/** The app's companion service principal, plus the roles the admin opted into for this session. */
function companionWithRoles(session: InternalAutomationDeploySession): CompanionServicePrincipal {
  const companion = session.app.companionSp;
  if (!companion) throw new ValidationError(`${session.app.profile.label} has no companion service principal`);
  return { ...companion, directoryRoles: [...new Set([...(companion.directoryRoles ?? []), ...session.extraCompanionRoles])] };
}

/**
 * `role` mode. The app, its certificate and its vault keys stay as they are, so this also works
 * when drift runs on the Reporting app. The sign-in can be to any tenant (device code), so the
 * tenant must match the connected one before anything is written.
 */
async function giveCompanionRoles(
  session: InternalAutomationDeploySession,
  signedInTenantId: string,
  io: { f: typeof fetch; accessToken: string; sleep: (ms: number) => Promise<void> },
): Promise<void> {
  const tenantId = (vaultService.get(appVaultKeys(session.app.profile).tenantId) ?? vaultService.get("tenantId"))?.trim();
  if (tenantId?.toLowerCase() !== signedInTenantId.toLowerCase()) {
    setStep(session, "tenant", { status: "error" });
    throw new GraphStepError(`Signed in to tenant ${signedInTenantId}, but Argus is connected to ${tenantId ?? "none"}. No role was given.`);
  }
  setStep(session, "companion", { status: "running" });
  const graphSpRes = await mustGraphReq(
    io.f,
    io.accessToken,
    `/servicePrincipals?$filter=appId eq '${GRAPH_APP_ID}'&$select=id,appId,appRoles`,
  );
  const graphSp = (graphSpRes.json.value as Array<{ id: string; appRoles?: Array<{ id: string; value: string }> }> | undefined)?.[0];
  if (!graphSp) throw new GraphStepError("Microsoft Graph service principal not found in tenant", graphSpRes.correlationId);
  const companionSp = await provisionCompanionSp({ ...io, graphSp, companion: companionWithRoles(session) });
  auditDao.record({
    action: auditAction(session),
    provider: session.app.profile.provider,
    outcome: "success",
    detail: { tenantId: signedInTenantId, roles: session.extraCompanionRoles, companionSp },
  });
  setStep(session, "companion", { status: "done", detail: session.extraCompanionRoles.join(", ") });
  session.phase = "succeeded";
}

async function runAutomationProvisioningPipeline(
  session: InternalAutomationDeploySession,
  accessToken: string,
  deps: AutomationProvisionerDeps,
): Promise<void> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const app = session.app;
  const keys = appVaultKeys(app.profile);
  const probe = deps.testConnection ?? app.testConnection;
  const must = (path: string, init?: RequestInit) => mustGraphReq(f, accessToken, path, init);

  let activeStep: AutomationDeployStepId = "tenant";
  try {
    setStep(session, "tenant", { status: "running" });
    const orgRes = await must("/organization?$select=id,displayName,verifiedDomains");
    const org = (
      orgRes.json.value as
        | Array<{
            id: string;
            displayName?: string;
            verifiedDomains?: Array<{ name: string; isDefault?: boolean }>;
          }>
        | undefined
    )?.[0];
    if (!org?.id) throw new GraphStepError("Could not discover tenant from /organization", orgRes.correlationId);
    const primaryDomain =
      org.verifiedDomains?.find((d) => d.isDefault)?.name ?? org.verifiedDomains?.[0]?.name;
    setStep(session, "tenant", {
      status: "done",
      detail: `${org.displayName ?? org.id}${primaryDomain ? ` (${primaryDomain})` : ""}`,
    });

    if (session.mode === "role") {
      activeStep = "companion";
      await giveCompanionRoles(session, org.id, { f, accessToken, sleep });
      return;
    }

    activeStep = "cert";
    setStep(session, "cert", { status: "running" });
    const cert = generateSelfSignedCert({ commonName: session.appName });
    setStep(session, "cert", {
      status: "done",
      detail: `SHA-1 ${cert.thumbprintSha1Hex.slice(0, 12)}… · expires ${cert.notAfterIso.slice(0, 10)}`,
    });

    activeStep = "app";
    setStep(session, "app", { status: "running" });
    const graphSpRes = await must(
      `/servicePrincipals?$filter=appId eq '${GRAPH_APP_ID}'&$select=id,appId,appRoles`,
    );
    const graphSp = (
      graphSpRes.json.value as Array<{ id: string; appRoles?: Array<{ id: string; value: string }> }> | undefined
    )?.[0];
    if (!graphSp) {
      throw new GraphStepError("Microsoft Graph service principal not found in tenant", graphSpRes.correlationId);
    }

    const scopes = await deployScopes(app, { mode: session.mode, scopeMode: session.scopeMode });
    const roles = mapScopesToRoleIds(graphSp.appRoles ?? [], scopes);
    const keyCredential = {
      type: "AsymmetricX509Cert",
      usage: "Verify",
      key: cert.certDerBase64,
      displayName: `${session.appName} (${cert.notAfterIso.slice(0, 10)})`,
    };

    let appId = "";
    let appDisplayName = session.appName;
    if (session.mode === "upgrade") {
      const existingClientId = (vaultService.get(keys.clientId) ?? "").trim().replace(/'/g, "''");
      const existingRes = await must(
        `/applications?$filter=appId eq '${existingClientId}'&$select=id,appId,displayName,keyCredentials,requiredResourceAccess`,
      );
      const existing = (
        existingRes.json.value as
          | Array<{
              id: string;
              appId: string;
              displayName?: string;
              keyCredentials?: unknown[];
              requiredResourceAccess?: Array<{
                resourceAppId: string;
                resourceAccess: Array<{ id: string; type: string }>;
              }>;
            }>
          | undefined
      )?.[0];
      if (!existing) throw new GraphStepError(`Existing ${app.profile.label} app ${existingClientId} not found`);

      const mergedRra = buildRequiredResourceAccess(
        existing.requiredResourceAccess ?? [],
        GRAPH_APP_ID,
        roles.map((r) => r.id),
      );
      await must(`/applications/${existing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          keyCredentials: [...(existing.keyCredentials ?? []), keyCredential],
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

    activeStep = "sp";
    setStep(session, "sp", { status: "running" });
    const spId = await ensureServicePrincipal(f, accessToken, sleep, appId);
    if (!spId) throw new GraphStepError(`Failed to provision Enterprise Service Principal for the ${app.profile.label} app`);
    setStep(session, "sp", { status: "done", detail: `Service Principal ${spId}` });

    activeStep = "grants";
    setStep(session, "grants", { status: "running" });
    const granted = await grantAppRoles(f, accessToken, spId, graphSp.id, roles);
    const missingScopes = scopes.filter((s) => !granted.includes(s));
    setStep(session, "grants", {
      status: "done",
      detail: `${granted.length}/${scopes.length} ${app.profile.label} scopes granted`,
    });

    let companionResult: AutomationDeployResult["companionSp"];
    if (app.companionSp) {
      activeStep = "companion";
      setStep(session, "companion", { status: "running" });
      companionResult = await provisionCompanionSp({ f, accessToken, sleep, graphSp, companion: companionWithRoles(session) });
      setStep(session, "companion", {
        status: "done",
        detail: `${companionResult.grantedCount}/${companionResult.grantedCount + companionResult.missingScopes.length} scopes granted${
          companionResult.rolesAssigned?.length ? `; roles: ${companionResult.rolesAssigned.join(", ")}` : ""
        }`,
      });
    }

    activeStep = "vault";
    setStep(session, "vault", { status: "running" });
    vaultService.set(keys.tenantId, org.id);
    vaultService.set(keys.clientId, appId);
    vaultService.set(keys.clientPrivateKey, cert.privateKeyPem);
    vaultService.set(keys.certThumbprint, cert.thumbprintSha1Hex);
    vaultService.set(keys.certThumbprintX5t, cert.x5t);
    vaultService.set(keys.certPublicPem, cert.certPem);
    vaultService.set(keys.certExpiresAt, cert.notAfterIso);
    app.clearTokenCache();
    app.resetGraphClient();

    let verifiedOk = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const check = await probe();
      if (check.steps.auth.ok) {
        verifiedOk = check.ok;
        break;
      }
      if (attempt < 2) await sleep(2000);
    }

    const allScopesGranted = missingScopes.length === 0 && (companionResult?.missingScopes.length ?? 0) === 0;
    auditDao.record({
      action: auditAction(session),
      provider: app.profile.provider,
      outcome: allScopesGranted ? "success" : "partial",
      detail: {
        tenantId: org.id,
        clientId: appId,
        certThumbprint: cert.thumbprintSha1Hex,
        grantedCount: granted.length,
        scopeMode: session.scopeMode,
        verifiedOk,
        ...(companionResult ? { companionSp: companionResult } : {}),
      },
    });

    setStep(session, "vault", {
      status: "done",
      detail: verifiedOk
        ? "Isolated keys encrypted & live certificate auth verified"
        : "Saved isolated keys (Entra key propagation may take a few seconds)",
    });

    session.result = {
      tenantId: org.id,
      tenantDisplayName: org.displayName ?? org.id,
      primaryDomain,
      clientId: appId,
      appDisplayName,
      certThumbprint: cert.thumbprintSha1Hex,
      certExpiresAt: cert.notAfterIso,
      grantedCount: granted.length,
      missingScopes,
      ...(companionResult ? { companionSp: companionResult } : {}),
    };
    session.phase = "succeeded";
    if (app.profile.provider === "microsoft365-drift" && allScopesGranted && process.env.NODE_ENV !== "test") {
      void import("@/services/drift/baseline")
        .then(({ startFirstBaseline }) => startFirstBaseline())
        .catch((err) => console.warn("[argus] drift auto-baseline failed to start:", err));
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const cid = err instanceof GraphStepError ? err.correlationId : undefined;
    setStep(session, activeStep, {
      status: "error",
      detail: message,
      ...(cid ? { correlationId: cid } : {}),
    });
    session.phase = "failed";
    session.error = message;
    session.correlationId = cid;
    auditDao.record({
      action: auditAction(session),
      provider: app.profile.provider,
      outcome: "error",
      detail: { step: activeStep, error: message, ...(cid ? { correlationId: cid } : {}) },
    });
  }
}

export async function pollAutomationDeploySession(
  sessionId: string,
  deps: AutomationProvisionerDeps = {},
): Promise<AutomationDeploySnapshot> {
  const session = store().get(sessionId);
  if (!session) throw new NotFoundError(`Deploy session ${sessionId} not found`);

  if (session.phase !== "awaiting_login") {
    return toSnapshot(session);
  }
  if (session.authFlow === "auth-code") {
    // Completion comes from the web callback only; polling just reports progress.
    if (Date.now() > session.expiresAtMs) failAutomationDeployLogin(sessionId, "Microsoft sign-in took too long. Start again.");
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

  if (res.ok && body.access_token) {
    setStep(session, "login", { status: "done", detail: "Admin sign-in verified" });
    session.phase = "running";
    if (!session.pipelineStarted) {
      session.pipelineStarted = true;
      const p = runAutomationProvisioningPipeline(session, body.access_token, deps);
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

  const errMsg =
    body.error_description?.split(/\r?\n/)[0] ?? body.error ?? `Device login failed (${res.status})`;
  setStep(session, "login", {
    status: "error",
    detail: errMsg,
    ...(body.correlation_id ? { correlationId: body.correlation_id } : {}),
  });
  session.phase = "failed";
  session.error = errMsg;
  session.correlationId = body.correlation_id;
  return toSnapshot(session);
}
