"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { GUID_RE } from "@/lib/validation";
import { AppRows, ExtraRoleRows, IntegrationStatusBadge, isExpired, PanelCard, PanelRow, UpdateAppPanel, type ExtraRole, type IntegrationShell } from "./integration-layout";
import { tier0Permissions } from "@/lib/tier0-permissions";
import { IconEye, IconEyeOff } from "@/components/icons";
import { Button, Input, Label, LinkButton, Select } from "@/components/ui/primitives";
import { SetupScriptButton } from "./setup-script-panel";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { DeployProgress, useDeploySession } from "@/components/deploy-progress";
import { GraphPermissionsTable } from "@/components/graph-permissions-table";
import { HighRiskNote } from "@/components/high-risk";
import { AGENTS_APP, AUTOMATION_APP, DRIFT_APP } from "@/services/graph/entra-apps";
import { formatDay, REPORTING_SETTINGS } from "@/lib/integration-settings";

/** Automation, AI Agents and Drift Monitoring share the controls for their dedicated Entra apps. */
const VARIANTS = {
  automation: {
    provider: AUTOMATION_APP.provider,
    prefix: AUTOMATION_APP.vaultPrefix,
    tid: "automation",
    name: "Automation",
    appName: AUTOMATION_APP.defaultAppName,
    intro: "Automations use this app to make changes in your tenant. A change is made only by an automation that you set to Enforce.",
    can: "Read and change only what the automations need",
    cannot: "Change anything while an automation is in Audit",
    // What an admin loses while the connection is broken.
    broken: "automations can’t run",
    incomplete: "some automations may fail",
    workspaceHref: "/dashboard",
    workspaceLabel: "Open Dashboard",
    permissionsNote: "This app uses separate Microsoft Graph permissions for your configured automations.",
  },
  agents: {
    provider: AGENTS_APP.provider,
    prefix: AGENTS_APP.vaultPrefix,
    tid: "agents",
    name: "AI Agents",
    appName: AGENTS_APP.defaultAppName,
    intro: "AI investigations read Microsoft 365 through this app. It never gets a permission that writes.",
    can: "Read what the report catalog reads",
    cannot: "Change any setting in your tenant",
    broken: "investigations can’t run",
    incomplete: "investigations may miss data",
    workspaceHref: "/settings/ai",
    workspaceLabel: "Open AI settings",
    permissionsNote: "The AI Agents app only requests Microsoft Graph read permissions.",
  },
  drift: {
    provider: DRIFT_APP.provider,
    prefix: DRIFT_APP.vaultPrefix,
    tid: "drift",
    name: "Drift Monitoring",
    appName: DRIFT_APP.defaultAppName,
    intro: "Argus watches your Microsoft 365 settings and tells you when one changes. Drift never changes a setting itself.",
    can: "Read your settings and the sign-in and audit logs, and manage its own change monitors in Microsoft 365",
    cannot: "Change any setting in your tenant",
    broken: "changes aren’t found",
    incomplete: "some changes may not be found",
    workspaceHref: "/drift",
    workspaceLabel: "Open Drift",
    permissionsNote: "The Drift Monitoring app manages its own change monitors (ConfigurationMonitoring.ReadWrite.All) and reads everything else.",
  },
} as const;

export type DedicatedAppVariant = keyof typeof VARIANTS;

type ConnStatus = "connected" | "disconnected" | "error";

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

interface AppConfig {
  tenantDisplayName?: string;
  appDisplayName?: string;
  permissionsReadable?: boolean;
  grantedScopes?: string[];
  missingScopes?: string[];
  activeMissingScopes?: string[];
  /** Microsoft's monitoring service, which drift reads settings through. */
  companionSp?: { present: boolean; missingScopes: string[] };
}

/** Permissions the app or Microsoft's monitoring service still needs for what is turned on. */
function missingCount(c: AppConfig): number {
  if (c.permissionsReadable === false) return 0;
  return (c.activeMissingScopes ?? c.missingScopes ?? []).length + (c.companionSp?.missingScopes.length ?? 0);
}

type SubPanel = "permissions" | "update" | "advanced";

