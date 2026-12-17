"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GUID_RE } from "@/lib/validation";
import { ConnectionPanel } from "./integration-layout";
import { useToast } from "@/components/ui/toast";
import { tier0Permissions } from "@/lib/tier0-permissions";
import {
  IconEye,
  IconEyeOff,
} from "@/components/icons";
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  LinkButton,
  Select,
} from "@/components/ui/primitives";
import { SetupScriptButton } from "./setup-script-panel";
import { PanelButton } from "@/components/ui/panel-button";
import { authorizeWindow, openAuthorizeWindow } from "@/lib/authorize-popup";
import { GraphPermissionsTable } from "@/components/graph-permissions-table";
import { HighRiskNote } from "@/components/high-risk";
import { AGENTS_APP, AUTOMATION_APP, DRIFT_APP } from "@/services/graph/entra-apps";
import { REPORTING_SETTINGS } from "@/lib/integration-settings";

/** Automation, AI Agents and Drift Monitoring share the controls for their dedicated Entra apps. */
const VARIANTS = {
  automation: {
    provider: AUTOMATION_APP.provider,
    prefix: AUTOMATION_APP.vaultPrefix,
    tid: "automation",
    name: "Automation",
    appName: AUTOMATION_APP.defaultAppName,
    workspaceHref: "/dashboard",
    workspaceLabel: "Open Dashboard →",
    doneLabel: "Configure Automations →",
    scopeNote: null,
    permissionsNote: "This app uses separate Microsoft Graph permissions for your configured automations.",
  },
  agents: {
    provider: AGENTS_APP.provider,
    prefix: AGENTS_APP.vaultPrefix,
    tid: "agents",
    name: "AI Agents",
    appName: AGENTS_APP.defaultAppName,
    workspaceHref: "/settings/ai",
    workspaceLabel: "Open AI settings →",
    doneLabel: "Open AI settings →",
    scopeNote:
      "The app gets the read-only Graph scopes the report catalog uses (for example User.Read.All, AuditLog.Read.All). It never gets a write scope.",
    permissionsNote: "The AI Agents app only requests Microsoft Graph read permissions.",
  },
  drift: {
    provider: DRIFT_APP.provider,
    prefix: DRIFT_APP.vaultPrefix,
    tid: "drift",
    name: "Drift Monitoring",
    appName: DRIFT_APP.defaultAppName,
    workspaceHref: "/drift",
    workspaceLabel: "Open Drift →",
    doneLabel: "Open Drift →",
    scopeNote:
      "The app can create and update Microsoft's configuration monitors and snapshots (ConfigurationMonitoring.ReadWrite.All). Everything else it gets is read-only: what the drift packs need to read, plus sign-in and audit logs to explain a change. It never changes a tenant setting.",
    permissionsNote: "The Drift Monitoring app manages configuration monitors and reads everything else.",
  },
} as const;

export type DedicatedAppVariant = keyof typeof VARIANTS;

type ConnStatus = "connected" | "disconnected" | "error";

interface DeployStep {
  id: string;
  label: string;
  status: "pending" | "running" | "done" | "error";
  detail?: string;
  correlationId?: string;
}

interface AutomationDeploySession {
  id: string;
  mode: "create" | "upgrade";
  phase: "awaiting_login" | "running" | "succeeded" | "failed";
  authFlow?: "device-code" | "auth-code";
  steps: DeployStep[];
  deviceCode?: {
    userCode: string;
    verificationUri: string;
    expiresAt: string;
    intervalSec: number;
  };
  result?: {
    tenantId: string;
    tenantDisplayName: string;
    primaryDomain?: string;
    clientId: string;
    appDisplayName: string;
    certThumbprint: string;
    certExpiresAt: string;
    grantedCount: number;
    missingScopes: string[];
  };
  error?: string;
}

interface CertInfo {
  present: boolean;
  thumbprint: string | null;
  expiresAt: string | null;
  certPem: string | null;
  scripts: { azCli: string; powerShell: string } | null;
}

interface AuditEntry {
  id: string;
  action: string;
  outcome: "success" | "partial" | "error";
  detail: Record<string, unknown>;
  createdAt: string;
}

const STEP_MARK: Record<DeployStep["status"], string> = {
  pending: "○",
  running: "◌",
  done: "✓",
  error: "✕",
};