export function DedicatedIntegration({
  variant, consent, shell,
}: { variant: DedicatedAppVariant; consent: { ok: boolean; text: string } | null; shell: IntegrationShell }) {
  const v = VARIANTS[variant];
  const PROVIDER = v.provider;
  const [keyMissing, setKeyMissing] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [failureReason, setFailureReason] = useState<string | null>(null);
  const [replaceApp, setReplaceApp] = useState(false);
  const [sub, setSub] = useState<SubPanel | null>(null);
  const [extraRoles, setExtraRoles] = useState<ExtraRole[]>([]);
  const [scopeMode, setScopeMode] = useState<"all" | "active">("all");
  const [advAuthMode, setAdvAuthMode] = useState<"certificate" | "secret">("certificate");
  // Drift only: true when provisioned alongside Reporting in Initial Setup.
  const [driftAppChoice, setDriftAppChoice] = useState<"reporting" | "dedicated" | null>(null);
  const shared = variant === "drift" && driftAppChoice === "reporting";

  const [status, setStatus] = useState<ConnStatus>("disconnected");
  const [configured, setConfigured] = useState(false);
  const [authMode, setAuthMode] = useState<"certificate" | "secret" | "none">("none");
  const [configInfo, setConfigInfo] = useState<AppConfig>({});

  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);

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

  const refreshState = useCallback(() =>
    Promise.all([
      fetch("/api/vault").then((r) => r.json()),
      fetch("/api/integrations").then((r) => r.json()),
      fetch(`/api/integrations/${PROVIDER}/cert`).then((r) => r.json()),
      fetch(`/api/integrations/${PROVIDER}/audit`).then((r) => r.json()),
      variant === "drift" ? fetch(`/api/integrations/${PROVIDER}/app`).then((r) => r.json()) : null,
    ]).then(([vaultRes, intRes, certRes, auditRes, appRes]) => {
    if (appRes?.success) {
      setDriftAppChoice(appRes.data.app);
      setExtraRoles(appRes.data.extraRoles ?? []);
    }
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
      const rec = (intRes.data as Array<{ provider: string; status: ConnStatus; errorMessage?: string | null; config?: AppConfig }>).find(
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
    }), [PROVIDER, variant]);

  const refreshPage = useCallback(() =>
    refreshState().then(() => setLoadError(false), () => setLoadError(true)), [refreshState]);

  useEffect(() => {
    void refreshPage();
  }, [refreshPage]);

  const deploy = useDeploySession(PROVIDER, refreshPage);

  function startDeploy(mode: "create" | "upgrade", scopes?: "all" | "active") {
    setSub(null);
    setReplaceApp(false);
    setTestNote(null);
    // The scope choice is shown for a new app only; an update lets the server default to "active".
    const chosen = scopes ?? (mode === "create" ? scopeMode : undefined);
    void deploy.start({ mode, ...(chosen ? { scopeMode: chosen } : {}) });
  }

  async function runConnectionTest() {
    setTesting(true);
    setTestNote(null);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/test`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setTestNote({ ok: false, text: body.error?.message ?? "The connection test failed." });
        setStatus("error");
      } else {
        await refreshPage();
        setTestNote(body.data.ok ? { ok: true, text: "Tested just now." } : { ok: false, text: "Tested just now. It found a problem." });
      }
    } catch {
      setTestNote({ ok: false, text: "Could not complete the connection test. Try again." });
    } finally {
      setTesting(false);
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

  const granted = configInfo.grantedScopes ?? [];
  const missing = configInfo.missingScopes ?? [];
  const lacking = missingCount(configInfo);
  const certExpired = authMode === "certificate" && isExpired(certInfo?.expiresAt);
  const failed = configured && (status === "error" || certExpired);
  // A new sign-in fixes these two; for anything else the reason says what to do.
  const fix = !failed ? null : certExpired ? "renew" : lacking > 0 || configInfo.companionSp?.present === false ? "add" : null;
  const addWord = missing.length === 1 ? "it" : "them";
  const tier0 = variant === "automation" ? tier0Permissions(granted) : [];
  const canDeploy = !deploy.starting && !deploy.running && !keyMissing;

  const failure = certExpired
    ? `The certificate expired on ${formatDay(certInfo!.expiresAt!)}, so ${v.broken}.`
    : lacking > 0
      ? `${lacking} ${lacking === 1 ? "permission is" : "permissions are"} missing, so ${v.incomplete}.`
      : failureReason ?? "The last check failed. Test the connection for details.";

  const message = !ready ? (
    <p className="text-fg-muted">{loadError ? "" : "Loading…"}</p>
  ) : !configured ? (
    shared ? (
      <p className="text-fg-muted" data-testid="drift-needs-reporting">
        Connect Microsoft 365 Reporting first. Drift runs on that app.{" "}
        <Link href={REPORTING_SETTINGS} className="text-primary-press underline">Set up Reporting</Link>
      </p>
    ) : (
      <p className="text-fg-muted">
        Setup creates an app for Argus in your Entra tenant. You sign in to Microsoft once, as a Global Administrator.
      </p>
    )
  ) : failed ? (
    <>
      <p role="alert" className="break-words text-danger">{failure}</p>
      {fix && (
        <p className="text-fg-muted">
          {shared
            ? "To fix it, open Microsoft 365 Reporting and use Update app: Drift runs on that app."
            : `To ${fix === "renew" ? "renew it" : `add ${addWord}`}, sign in to Microsoft as a Global Administrator.`}
        </p>
      )}
    </>
  ) : (
    <p className="text-fg-muted">{status === "connected" ? "Working. The last check passed." : "Not checked yet. Test the connection to see that it works."}</p>
  );

  return (
    <SidePanel
      {...shell}
      subtitle={shared ? "Optional · runs on the Reporting app" : shell.subtitle}
      wide
      footer={
        <PanelActions onCancel={shell.onClose} cancelLabel="Close">
          {!ready || deploy.running ? null : configured ? (
            <LinkButton href={v.workspaceHref} variant={failed ? "outline" : "solid"} data-testid={`${v.tid}-open-workspace`}>{v.workspaceLabel}</LinkButton>
          ) : shared ? null : (
            <Button type="button" variant="solid" disabled={!canDeploy} onClick={() => startDeploy("create")} data-testid={`deploy-${v.tid}-azure-btn`}>
              {deploy.starting ? "Starting…" : `Set up ${v.name}`}
            </Button>
          )}
        </PanelActions>
      }
    >
      <p className="text-sm leading-relaxed text-fg-muted">{v.intro}</p>

      <PanelCard
        title="Connection"
        testId={`${v.tid}-integration-card`}
        aside={ready && <IntegrationStatusBadge configured={configured} health={failed ? "error" : status} testId={`m365-${v.tid}-status`} />}
        intro={
          <>
            {message}
            {loadError && (
              <p role="alert" className="text-danger">
                Could not load connection details.{" "}
                <button type="button" className="underline" onClick={() => { setLoadError(false); void refreshPage(); }}>Retry</button>
              </p>
            )}
            {keyMissing && <p role="alert" className="text-danger">ARGUS_MASTER_KEY is not set. Credentials cannot be encrypted.</p>}
            {consent && !testNote && (
              <p role={consent.ok ? "status" : "alert"} data-testid="dedicated-consent-result" className={consent.ok ? "text-fg-muted" : "break-words text-danger"}>
                {consent.ok ? consent.text : `Admin consent was not granted: ${consent.text}`}
              </p>
            )}
            {deploy.error && <p role="alert" className="break-words text-danger">{deploy.error}</p>}
            {ready && configured && (
              <div className="flex flex-wrap items-center gap-2">
                {fix && (shared ? (
                  <LinkButton href={REPORTING_SETTINGS} variant="solid" size="sm">Open Reporting</LinkButton>
                ) : (
                  <Button type="button" variant="solid" size="sm" disabled={!canDeploy} onClick={() => startDeploy("upgrade")} data-testid={`${v.tid}-fix-btn`}>
                    {fix === "renew" ? "Sign in and renew it" : `Sign in and add ${addWord}`}
                  </Button>
                ))}
                <Button type="button" variant="outline" size="sm" disabled={testing} onClick={() => void runConnectionTest()}>
                  {testing ? "Testing…" : "Test connection"}
                </Button>
                {testNote && <span role="status" className={testNote.ok ? "text-xs text-success" : "text-xs text-danger"}>{testNote.text}</span>}
              </div>
            )}
          </>
        }
      >
        {ready && configured && (
          <>
            <AppRows app={configInfo.appDisplayName ?? (shared ? "The Reporting app" : v.appName)} tenant={configInfo.tenantDisplayName}
              authMode={authMode} certExpiresAt={certInfo?.expiresAt} />
            <PanelRow label="Permissions" onOpen={() => setSub("permissions")} testId={`${variant}-permissions`}>
              {granted.length + missing.length === 0
                ? "Test the connection to see them"
                : missing.length === 0
                  ? `${granted.length}, all granted`
                  : <span className={failed && lacking > 0 ? "text-danger" : undefined}>{granted.length} of {granted.length + missing.length} granted</span>}
            </PanelRow>
            <ExtraRoleRows roles={extraRoles} />
            {/* Delivery is shared with reports: no separate sender or recipients for automations. */}
            {variant === "automation" && (
              <PanelRow label="Emails" testId="automation-shared-delivery">
                Sent from the reporting mailbox. <Link href="/alerts" className="text-primary-press underline">Alerts</Link> decide who gets them
              </PanelRow>
            )}
          </>
        )}
        {ready && !configured && !shared && (
          <div data-testid={`${v.tid}-scope-note`} className="divide-y divide-border-subtle">
            <PanelRow label="It can">{v.can}</PanelRow>
            <PanelRow label="It can’t">{v.cannot}</PanelRow>
          </div>
        )}
      </PanelCard>

      {deploy.session && (
        <DeployProgress session={deploy.session}>
          <Button type="button" variant="outline" size="sm" onClick={deploy.clear}>Done</Button>
        </DeployProgress>
      )}

      {tier0.length > 0 && (
        <HighRiskNote testId="automation-tier0-note">
          This app holds {tier0.join(", ")}, so it can give itself or anyone more access. Protect it like a Global Admin:
          certificate only, a Conditional Access policy for the app, and alerts on its sign-ins.
        </HighRiskNote>
      )}

      {ready && !configured && variant === "automation" && !deploy.session && (
        <fieldset className="space-y-3 rounded-lg border border-border-subtle bg-surface px-5 pb-4 pt-2 shadow-sm" data-testid="automation-scope-mode">
          <legend className="px-1 text-sm font-semibold text-fg">Which permissions should the app get?</legend>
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
                hint: "The fewest permissions. On a new tenant that is almost none, so you sign in again for each automation you add later.",
              },
            ] as const
          ).map((opt) => (
            <label key={opt.value} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name="automation-scope-mode"
                value={opt.value}
                checked={scopeMode === opt.value}
                onChange={() => setScopeMode(opt.value)}
                data-testid={`automation-scope-${opt.value}`}
                className="mt-1"
              />
              <span>
                <span className="font-medium text-fg">{opt.label}</span>
                <span className="mt-0.5 block text-xs text-fg-muted">{opt.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {ready && !shared && (
        <PanelCard>
          {configured && (
            <PanelRow label="Update app" onOpen={() => setSub("update")} testId={`${v.tid}-redeploy-btn`}>New certificate and any missing permissions</PanelRow>
          )}
          <PanelRow label="Advanced" onOpen={() => setSub("advanced")} testId={`${variant === "automation" ? "auto" : variant}-seg-advanced`}>
            {configured ? "Replace the app, or use your own certificate or secret" : "Use an app you created yourself"}
          </PanelRow>
        </PanelCard>
      )}

      {variant === "agents" && (
        <p className="text-sm text-fg-muted" data-testid="ai-setup-moved">
          The data notice and the switch to turn investigations on are in{" "}
          <Link href="/settings/ai" className="text-primary-press underline">Settings → AI</Link>.
        </p>
      )}

      {sub === "update" && (
        <UpdateAppPanel
          testId={`${v.tid}-update`}
          busy={!canDeploy}
          onClose={() => setSub(null)}
          onStart={() => startDeploy("upgrade")}
          text={
            <>
              <p>You sign in to Microsoft as a Global Administrator. Argus then updates this same app: it adds a new certificate and any permission that is missing.</p>
              <p>Nothing is removed{variant === "drift" ? ", and paused drift packs stay paused" : ""}.</p>
            </>
          }
        />
      )}

      {sub === "permissions" && (
        <SidePanel title="Permissions" onClose={() => setSub(null)} testId={`${variant}-permissions-panel`} wide
          footer={
            <PanelActions onCancel={() => setSub(null)} cancelLabel="Close">
              {missing.length > 0 && !shared && (
                <Button type="button" variant="solid" disabled={!canDeploy} onClick={() => startDeploy("upgrade", "all")} data-testid={`${v.tid}-add-permissions`}>
                  Sign in and add {addWord}
                </Button>
              )}
            </PanelActions>
          }>
          <p className="text-sm text-fg-muted">
            {v.permissionsNote} {granted.length ? "From the last connection test." : "Test the connection to see them."}
          </p>
          {granted.length + missing.length > 0 && (
            <GraphPermissionsTable
              permissions={[
                ...missing.map((name) => ({ name, status: "missing" as const })),
                ...granted.map((name) => ({ name, status: "granted" as const })),
              ]}
              tenantName={configInfo.tenantDisplayName}
              testId={`${variant}-permissions-table`}
            />
          )}
        </SidePanel>
      )}

      {sub === "advanced" && (
        <SidePanel title="Advanced" subtitle="App, certificate and client secret" onClose={() => setSub(null)}
          testId={`${variant === "automation" ? "auto" : variant}-seg-advanced-panel`} wide
          footer={<PanelActions onCancel={() => setSub(null)} cancelLabel="Close">{null}</PanelActions>}>
          {configured && (
            <div className="space-y-2">
              {!replaceApp ? <Button variant="outline" size="sm" onClick={() => setReplaceApp(true)}>Replace app…</Button> : <>
                <p className="text-sm text-warning">This creates a new app in Entra and replaces the connection when setup finishes.</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setReplaceApp(false)}>Cancel</Button>
                  <Button variant="outline" size="sm" disabled={!canDeploy} onClick={() => startDeploy("create")}>Start replacement</Button>
                </div>
              </>}
            </div>
          )}
            <div className="space-y-5">
              <div>
                <p className="text-sm font-semibold text-fg">Use your own app</p>
                <p className="text-xs text-fg-muted">
                  Saved encrypted, only for {v.name}. Leave the tenant ID empty to use the Reporting app&apos;s tenant.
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
                      <p className="font-semibold text-fg">{v.name} certificate</p>
                      <p className="text-fg-muted">
                        {certInfo?.present
                          ? `Thumbprint ${certInfo.thumbprint?.slice(0, 16)}… · expires ${certInfo.expiresAt?.slice(0, 10)}`
                          : "No certificate yet."}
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
                        {certBusy ? "Generating…" : certInfo?.present ? "Replace certificate" : "Create certificate"}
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
                  <Label>Tenant ID (optional)</Label>
                  <Input
                    value={tenantIdInput}
                    onChange={(e) => setTenantIdInput(e.target.value)}
                    placeholder="00000000-0000-0000-0000-000000000000"
                  />
                </div>
                <div>
                  <Label>{v.name} app client ID</Label>
                  <Input
                    value={clientIdInput}
                    onChange={(e) => setClientIdInput(e.target.value)}
                    placeholder="00000000-0000-0000-0000-000000000000"
                  />
                </div>
                {advAuthMode === "secret" && (
                  <div>
                    <Label>{v.name} client secret</Label>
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
                  {savingCreds ? "Saving…" : "Save credentials"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void openConsentUrl()}
                >
                  Open admin consent in Entra ↗
                </Button>
              </div>
              {credMsg && (
                <p className={`text-xs ${credMsg.startsWith("Error:") ? "text-danger" : "text-success"}`}>
                  {credMsg}
                </p>
              )}

              {auditLog.length > 0 && (
                <div className="space-y-2 border-t border-border-subtle pt-4">
                  <p className="text-xs font-semibold text-fg">Recent changes to this app</p>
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
        </SidePanel>
      )}
    </SidePanel>
  );
}