const STEP_TONE: Record<DeployStep["status"], string> = {
  pending: "text-fg-muted/60",
  running: "text-info",
  done: "text-success",
  error: "text-danger",
};

export function DedicatedIntegration({
  variant, consent,
}: { variant: DedicatedAppVariant; consent: { ok: boolean; text: string } | null }) {
  const v = VARIANTS[variant];
  const PROVIDER = v.provider;
  const [keyMissing, setKeyMissing] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [failureReason, setFailureReason] = useState<string | null>(null);
  const [replaceApp, setReplaceApp] = useState(false);
  const [grantCompliance, setGrantCompliance] = useState(false);
  const [scopeMode, setScopeMode] = useState<"all" | "active">("all");
  const [advAuthMode, setAdvAuthMode] = useState<"certificate" | "secret">("certificate");
  // Drift only: true when provisioned alongside Reporting in Initial Setup.
  const [driftAppChoice, setDriftAppChoice] = useState<"reporting" | "dedicated" | null>(null);
  const shared = variant === "drift" && driftAppChoice === "reporting";

  const [status, setStatus] = useState<ConnStatus>("disconnected");
  const [configured, setConfigured] = useState(false);
  const [authMode, setAuthMode] = useState<"certificate" | "secret" | "none">("none");
  const [configInfo, setConfigInfo] = useState<{
    tenantDisplayName?: string;
    primaryDomain?: string;
    appDisplayName?: string;
    grantedScopes?: string[];
    missingScopes?: string[];
    activeMissingScopes?: string[];
  }>({});

  // Deploy session
  const toast = useToast();
  const [deployBusy, setDeployBusy] = useState(false);
  const [deploySession, setDeploySession] = useState<AutomationDeploySession | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const pollRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Test & Grant
  const [testing, setTesting] = useState(false);
  const [granting, setGranting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    authOk?: boolean;
    latencyMs?: number;
    grantedCount?: number;
    missingCount?: number;
    message?: string;
  } | null>(null);

  // Advanced manual fields & cert
  const [tenantIdInput, setTenantIdInput] = useState("");
  const [clientIdInput, setClientIdInput] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [credMsg, setCredMsg] = useState<string | null>(null);

  const [certInfo, setCertInfo] = useState<CertInfo | null>(null);
  const [certBusy, setCertBusy] = useState(false);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);

  const refreshState = useCallback(async () => {
    const [vaultRes, intRes, certRes, auditRes, appRes] = await Promise.all([
      fetch("/api/vault").then((r) => r.json()),
      fetch("/api/integrations").then((r) => r.json()),
      fetch(`/api/integrations/${PROVIDER}/cert`).then((r) => r.json()),
      fetch(`/api/integrations/${PROVIDER}/audit`).then((r) => r.json()),
      variant === "drift" ? fetch(`/api/integrations/${PROVIDER}/app`).then((r) => r.json()) : null,
    ]);
    if (appRes?.success) setDriftAppChoice(appRes.data.app);
    if (!vaultRes.success || !intRes.success) throw new Error("Could not load connection details");
    if (vaultRes.success) {
      setKeyMissing(!vaultRes.data.masterKeyPresent);
      const appState = vaultRes.data.apps?.[PROVIDER] as
        | { configured?: boolean; authMode?: "certificate" | "secret" | "none" }
        | undefined;
      setConfigured(Boolean(appState?.configured));
      const m = appState?.authMode ?? "none";
      setAuthMode(m);
      if (m === "secret") setAdvAuthMode("secret");
    }
    if (intRes.success) {
      const rec = (intRes.data as Array<{ provider: string; status: ConnStatus; errorMessage?: string | null; config?: typeof configInfo }>).find(
        (i) => i.provider === PROVIDER,
      );
      if (rec) {
        setStatus(rec.status);
        setFailureReason(rec.errorMessage ?? null);
        setConfigInfo(rec.config ?? {});
      }
    }
    if (certRes.success) setCertInfo(certRes.data);
    if (auditRes.success) setAuditLog(auditRes.data);
    setReady(true);
  }, [PROVIDER, variant]);

  const refreshPage = useCallback(async () => {
    setLoadError(false);
    try { await refreshState(); }
    catch { setLoadError(true); }
  }, [refreshState]);

  useEffect(() => {
    void refreshPage();
    return () => clearTimeout(pollRef.current);
  }, [refreshPage]);

  useEffect(() => {
    if (!deploySession) return;
    if (deploySession.phase !== "awaiting_login" && deploySession.phase !== "running") return;
    const waitMs =
      deploySession.phase === "awaiting_login"
        ? (deploySession.deviceCode?.intervalSec ?? 4) * 1000
        : 1200;
    pollRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/integrations/${PROVIDER}/deploy/${deploySession.id}`);
        const body = await res.json();
        if (body.success) {
          const next: AutomationDeploySession = body.data;
          setDeploySession(next);
          if (next.phase === "succeeded" || next.phase === "failed") {
            await refreshState();
          }
        }
      } catch {
        /* transient retry */
      }
    }, waitMs);
    return () => clearTimeout(pollRef.current);
  }, [PROVIDER, deploySession, refreshState]);

  async function startDeploy(mode: "create" | "upgrade", utcmExtraRoles?: string[]) {
    const popup = authorizeWindow();
    setDeployBusy(true);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/deploy/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The scope choice is shown for a new app only; an upgrade lets the server default to "active".
        body: JSON.stringify({ ...(mode === "create" ? { mode, scopeMode } : { mode }), ...(utcmExtraRoles ? { utcmExtraRoles } : {}) }),
      });
      const body = await res.json();
      if (body.success) {
        setDeploySession(body.data);
        setAuthorizeUrl(body.data.authorizeUrl ?? null);
        if (body.data.authorizeUrl) popup.go(body.data.authorizeUrl);
      }
      else toast.push(body.error?.message ?? `Failed to start ${v.name} deployment`, "danger");
    } catch (e) {
      toast.push(e instanceof Error ? e.message : String(e), "danger");
    } finally {
      setDeployBusy(false);
      popup.done();
    }
  }

  async function runConnectionTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/test`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setTestResult({ ok: false, message: body.error?.message ?? "Connection test failed" });
        setStatus("error");
      } else {
        const d = body.data;
        setTestResult({
          ok: Boolean(d.ok),
          authOk: d.steps?.auth?.ok,
          latencyMs: d.steps?.auth?.latencyMs,
          grantedCount: d.steps?.permissions?.granted?.length ?? 0,
          missingCount: d.steps?.permissions?.missing?.length ?? 0,
          message: d.steps?.auth?.error ?? d.steps?.permissions?.error ?? d.steps?.permissions?.note,
        });
        await refreshPage();
      }
    } catch {
      setTestResult({ ok: false, message: "Could not complete the connection test. Try again." });
    } finally {
      setTesting(false);
    }
  }

  async function grantMissing() {
    setGranting(true);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/grant`, { method: "POST" });
      const body = await res.json();
      if (body.success) {
        setTestResult({
          ok: body.data.stillMissing.length === 0,
          message: `Granted ${body.data.granted.length} scope(s). Still missing: ${body.data.stillMissing.length}.`,
        });
        await refreshState();
      } else {
        const msg = String(body.error?.message ?? "Grant failed");
        const hint = msg.includes("Insufficient privileges") || msg.includes("AppRoleAssignment.ReadWrite.All")
          ? " Re-deploy via One-Click Setup (or run the setup script) as a Global Administrator to grant missing scopes."
          : "";
        setTestResult({ ok: false, message: `${msg}${hint}` });
      }
    } finally {
      setGranting(false);
    }
  }

  async function generateCert() {
    setCertBusy(true);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/cert`, { method: "POST" });
      const body = await res.json();
      if (body.success) {
        setCertInfo(body.data);
        await refreshState();
      }
    } finally {
      setCertBusy(false);
    }
  }

  async function saveManualCreds() {
    setCredMsg(null);
    const updates: Record<string, string> = {};
    if (tenantIdInput.trim()) {
      if (!GUID_RE.test(tenantIdInput.trim())) {
        setCredMsg("Error: Tenant ID must be a valid UUID/GUID.");
        return;
      }
      updates[`${v.prefix}tenantId`] = tenantIdInput.trim();
    }
    if (clientIdInput.trim()) {
      if (!GUID_RE.test(clientIdInput.trim())) {
        setCredMsg(`Error: ${v.name} Client ID must be a valid UUID/GUID.`);
        return;
      }
      updates[`${v.prefix}clientId`] = clientIdInput.trim();
    }
    if (advAuthMode === "secret" && secretInput.trim()) {
      updates[`${v.prefix}clientSecret`] = secretInput;
    }
    if (Object.keys(updates).length === 0) {
      setCredMsg("Error: Enter at least one credential field to save.");
      return;
    }

    setSavingCreds(true);
    try {
      const res = await fetch("/api/vault", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updates),
      });
      const body = await res.json();
      if (body.success) {
        setCredMsg(`Saved to the isolated ${v.name} vault (AES-256-GCM encrypted).`);
        setTenantIdInput("");
        setClientIdInput("");
        setSecretInput("");
        await refreshState();
      } else {
        setCredMsg(`Error: ${body.error?.message ?? "Failed to save credentials"}`);
      }
    } finally {
      setSavingCreds(false);
    }
  }

  async function openConsentUrl() {
    const res = await fetch(`/api/integrations/${PROVIDER}/consent-url`);
    const body = await res.json();
    if (body.success && body.data?.url) {
      window.open(body.data.url, "_blank", "noopener,noreferrer");
    } else {
      setCredMsg(`Error: ${body.error?.message ?? "Could not build admin consent URL"}`);
    }
  }

  const grantedCount = configInfo.grantedScopes?.length ?? 0;

  return (
    <>
      <ConnectionPanel configured={configured} health={status} ready={ready} reason={failureReason}
        testId={`m365-${v.tid}-status`}
        actions={configured && <Button type="button" variant="outline" size="sm" disabled={testing}
          onClick={() => void runConnectionTest()}>{testing ? "Testing…" : "Test Connection"}</Button>}>
        {loadError && <p role="alert" className="text-xs text-danger">Could not load connection details.{" "}
          <button type="button" className="underline" onClick={() => void refreshPage()}>Retry</button>
        </p>}
        {keyMissing && <p role="alert" className="text-xs text-danger">ARGUS_MASTER_KEY is not set. Credentials cannot be encrypted.</p>}
        {consent && !testResult && <p role={consent.ok ? "status" : "alert"}
          data-testid="dedicated-consent-result" className={consent.ok ? "text-xs text-fg-muted" : "break-words text-xs text-danger"}>
          {consent.ok ? consent.text : `Admin consent was not granted: ${consent.text}`}
        </p>}
        {testResult && <p role="status" className={testResult.ok ? "text-xs text-success" : "text-xs text-warning"}>
          {testResult.ok
            ? testResult.message ?? `${v.name} connection verified · ${testResult.grantedCount ?? 0} scopes granted`
            : testResult.message ?? `Missing ${testResult.missingCount ?? 0} scope(s)`}
        </p>}
      </ConnectionPanel>
      <Card data-testid={`${v.tid}-integration-card`}>
        <CardContent className="divide-y divide-border-subtle p-0">
          {/* Delivery is shared with reports: no separate sender / recipients for automations. */}
          {variant === "automation" && (
          <p className="px-5 py-3 text-xs text-fg-muted" data-testid="automation-shared-delivery">
            Automation emails use the same sender as reports (Settings &ldquo;From address&rdquo;, else the reporting
            integration mailbox). Who gets them is set on the Alerts page.{" "}
            <Link href="/settings" className="font-medium text-primary hover:underline">
              Sender settings
            </Link>
            {" · "}
            <Link href="/alerts" className="font-medium text-primary hover:underline">
              Alerts
            </Link>
          </p>
          )}
            <div className="space-y-4 p-5">
              <h3 className="text-sm font-semibold text-fg">{configured ? "Manage connection" : "Set up connection"}</h3>
              {configured && !deploySession ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-fg">
                        {configInfo.appDisplayName ?? (shared ? "Microsoft 365 Reporting app" : v.appName)}
                      </p>
                      <p className="mt-0.5 text-xs text-fg-muted">
                        {authMode === "certificate"
                          ? `X.509 Certificate${certInfo?.expiresAt ? ` · exp ${certInfo.expiresAt.slice(0, 10)}` : ""}`
                          : "Client Secret"}
                        {configInfo.tenantDisplayName ? ` · ${configInfo.tenantDisplayName}` : ""}
                        {grantedCount > 0 ? ` · ${grantedCount} Graph scopes granted` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {((configInfo.missingScopes?.length ?? 0) > 0 || (shared && status !== "connected")) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={granting}
                          onClick={() => void grantMissing()}
                        >
                          {granting ? "Granting…" : `Grant Missing (${configInfo.missingScopes?.length ?? 0})`}
                        </Button>
                      )}
                      {!shared && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={deployBusy || keyMissing}
                          onClick={() => void startDeploy("upgrade")}
                          data-testid={`${v.tid}-redeploy-btn`}
                        >
                          Re-deploy
                        </Button>
                      )}

                    </div>
                  </div>

                  {variant === "automation" && tier0Permissions(configInfo.grantedScopes ?? []).length > 0 && (
                    <HighRiskNote testId="automation-tier0-note">
                      This app holds {tier0Permissions(configInfo.grantedScopes ?? []).join(", ")}, so it can give itself or
                      anyone more access. Protect it like a Global Admin: certificate credentials only, a Conditional Access
                      policy for the app, and alerts on its sign-ins.
                    </HighRiskNote>
                  )}

                  {!shared && (
                    <p className="text-xs text-fg-muted">
                      Re-deploy signs you in as an admin and updates this same app: a new certificate and any missing
                      permissions{variant === "drift" ? ", plus the read-only access Microsoft's UTCM service principal needs" : ""}.
                    </p>
                  )}

                  {variant === "drift" && !shared && (
                    <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-2/30 p-3.5 text-xs" data-testid="drift-compliance-optin">
                      <p className="font-semibold text-fg">Purview retention policies (optional)</p>
                      <p className="text-fg-muted">
                        Microsoft only lets UTCM read retention policies with the Compliance Administrator role. That role can
                        also change compliance settings, so Argus never assigns it unless you grant it here.
                      </p>
                      {!grantCompliance ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => setGrantCompliance(true)} data-testid="drift-compliance-optin-start">
                          Grant Compliance Administrator…
                        </Button>
                      ) : (
                        <>
                          <HighRiskNote testId="drift-compliance-optin-warning">
                            You are giving Microsoft&apos;s UTCM service principal Compliance Administrator in this tenant. It can
                            change DLP, retention and other compliance settings, not only read them. Remove it in Entra → Roles
                            and administrators if you stop using the retention pack.
                          </HighRiskNote>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="solid"
                              size="sm"
                              disabled={deployBusy || keyMissing}
                              onClick={() => {
                                setGrantCompliance(false);
                                void startDeploy("upgrade", ["Compliance Administrator"]);
                              }}
                              data-testid="drift-compliance-optin-confirm"
                            >
                              Sign in and grant
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setGrantCompliance(false)}>
                              Cancel
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <LinkButton href={v.workspaceHref} variant="secondary" size="sm">
                      {v.workspaceLabel}
                    </LinkButton>
                  </div>
                </div>
              ) : ready && shared ? (
                <p className="text-xs text-fg-muted" data-testid="drift-needs-reporting">
                  Connect the Microsoft 365 Reporting app first. Drift then runs on it: no second app or certificate.{" "}
                  <Link href={REPORTING_SETTINGS} className="font-medium text-primary hover:underline">
                    Set up Reporting
                  </Link>
                </p>
              ) : ready && !deploySession ? (
                <div className="space-y-4">
                  {v.scopeNote ? (
                    <p className="rounded-lg border border-border-subtle bg-surface-2/30 p-3.5 text-xs text-fg-muted" data-testid={`${v.tid}-scope-note`}>
                      {v.scopeNote}
                    </p>
                  ) : (
                  <fieldset
                    className="space-y-2 rounded-lg border border-border-subtle bg-surface-2/30 p-3.5"
                    data-testid="automation-scope-mode"
                  >
                    <legend className="px-1 text-xs font-semibold text-fg">Which permissions should the app get?</legend>
                    {(
                      [
                        {
                          value: "all",
                          label: "Every automation in the catalog (recommended)",
                          hint: "One admin sign-in covers every built-in automation. Each still starts in Audit and needs your confirmation before Enforce.",
                        },
                        {
                          value: "active",
                          label: "Only automations I've set up",
                          hint: "Least privilege: grants just the write scopes of your active automation policies. On a new tenant that is almost nothing, so each automation you add later needs Grant Missing.",
                        },
                      ] as const
                    ).map((opt) => (
                      <label key={opt.value} className="flex cursor-pointer items-start gap-2 text-xs">
                        <input
                          type="radio"
                          name="automation-scope-mode"
                          value={opt.value}
                          checked={scopeMode === opt.value}
                          onChange={() => setScopeMode(opt.value)}
                          data-testid={`automation-scope-${opt.value}`}
                          className="mt-0.5"
                        />
                        <span>
                          <span className="font-medium text-fg">{opt.label}</span>
                          <span className="mt-0.5 block text-[12px] text-fg-muted">{opt.hint}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="solid"
                      disabled={deployBusy || keyMissing}
                      onClick={() => void startDeploy("create")}
                      data-testid={`deploy-${v.tid}-azure-btn`}
                    >
                      {deployBusy ? "Starting…" : `Deploy ${v.name} App to Entra ID`}
                    </Button>

                  </div>
                </div>
              ) : null}

              {deploySession && (
                <div className="space-y-3 rounded-lg border border-border-subtle bg-surface-2/20 p-4">
                  {deploySession.phase === "awaiting_login" && deploySession.authFlow === "auth-code" && authorizeUrl && (
                    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
                      <p className="text-xs font-semibold text-fg">Sign in as an administrator in the Microsoft window.</p>
                      <Button type="button" variant="outline" size="sm" onClick={() => openAuthorizeWindow(authorizeUrl)}>
                        Open Microsoft sign-in again
                      </Button>
                    </div>
                  )}
                  {deploySession.phase === "awaiting_login" && deploySession.deviceCode && (
                    <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
                      <p className="text-xs font-semibold text-fg">
                        Authorize Entra Provisioning (Global / Privileged Role Admin)
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded border border-border bg-surface px-3 py-1.5 font-mono text-base font-bold tracking-widest text-fg">
                          {deploySession.deviceCode.userCode}
                        </code>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(deploySession.deviceCode!.userCode);
                            setCopiedCode(true);
                            setTimeout(() => setCopiedCode(false), 2000);
                          }}
                        >
                          {copiedCode ? "Copied ✓" : "Copy Code"}
                        </Button>
                        <a
                          href={deploySession.deviceCode.verificationUri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-fg hover:bg-primary/90"
                        >
                          Open Microsoft Login ↗
                        </a>
                      </div>
                    </div>
                  )}

                  <ul className="space-y-1.5 text-xs">
                    {deploySession.steps.map((s) => (
                      <li key={s.id} className="flex items-start justify-between gap-2">
                        <span className={STEP_TONE[s.status]}>
                          <span className="mr-2 font-mono">{STEP_MARK[s.status]}</span>
                          {s.label}
                          {s.detail && <span className="ml-2 text-fg-muted">— {s.detail}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {(deploySession.phase === "succeeded" || deploySession.phase === "failed") && (
                    <div className="flex items-center gap-2 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setDeploySession(null)}
                      >
                        Done
                      </Button>
                      {deploySession.phase === "succeeded" && (
                        <Link
                          href={v.workspaceHref}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {v.doneLabel}
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              )}

            </div>
        </CardContent>
      </Card>
      {variant === "agents" && (
        <p className="text-sm text-fg-muted" data-testid="ai-setup-moved">
          The data notice and the switch to turn investigations on are in{" "}
          <a href="/settings/ai" className="font-medium text-primary underline">Settings → AI</a>.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {configured && <PanelButton label="Permissions" testId={`${variant}-permissions`}>
        <p className="text-xs text-fg-muted">
          {v.permissionsNote}{" "}
          {grantedCount ? "From the last connection test." : "Run a connection test to verify the granted scopes."}
        </p>
        {(grantedCount > 0 || !!configInfo.missingScopes?.length) && (
          <GraphPermissionsTable
            permissions={[
              ...(configInfo.missingScopes ?? []).map((name) => ({ name, status: "missing" as const })),
              ...(configInfo.grantedScopes ?? []).map((name) => ({ name, status: "granted" as const })),
            ]}
            tenantName={configInfo.tenantDisplayName}
            testId={`${variant}-permissions-table`}
          />
        )}
        </PanelButton>}
        {!shared && <PanelButton label="Advanced settings" subtitle="App credentials and certificate" testId={`${variant === "automation" ? "auto" : variant}-seg-advanced`}>
          {configured && <div className="space-y-2">
            {!replaceApp ? <Button variant="outline" size="sm" onClick={() => setReplaceApp(true)}>Replace app…</Button> : <>
              <p className="text-xs text-warning">This creates a new Entra app and replaces the connection when setup finishes.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={deployBusy || keyMissing || Boolean(deploySession && ["awaiting_login", "running"].includes(deploySession.phase))}
                  onClick={() => { void startDeploy("create"); setReplaceApp(false); window.scrollTo(0, 0); }}>Start replacement</Button>
                <Button variant="ghost" size="sm" onClick={() => setReplaceApp(false)}>Cancel</Button>
              </div>
            </>}
          </div>}
          <CardContent className="p-0">
            <div className="space-y-5">
              <div>
                <p className="text-sm font-semibold text-fg">1. Isolated App Credentials</p>
                <p className="text-xs text-fg-muted">
                  Stored under encrypted `{v.prefix}*` vault keys. Tenant ID defaults to your primary M365 Tenant ID if left blank.
                </p>
              </div>
              <div className="max-w-xs">
                <Label htmlFor={`${variant}-auth-mode`}>Sign-in method</Label>
                <Select
                  id={`${variant}-auth-mode`}
                  value={advAuthMode}
                  onChange={(e) => setAdvAuthMode(e.target.value as "certificate" | "secret")}
                  data-testid={`${variant}-auth-mode`}
                >
                  <option value="certificate">Certificate (recommended)</option>
                  <option value="secret">Client secret</option>
                </Select>
              </div>

              {advAuthMode === "certificate" && (
                <div className="space-y-3 rounded-lg border border-border-subtle bg-surface-2/20 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-fg">Dedicated {v.name} X.509 Certificate</p>
                      <p className="text-fg-muted">
                        {certInfo?.present
                          ? `Thumbprint ${certInfo.thumbprint?.slice(0, 16)}… · expires ${certInfo.expiresAt?.slice(0, 10)}`
                          : `No ${v.name} certificate generated yet.`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={certBusy || keyMissing}
                        onClick={() => void generateCert()}
                      >
                        {certBusy ? "Generating…" : certInfo?.present ? "Rotate Certificate" : "Generate Certificate"}
                      </Button>
                      {certInfo?.present && (
                        <>
                          <a
                            href={`/api/integrations/${PROVIDER}/cert?download=1`}
                            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs font-medium text-fg hover:bg-surface-2"
                          >
                            Download .cer
                          </a>
                          {certInfo.scripts && <SetupScriptButton scripts={certInfo.scripts} appName={`${v.name} app`} testId={`${variant}-script`} />}
                        </>
                      )}
                    </div>
                  </div>

                </div>
              )}

              <div className="flex flex-col gap-3">
                <div>
                  <Label>Entra Tenant ID (Optional if shared with Reporting)</Label>
                  <Input
                    value={tenantIdInput}
                    onChange={(e) => setTenantIdInput(e.target.value)}
                    placeholder="00000000-0000-0000-0000-000000000000"
                  />
                </div>
                <div>
                  <Label>{v.name} App Client ID</Label>
                  <Input
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder="00000000-0000-0000-0000-000000000000"
                  />
                </div>
                {advAuthMode === "secret" && (
                  <div className="sm:col-span-2">
                    <Label>{v.name} Client Secret</Label>
                    <div className="relative">
                      <Input
                        type={showSecret ? "text" : "password"}
                        value={secretInput}
                        onChange={(e) => setSecretInput(e.target.value)}
                        placeholder="Paste secret Value"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecret((v) => !v)}
                        className="absolute inset-y-0 right-2.5 flex items-center text-fg-muted hover:text-fg"
                      >
                        {showSecret ? <IconEyeOff className="h-4 w-4" /> : <IconEye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="solid"
                  size="sm"
                  disabled={savingCreds || keyMissing}
                  onClick={() => void saveManualCreds()}
                >
                  {savingCreds ? "Saving…" : `Save ${v.name} Credentials`}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void openConsentUrl()}
                >
                  Open Entra Admin Consent ↗
                </Button>
              </div>
              {credMsg && (
                <p className={`text-xs ${credMsg.startsWith("Error:") ? "text-danger" : "text-success"}`}>
                  {credMsg}
                </p>
              )}

              {auditLog.length > 0 && (
                <div className="space-y-2 border-t border-border-subtle pt-4">
                  <p className="text-xs font-semibold text-fg">Recent {v.name} Security Audit Trail</p>
                  <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle text-xs">
                    {auditLog.slice(0, 5).map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between px-3 py-2">
                        <span className="font-mono text-fg">{entry.action}</span>
                        <span className="text-fg-muted">
                          {entry.outcome.toUpperCase()} · {entry.createdAt.slice(0, 19).replace("T", " ")}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </PanelButton>}
      </div>
    </>
  );
}

