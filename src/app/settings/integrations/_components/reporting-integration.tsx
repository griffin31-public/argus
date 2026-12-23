"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CapabilityPanel } from "@/components/capability-panel";
import { isEmailAddress } from "@/lib/email";
import { GUID_RE } from "@/lib/validation";
import { formatDay, integrationPanelHref } from "@/lib/integration-settings";
import { STARTER_REPORTS } from "@/lib/starter-pack";
import {
  IconTrash,
  IconSend,
  IconPlus,
  IconEye,
  IconEyeOff,
  IconRefresh,
} from "@/components/icons";
import { Button, Input, Label, LinkButton, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { GraphConsent } from "@/components/graph-consent";
import { DeployProgress, useDeploySession } from "@/components/deploy-progress";
import {
  AppRows,
  ExtraRoleRows,
  IntegrationStatusBadge,
  isExpired,
  PanelCard,
  PanelRow,
  UpdateAppPanel,
  type ExtraRole,
  type IntegrationShell,
} from "./integration-layout";
import { MAIL_SCOPE_STATE, MailScopePanel, RecentEmails, type MailScopeView } from "./mail-scope-panel";
import { SetupScriptButton } from "./setup-script-panel";
import type { DeploySessionSnapshot } from "@/services/graph/provisioner";

interface Webhook {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  lastDeliveryStatus: string | null;
}

interface AuditEntry {
  id: string;
  action: string;
  outcome: "success" | "partial" | "error";
  detail: Record<string, unknown>;
  createdAt: string;
}

interface VaultState {
  masterKeyPresent: boolean;
  configured: boolean;
  authMode?: "certificate" | "secret" | "none";
  entries: { key: string; masked: string }[];
}

interface IntegrationRecord {
  provider: string;
  status: ConnStatus;
  errorMessage?: string | null;
  config?: {
    provisionedWithReporting?: boolean;
    app?: string;
    tenantDisplayName?: string;
    primaryDomain?: string;
    appDisplayName?: string;
    authMode?: "certificate" | "secret" | "none";
    certExpiresAt?: string | null;
    certThumbprint?: string | null;
    grantedScopes?: string[];
    missingScopes?: string[];
  };
}

interface TenantMailboxItem {
  id: string;
  displayName: string;
  address: string;
  userPrincipalName: string;
  hasLicense: boolean;
}

interface MailboxWorkspaceState {
  configuredMailbox: string | null;
  fromAddress: string | null;
  primaryDomain: string | null;
  suggestedDedicatedAddress: string;
  sharedMailboxScript: string;
  mailboxes: TenantMailboxItem[];
  error: string | null;
}

interface CertInfo {
  present: boolean;
  thumbprint: string | null;
  expiresAt: string | null;
  certPem: string | null;
  scripts: { azCli: string; powerShell: string } | null;
}

type ConnStatus = "connected" | "disconnected" | "error";

const PROVIDER = "microsoft365";

const DRIFT_PROVIDER = "microsoft365-drift";

type SubPanel = "permissions" | "sender" | "mail-access" | "recent-emails" | "webhooks" | "update" | "starter" | "advanced";

export function ReportingIntegration({ showConsent, shell }: { showConsent: boolean; shell: IntegrationShell }) {
  // Back from Microsoft: the outcome is shown with the permissions.
  const [sub, setSub] = useState<SubPanel | null>(showConsent ? "permissions" : null);
  const [replaceApp, setReplaceApp] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [syncSeq, setSyncSeq] = useState(0);

  // Vault & credentials
  const [vault, setVault] = useState<VaultState | null>(null);
  const [integration, setIntegration] = useState<IntegrationRecord | null>(null);
  const [advAuthMode, setAdvAuthMode] = useState<"certificate" | "secret">("certificate");
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [showSecret, setShowSecret] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [credMsg, setCredMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnStatus>("disconnected");
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Drift can run on this app too: then its extra role is this app's business.
  const [drift, setDrift] = useState<{ status: ConnStatus; roles: ExtraRole[] } | null>(null);
  const [mailScope, setMailScope] = useState<MailScopeView | null>(null);

  const [starterBusy, setStarterBusy] = useState(false);
  const [starterMsg, setStarterMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Sender mailbox + certificate
  const [mailboxData, setMailboxData] = useState<MailboxWorkspaceState | null>(null);
  const [mailboxMode, setMailboxMode] = useState<"existing" | "create">("existing");
  const [selectedExistingMailbox, setSelectedExistingMailbox] = useState("");
  const [dedicatedAddress, setDedicatedAddress] = useState("");
  const [dedicatedDisplayName, setDedicatedDisplayName] = useState("Argus Reports");
  const [generatedMailboxScript, setGeneratedMailboxScript] = useState<string | null>(null);
  const [mailboxMsg, setMailboxMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [mailboxBusy, setMailboxBusy] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState("");
  const [testEmailBusy, setTestEmailBusy] = useState(false);
  const [testEmailMsg, setTestEmailMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [certInfo, setCertInfo] = useState<CertInfo | null>(null);
  const [certBusy, setCertBusy] = useState(false);

  // Permissions & audit
  const [permLastCheck, setPermLastCheck] = useState<string | null>(null);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);

  // Webhooks
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [hookMsg, setHookMsg] = useState<string | null>(null);

  const loadVault = useCallback(() => fetch("/api/vault").then(async (res) => {
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error("Could not load saved credentials");
    if (body.success) {
      setVault(body.data);
      if (body.data?.configured && body.data?.authMode === "secret") {
        setAdvAuthMode("secret");
      }
    }
  }), []);

  const loadIntegration = useCallback(() => fetch("/api/integrations").then(async (res) => {
    const body = await res.json();
    if (!res.ok || !body.success) throw new Error("Could not load reporting status");
    if (body.success) {
      const m365 = (body.data as IntegrationRecord[]).find((i) => i.provider === PROVIDER) ?? null;
      setIntegration(m365);
      if (m365) setStatus(m365.status);
      const row = (body.data as IntegrationRecord[]).find((i) => i.provider === DRIFT_PROVIDER);
      if (row?.config?.provisionedWithReporting || row?.config?.app === "reporting") {
        const app = await fetch(`/api/integrations/${DRIFT_PROVIDER}/app`).then((r) => r.json()).catch(() => null);
        // Drift may have got its own app since: then it has its own panel.
        setDrift(app?.success && app.data.app !== "reporting" ? null : { status: row.status, roles: app?.data?.extraRoles ?? [] });
      } else setDrift(null);
    }
  }), []);

  const loadPermissions = useCallback(() => fetch("/api/settings/permissions").then(async (res) => {
    const body = await res.json();
    if (body.success) {
      setPermLastCheck(body.data.lastCheck);
    }
  }), []);

  const loadWebhooks = useCallback(() => fetch(`/api/integrations/${PROVIDER}/webhooks`).then(async (res) => {
    const body = await res.json();
    if (body.success) setWebhooks(body.data);
  }), []);

  const loadAudit = useCallback(() => fetch(`/api/integrations/${PROVIDER}/audit`).then(async (res) => {
    const body = await res.json();
    if (body.success) setAuditLog(body.data);
  }), []);

  const loadCert = useCallback(() => fetch(`/api/integrations/${PROVIDER}/cert`).then(async (res) => {
    const body = await res.json();
    if (body.success) setCertInfo(body.data);
  }), []);

  const loadMailboxes = useCallback(() => fetch(`/api/integrations/${PROVIDER}/mailboxes`).then(async (res) => {
    const body = await res.json();
    if (body.success) {
      const d = body.data as MailboxWorkspaceState;
      setMailboxData(d);
      setSelectedExistingMailbox((prev) => prev || d.configuredMailbox || d.mailboxes[0]?.address || "");
      setDedicatedAddress((prev) => prev || d.suggestedDedicatedAddress);
    }
  }), []);

  const loadMailScope = useCallback(() => fetch(`/api/integrations/${PROVIDER}/mail-scope`).then(async (res) => {
    const body = await res.json();
    if (body.success) setMailScope(body.data);
  }).catch(() => undefined), []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadVault(), loadIntegration(), loadPermissions(), loadAudit(), loadCert(), loadMailboxes()]);
  }, [loadVault, loadIntegration, loadPermissions, loadAudit, loadCert, loadMailboxes]);

  const refreshPage = useCallback(() =>
    Promise.all([refreshAll(), loadWebhooks()]).then(() => setLoadError(false), () => setLoadError(true)), [refreshAll, loadWebhooks]);

  useEffect(() => {
    void refreshPage();
    // On its own: it asks Exchange, so it can be slow.
    void loadMailScope();
  }, [refreshPage, loadMailScope]);

  const onConsentSynced = useCallback(() => void refreshPage(), [refreshPage]);

  const deploy = useDeploySession<DeploySessionSnapshot>(PROVIDER, async (done) => {
    const r = done.phase === "succeeded" ? done.result : undefined;
    if (r) {
      if (r.dedicatedMailboxAddress) setDedicatedAddress(r.dedicatedMailboxAddress);
      if (r.sharedMailboxScript) setGeneratedMailboxScript(r.sharedMailboxScript);
      if (r.mailbox) {
        setSelectedExistingMailbox(r.mailbox);
        setTestEmailTo((prev) => prev || r.mailbox);
      } else if (r.candidateMailboxes?.[0]?.address) {
        setSelectedExistingMailbox(r.candidateMailboxes[0].address);
      }
      if (r.dedicatedMailboxExists) setMailboxMode("existing");
      else if (r.mailboxMode === "create") setMailboxMode("create");
    }
    await refreshPage();
    void loadMailScope();
    setSyncSeq((n) => n + 1);
  });

  function startDeploy(mode: "create" | "upgrade") {
    setSub(null);
    setReplaceApp(false);
    setTestNote(null);
    // Drift on this app needs its permissions too.
    void deploy.start({ mode, ...(drift ? { includeDrift: true } : {}) });
  }

  async function generateLocalCert() {
    setCertBusy(true);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/cert`, { method: "POST" });
      const body = await res.json();
      if (body.success) {
        setCertInfo(body.data);
        await loadVault();
      }
    } finally {
      setCertBusy(false);
    }
  }

  async function deployStarterPack() {
    setStarterBusy(true);
    setStarterMsg(null);
    try {
      const res = await fetch("/api/onboarding/starter-pack", { method: "POST" });
      const body = await res.json();
      if (!body.success) throw new Error(body.error?.message ?? "Could not add the reports.");
      const { createdCount, skippedCount } = body.data as { createdCount: number; skippedCount: number };
      setStarterMsg({ ok: true, text: `Added ${createdCount}.${skippedCount ? ` ${skippedCount} were already there.` : ""}` });
    } catch (e) {
      setStarterMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setStarterBusy(false);
    }
  }

  async function saveSelectedMailbox(address: string) {
    const target = address.trim();
    if (!isEmailAddress(target)) {
      setMailboxMsg({ ok: false, text: "Enter a valid sender email address." });
      return;
    }
    setMailboxBusy(true);
    setMailboxMsg(null);
    try {
      const checkRes = await fetch(`/api/integrations/${PROVIDER}/mailboxes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "verify", address: target }),
      });
      const checkBody = await checkRes.json();
      if (checkBody.success && checkBody.data.exists) {
        setMailboxMsg({ ok: true, text: `${checkBody.data.note} Saved as active sender.` });
        await refreshAll();
        return;
      }
      if (vault?.configured && checkBody.success && !checkBody.data.exists) {
        setMailboxMsg({ ok: false, text: checkBody.data.note });
        return;
      }
      const saveRes = await fetch(`/api/integrations/${PROVIDER}/mailboxes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "select", address: target, syncFromAddress: true }),
      });
      const saveBody = await saveRes.json();
      if (saveBody.success) {
        setMailboxMsg({ ok: true, text: `Saved ${target} as sender mailbox.` });
        await refreshAll();
      } else {
        setMailboxMsg({ ok: false, text: saveBody.error?.message ?? "Failed to save mailbox." });
      }
    } finally {
      setMailboxBusy(false);
    }
  }

  async function verifyDedicatedMailbox() {
    const target = dedicatedAddress.trim();
    if (!isEmailAddress(target)) {
      setMailboxMsg({ ok: false, text: "Enter a valid email address for the dedicated mailbox." });
      return;
    }
    setMailboxBusy(true);
    setMailboxMsg(null);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/mailboxes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          address: target,
          displayName: dedicatedDisplayName.trim() || "Argus Reports",
        }),
      });
      const body = await res.json();
      if (!body.success) {
        setMailboxMsg({ ok: false, text: body.error?.message ?? "Verification failed." });
        return;
      }
      if (body.data.script) setGeneratedMailboxScript(body.data.script);
      setMailboxMsg({
        ok: Boolean(body.data.exists),
        text: body.data.exists
          ? `${body.data.note} Activated as Argus sender mailbox.`
          : `${body.data.note} Open View setup script, run it in Exchange Online PowerShell, then click Verify again.`,
      });
      if (body.data.exists) await refreshAll();
    } finally {
      setMailboxBusy(false);
    }
  }

  async function sendTestEmail() {
    const to = testEmailTo.trim();
    if (!isEmailAddress(to)) {
      setTestEmailMsg({ ok: false, text: "Enter a valid recipient email for the test send." });
      return;
    }
    setTestEmailBusy(true);
    setTestEmailMsg(null);
    try {
      const activeFrom =
        mailboxMode === "create"
          ? dedicatedAddress.trim() || mailboxData?.configuredMailbox || undefined
          : selectedExistingMailbox.trim() || mailboxData?.configuredMailbox || undefined;
      const res = await fetch(`/api/integrations/${PROVIDER}/mailboxes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "test-send", from: activeFrom, to }),
      });
      const body = await res.json();
      if (body.success) {
        setTestEmailMsg({ ok: true, text: `Sent test email from ${body.data.from} → ${body.data.to}.` });
        await loadAudit();
      } else {
        setTestEmailMsg({ ok: false, text: body.error?.message ?? "Test email failed." });
      }
    } finally {
      setTestEmailBusy(false);
    }
  }

  function validateField(key: string, raw: string): string | null {
    const v = raw.trim();
    if (!v) return null;
    if ((key === "tenantId" || key === "clientId") && !GUID_RE.test(v)) return "Must be a valid UUID/GUID";
    if (key === "mailbox" && !isEmailAddress(v)) return "Must be a valid email address";
    return null;
  }

  async function saveCreds() {
    setCredMsg(null);
    const allowedKeys = advAuthMode === "certificate" ? ["tenantId", "clientId"] : ["tenantId", "clientId", "clientSecret"];
    const updates = Object.fromEntries(
      Object.entries(values).filter(([k, v]) => allowedKeys.includes(k) && v.trim() !== ""),
    );
    if (Object.keys(updates).length === 0) {
      setCredMsg("Error: Enter at least one credential field to update.");
      return;
    }
    const errs: Record<string, string> = {};
    for (const [k, v] of Object.entries(updates)) {
      const err = validateField(k, v);
      if (err) errs[k] = err;
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setCredMsg("Error: Fix invalid fields before saving.");
      return;
    }

    setSavingCreds(true);
    setFieldErrors({});
    try {
      const res = await fetch("/api/vault", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updates),
      });
      const body = await res.json();
      if (body.success) {
        setCredMsg("Saved — encrypted at rest.");
        setValues({});
        await refreshAll();
        setSyncSeq((s) => s + 1);
      } else {
        if (body.error?.fields) setFieldErrors(body.error.fields);
        setCredMsg(`Error: ${body.error?.message ?? "Save failed"}`);
      }
    } catch (e) {
      setCredMsg(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingCreds(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    setTestNote(null);
    try {
      const res = await fetch("/api/vault/test", { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setTestNote({ ok: false, text: body.error?.message ?? "The connection test failed." });
        setStatus("error");
      } else {
        await refreshPage();
        setSyncSeq((n) => n + 1);
        setTestNote(body.data.ok ? { ok: true, text: "Tested just now." } : { ok: false, text: "Tested just now. It found a problem." });
      }
    } catch {
      setTestNote({ ok: false, text: "Could not complete the connection test. Try again." });
    } finally {
      setTesting(false);
    }
  }

  async function addWebhook() {
    if (!url.trim()) return;
    setBusy(true);
    setHookMsg(null);
    try {
      const res = await fetch(`/api/integrations/${PROVIDER}/webhooks`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name || "Webhook", url }),
      });
      const body = await res.json();
      if (body.success) {
        setName("");
        setUrl("");
        await loadWebhooks();
      } else setHookMsg(body.error?.message ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  async function removeWebhook(id: string) {
    await fetch(`/api/integrations/${PROVIDER}/webhooks/${id}`, { method: "DELETE" });
    await loadWebhooks();
  }
  async function testWebhook(id: string) {
    const res = await fetch(`/api/integrations/${PROVIDER}/webhooks/${id}/test`, { method: "POST" });
    const body = await res.json();
    setHookMsg(body.success ? `Test → ${body.data.status}` : `Test failed: ${body.error?.message}`);
    await loadWebhooks();
  }

  const keyMissing = vault ? !vault.masterKeyPresent : false;
  const authMode = vault?.authMode ?? integration?.config?.authMode ?? "none";
  const primaryDomain = integration?.config?.primaryDomain;
  const configured = Boolean(vault?.configured);
  const ready = vault !== null;
  const granted = integration?.config?.grantedScopes ?? [];
  const missing = integration?.config?.missingScopes ?? [];
  const reason = integration?.errorMessage;
  const certExpired = authMode === "certificate" && isExpired(certInfo?.expiresAt);
  const failed = configured && (status === "error" || certExpired);
  // The list can be from an older test: it explains a failure only when the reason is about scopes.
  const lacking = status === "connected" || reason?.startsWith("Missing") ? missing.length : 0;
  const fix = !configured ? null : certExpired ? "renew" : lacking > 0 ? "add" : null;
  const addWord = missing.length === 1 ? "it" : "them";
  const canDeploy = !deploy.starting && !deploy.running && !keyMissing;
  const senderAddress = mailboxData?.fromAddress || mailboxData?.configuredMailbox;
  const bounced = mailScope?.recent.filter((m) => m.status === "bounced").length ?? 0;
  const closeSub = () => setSub(null);

  const visibleCredFields = [
    { key: "tenantId", label: "Entra ID Tenant ID", secret: false },
    { key: "clientId", label: "Entra ID Client ID", secret: false },
    ...(advAuthMode === "secret" ? [{ key: "clientSecret", label: "Entra ID Client Secret", secret: true }] : []),
  ];

  const message = !ready ? (
    <p className="text-fg-muted">{loadError ? "" : "Loading…"}</p>
  ) : !configured ? (
    <p className="text-fg-muted">
      Setup creates an app for Argus in your Entra tenant. You sign in to Microsoft once, as a Global Administrator.
    </p>
  ) : certExpired || lacking > 0 || failed ? (
    <>
      <p role="alert" className={`break-words ${failed ? "text-danger" : "text-warning"}`}>
        {certExpired
          ? `The certificate expired on ${formatDay(certInfo!.expiresAt!)}, so reports can’t run and no email is sent.`
          : lacking > 0
            ? `${lacking} ${lacking === 1 ? "permission is" : "permissions are"} missing, so some reports may fail.`
            : reason || "The last check failed. Test the connection for details."}
      </p>
      {fix && <p className="text-fg-muted">To {fix === "renew" ? "renew it" : `add ${addWord}`}, sign in to Microsoft as a Global Administrator.</p>}
    </>
  ) : (
    <p className="text-fg-muted">{status === "connected" ? "Working. The last check passed." : "Not checked yet. Test the connection to see that it works."}</p>
  );

  return (
    <SidePanel
      {...shell}
      wide
      footer={
        <PanelActions onCancel={shell.onClose} cancelLabel="Close">
          {!ready || deploy.running ? null : configured ? (
            <LinkButton href="/catalog" variant={failed ? "outline" : "solid"} data-testid="reporting-open-workspace">Open Catalog</LinkButton>
          ) : (
            <Button type="button" variant="solid" disabled={!canDeploy} onClick={() => startDeploy("create")} data-testid="deploy-azure-btn">
              {deploy.starting ? "Starting…" : "Set up Reporting"}
            </Button>
          )}
        </PanelActions>
      }
    >
      <p className="text-sm leading-relaxed text-fg-muted">Argus reads Microsoft 365 through this app, and sends its emails from one mailbox.</p>

      <PanelCard
        title="Connection"
        testId="reporting-integration-card"
        aside={ready && <IntegrationStatusBadge configured={configured} health={failed ? "error" : status} testId="m365-status" />}
        intro={
          <>
            {message}
            {loadError && (
              <p role="alert" className="text-danger">
                Could not load every connection detail.{" "}
                <button type="button" className="underline" onClick={() => { setLoadError(false); void refreshPage(); }}>Retry</button>
              </p>
            )}
            {keyMissing && <p role="alert" className="text-danger">ARGUS_MASTER_KEY is not set. Credentials cannot be encrypted.</p>}
            {deploy.error && <p role="alert" className="break-words text-danger">{deploy.error}</p>}
            {ready && configured && (
              <div className="flex flex-wrap items-center gap-2">
                {fix && (
                  <Button type="button" variant="solid" size="sm" disabled={!canDeploy} onClick={() => startDeploy("upgrade")} data-testid="reporting-fix-btn">
                    {fix === "renew" ? "Sign in and renew it" : `Sign in and add ${addWord}`}
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => void testConnection()} disabled={testing || keyMissing}>
                  {testing ? "Testing…" : "Test connection"}
                </Button>
                {testNote && <span role="status" className={testNote.ok ? "text-xs text-success" : "text-xs text-danger"} data-testid="connection-result">{testNote.text}</span>}
              </div>
            )}
          </>
        }
      >
        {ready && configured && (
          <>
            <AppRows app={integration?.config?.appDisplayName ?? "Argus M365"}
              tenant={[integration?.config?.tenantDisplayName, primaryDomain].filter(Boolean).join(", ")}
              authMode={authMode} certExpiresAt={certInfo?.expiresAt} />
            <PanelRow label="Permissions" onOpen={() => setSub("permissions")} testId="reporting-permissions">
              {granted.length + missing.length === 0
                ? "Test the connection to see them"
                : missing.length === 0
                  ? `${granted.length}, all granted`
                  : <span className={lacking > 0 ? "text-warning" : undefined}>{granted.length} of {granted.length + missing.length} granted</span>}
            </PanelRow>
            {drift && (
              <PanelRow label="Drift" testId="reporting-drift">
                {drift.status === "error"
                  ? <span className="text-danger">Needs attention. Use Update app to add what it needs, or see </span>
                  : "Runs on this app too. "}
                <Link href={drift.status === "error" ? integrationPanelHref("drift") : "/drift"} className="text-primary-press underline">
                  {drift.status === "error" ? "Drift Monitoring" : "Open Drift"}
                </Link>
              </PanelRow>
            )}
            {drift && <ExtraRoleRows roles={drift.roles} />}
          </>
        )}
        {ready && !configured && (
          <>
            <PanelRow label="It can">Read what the reports need, and send email from the mailbox you choose</PanelRow>
            <PanelRow label="It can’t">Change any setting in your tenant</PanelRow>
            <PanelRow label="Permissions" onOpen={() => setSub("permissions")} testId="reporting-permissions">See the full list</PanelRow>
          </>
        )}
      </PanelCard>

      {deploy.session && (
        <DeployProgress session={deploy.session}>
          {deploy.session.phase === "succeeded" && deploy.session.result && (
            <p className="text-fg-muted">
              Connected to {deploy.session.result.tenantDisplayName}.{" "}
              {deploy.session.result.mailbox ? `Emails are sent from ${deploy.session.result.mailbox}.` : "Choose the mailbox that emails are sent from."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={deploy.clear}>Done</Button>
            {deploy.session.phase === "succeeded" && (
              <Button type="button" variant="outline" size="sm" onClick={() => setSub("sender")}>Send a test email</Button>
            )}
          </div>
        </DeployProgress>
      )}

      {ready && configured && (
        <PanelCard title="Email" testId="reporting-email-card">
          <PanelRow label="Sender" onOpen={() => setSub("sender")} testId="reporting-sender">
            {senderAddress ?? (mailboxData ? <span className="text-danger">Not set, so no email is sent</span> : "Loading…")}
          </PanelRow>
          <PanelRow label="Mail access" onOpen={() => setSub("mail-access")} testId="reporting-mail-access">
            {!mailScope
              ? "Loading…"
              : mailScope.scope
                ? <span className={mailScope.scope.state === "scoped" ? undefined : MAIL_SCOPE_STATE[mailScope.scope.state].tone}>{MAIL_SCOPE_STATE[mailScope.scope.state].short}</span>
                : "Not checked"}
          </PanelRow>
          <PanelRow label="Last emails" onOpen={() => setSub("recent-emails")} testId="reporting-recent-emails">
            {!mailScope ? "Loading…" : mailScope.recent.length === 0 ? "None sent yet" : (
              <>{mailScope.recent.length} sent, {bounced ? <span className="text-danger">{bounced} bounced</span> : "none bounced"}</>
            )}
          </PanelRow>
          <PanelRow label="Webhooks" onOpen={() => setSub("webhooks")} testId="webhooks-advanced">
            {webhooks.length ? webhooks.map((w) => w.name).join(", ") : "None"}
          </PanelRow>
        </PanelCard>
      )}

      {ready && (
        <PanelCard>
          {configured && (
            <>
              <PanelRow label="Update app" onOpen={() => setSub("update")} testId="reporting-redeploy-btn">New certificate and any missing permissions</PanelRow>
              <PanelRow label="Starter reports" onOpen={() => { setStarterMsg(null); setSub("starter"); }} testId="reporting-starter">
                Add {STARTER_REPORTS.length} basic reports to Jobs
              </PanelRow>
            </>
          )}
          <PanelRow label="Advanced" onOpen={() => setSub("advanced")} testId="seg-advanced">
            {configured ? "Replace the app, or use your own certificate or secret" : "Use an app you created yourself"}
          </PanelRow>
        </PanelCard>
      )}

      {sub === "update" && (
        <UpdateAppPanel testId="reporting-update" busy={!canDeploy} onClose={closeSub} onStart={() => startDeploy("upgrade")}
          text={
            <>
              <p>You sign in to Microsoft as a Global Administrator. Argus then updates this same app: it adds a new certificate and any permission that is missing.</p>
              <p>Nothing is removed, and the sender mailbox stays the same{drift ? ". Paused drift packs stay paused" : ""}.</p>
            </>
          }
        />
      )}

      {sub === "starter" && (
        <SidePanel title="Starter reports" subtitle="A first set of reports for Jobs" onClose={closeSub} testId="starter-panel"
          footer={
            <PanelActions onCancel={closeSub} cancelLabel="Close">
              <Button type="button" variant="solid" disabled={starterBusy || starterMsg?.ok} onClick={() => void deployStarterPack()} data-testid="deploy-starter-pack">
                {starterBusy ? "Adding…" : `Add ${STARTER_REPORTS.length} reports`}
              </Button>
            </PanelActions>
          }>
          <PanelCard>
            {STARTER_REPORTS.map((r) => (
              <div key={r.reportType} className="px-5 py-3 text-sm">
                <p className="text-fg">{r.label}</p>
                <p className="text-xs text-fg-muted">{r.what}. {r.schedulePreset === "daily" ? "Every day" : "Every week"}.</p>
              </div>
            ))}
          </PanelCard>
          {starterMsg && (
            <p role="status" className={`text-sm ${starterMsg.ok ? "text-success" : "text-danger"}`}>
              {starterMsg.text} {starterMsg.ok && <Link href="/jobs" className="text-primary-press underline">Open Jobs</Link>}
            </p>
          )}
        </SidePanel>
      )}

      {sub === "permissions" && (
        <SidePanel title="Permissions" onClose={closeSub} testId="reporting-permissions-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
          <CapabilityPanel />
                <div className="space-y-3" data-testid="permissions-panel">
                  <GraphConsent variant="full" refreshKey={syncSeq} onSynced={onConsentSynced} />

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs">
                    <span className="text-fg-muted">
                      Last checked: <span className="tabular-nums text-fg">{permLastCheck ? new Date(permLastCheck).toLocaleString() : "never"}</span>
                    </span>
                  </div>

                  {auditLog.length > 0 && (
                    <div data-testid="audit-log">
                      <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                        {auditLog.map((a) => {
                          const errText = typeof a.detail?.error === "string" ? a.detail.error : null;
                          return (
                            <li key={a.id} className="px-3 py-2 text-[12px]">
                              <div className="flex items-center justify-between gap-3">
                                <span className="font-mono text-fg-muted/80">{new Date(a.createdAt).toLocaleString()}</span>
                                <span className="truncate font-medium text-fg">{a.action}</span>
                                <span
                                  className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                                    a.outcome === "success"
                                      ? "bg-success/10 text-success border-success/20"
                                      : a.outcome === "partial"
                                        ? "bg-warning/10 text-warning border-warning/20"
                                        : "bg-danger/10 text-danger border-danger/20"
                                  }`}
                                >
                                  {a.outcome}
                                </span>
                              </div>
                              {errText && <p className="mt-1 text-[11px] text-danger">{errText}</p>}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>

        </SidePanel>
      )}

      {sub === "sender" && (
        <SidePanel title="Sender" subtitle="The mailbox Argus sends its emails from" onClose={closeSub} testId="reporting-sender-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
                <div className="space-y-4" data-testid="sender-mailbox-panel">
                  <div className="max-w-xs">
                    <Label htmlFor="m365-mailbox-mode">Sender mailbox</Label>
                    <Select
                      id="m365-mailbox-mode"
                      value={mailboxMode}
                      onChange={(e) => setMailboxMode(e.target.value as "existing" | "create")}
                      data-testid="m365-mailbox-mode"
                    >
                      <option value="existing">Use an existing mailbox</option>
                      <option value="create">Create a dedicated shared mailbox</option>
                    </Select>
                  </div>

                  {mailboxMode === "existing" ? (
                    <div className="flex flex-col gap-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <Label>Tenant mailboxes</Label>
                          <button
                            type="button"
                            onClick={() => void loadMailboxes()}
                            className="mb-1 inline-flex items-center gap-1 text-[12px] text-fg-muted hover:text-fg"
                          >
                            <IconRefresh className="h-3 w-3" /> Refresh
                          </button>
                        </div>
                        <Select
                          value={selectedExistingMailbox}
                          onChange={(e) => setSelectedExistingMailbox(e.target.value)}
                          data-testid="existing-mailbox-select"
                          disabled={!mailboxData?.mailboxes?.length}
                        >
                          {!mailboxData?.mailboxes?.length ? (
                            <option value="">No mailboxes loaded</option>
                          ) : (
                            mailboxData.mailboxes.map((m) => (
                              <option key={m.id} value={m.address}>
                                {m.displayName} ({m.address}){m.hasLicense ? "" : " — shared/unlicensed"}
                              </option>
                            ))
                          )}
                        </Select>
                      </div>
                      <div>
                        <Label>Or enter mailbox address</Label>
                        <Input
                          value={selectedExistingMailbox}
                          onChange={(e) => setSelectedExistingMailbox(e.target.value)}
                          placeholder={primaryDomain ? `alerts@${primaryDomain}` : "alerts@contoso.com"}
                          data-testid="existing-mailbox-input"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="solid"
                        size="sm"
                        className="self-start"
                        disabled={mailboxBusy || keyMissing || !selectedExistingMailbox.trim()}
                        onClick={() => void saveSelectedMailbox(selectedExistingMailbox)}
                        data-testid="save-existing-mailbox"
                      >
                        {mailboxBusy ? "Verifying…" : "Verify & Save"}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-3">
                        <div>
                          <Label>Dedicated shared mailbox address</Label>
                          <Input
                            value={dedicatedAddress}
                            onChange={(e) => setDedicatedAddress(e.target.value)}
                            placeholder={primaryDomain ? `argus@${primaryDomain}` : "argus@yourdomain.com"}
                            data-testid="dedicated-mailbox-address"
                          />
                        </div>
                        <div>
                          <Label>Display name</Label>
                          <Input
                            value={dedicatedDisplayName}
                            onChange={(e) => setDedicatedDisplayName(e.target.value)}
                            placeholder="Argus Reports"
                            data-testid="dedicated-mailbox-name"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="solid"
                          size="sm"
                          className="self-start"
                          disabled={mailboxBusy || keyMissing || !dedicatedAddress.trim()}
                          onClick={() => void verifyDedicatedMailbox()}
                          data-testid="verify-dedicated-mailbox"
                        >
                          {mailboxBusy ? "Checking…" : "Verify & activate"}
                        </Button>
                      </div>

                      {(generatedMailboxScript || mailboxData?.sharedMailboxScript) && (
                        <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-2/20 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-fg-muted">
                              Exchange Online PowerShell creates the free Shared Mailbox and scopes <code className="font-mono text-fg">Mail.Send</code> to it.
                            </p>
                            <div className="flex items-center gap-2">
                              <SetupScriptButton
                                scripts={{ powerShell: generatedMailboxScript ?? mailboxData?.sharedMailboxScript ?? "" }}
                                appName="Sender shared mailbox"
                                testId="mailbox-script"
                                description="Run it in Exchange Online PowerShell. It creates the free shared mailbox and lets Argus send only from it."
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {mailboxMsg && (
                    <p className={`text-xs ${mailboxMsg.ok ? "text-success" : "text-warning"}`} data-testid="mailbox-feedback">
                      {mailboxMsg.ok ? "✓" : "!"} {mailboxMsg.text}
                    </p>
                  )}

                  <div className="flex flex-wrap items-end gap-3 border-t border-border-subtle pt-3">
                    <div className="min-w-[220px] flex-1">
                      <Label>Send verification email</Label>
                      <Input
                        type="email"
                        value={testEmailTo}
                        onChange={(e) => setTestEmailTo(e.target.value)}
                        placeholder="you@yourdomain.com"
                        data-testid="mailbox-test-to"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={testEmailBusy || !testEmailTo.trim() || !vault?.configured}
                      onClick={() => void sendTestEmail()}
                      data-testid="mailbox-test-send"
                    >
                      <IconSend className="h-3.5 w-3.5" /> {testEmailBusy ? "Sending…" : "Send test email"}
                    </Button>
                    {testEmailMsg && (
                      <span className={`text-xs ${testEmailMsg.ok ? "text-success" : "text-danger"}`} data-testid="mailbox-test-result">
                        {testEmailMsg.ok ? "✓" : "✕"} {testEmailMsg.text}
                      </span>
                    )}
                  </div>
                </div>
        </SidePanel>
      )}

      {sub === "mail-access" && (
        <SidePanel title="Mail access" subtitle="Which mailboxes Argus can open" onClose={closeSub} testId="reporting-mail-access-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
          <MailScopePanel onLoaded={setMailScope} />
        </SidePanel>
      )}

      {sub === "recent-emails" && (
        <SidePanel title="Last emails" onClose={closeSub} testId="reporting-recent-emails-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
          <RecentEmails recent={mailScope?.recent ?? []} />
        </SidePanel>
      )}

      {sub === "webhooks" && (
        <SidePanel title="Webhooks" subtitle="Optional: post run results to Teams, Slack or any URL" onClose={closeSub} testId="webhooks-advanced-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
            <div className="space-y-4">
              <p className="text-sm text-fg-muted">
                Argus posts the result of a run here, with the full report. A failed delivery is tried 3 times.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[140px] flex-1">
                  <Label>Name</Label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Slack" />
                </div>
                <div className="min-w-[200px] flex-[2]">
                  <Label>Webhook URL</Label>
                  <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/…" />
                </div>
                <Button onClick={() => void addWebhook()} disabled={busy} className="mb-0.5">
                  <IconPlus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
              {hookMsg && <p className="text-xs text-fg-muted">{hookMsg}</p>}
              <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                {webhooks.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-fg-muted/60">No webhooks configured yet.</p>
                ) : (
                  webhooks.map((w) => (
                    <div key={w.id} className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-2/30">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg">{w.name}</p>
                        <p className="truncate font-mono text-[12px] text-fg-muted/60">{w.url}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        {w.lastDeliveryStatus && (
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                              w.lastDeliveryStatus === "success"
                                ? "bg-success/10 text-success border-success/20"
                                : "bg-danger/10 text-danger border-danger/20"
                            }`}
                          >
                            {w.lastDeliveryStatus}
                          </span>
                        )}
                        <Button variant="ghost" size="icon" title="Test" onClick={() => void testWebhook(w.id)}>
                          <IconSend className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" title="Delete" onClick={() => void removeWebhook(w.id)}>
                          <IconTrash className="h-3.5 w-3.5 text-danger" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
        </SidePanel>
      )}

      {sub === "advanced" && (
        <SidePanel title="Advanced" subtitle="App, certificate and client secret" onClose={closeSub} testId="seg-advanced-panel" wide
          footer={<PanelActions onCancel={closeSub} cancelLabel="Close">{null}</PanelActions>}>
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
                <div className="space-y-4" data-testid="manual-creds-panel">
                  <div>
                    <p className="text-sm font-semibold text-fg">Use your own app</p>
                    <p className="text-xs text-fg-muted">Create the app in Entra yourself, then save its IDs here. They are saved encrypted.</p>
                  </div>
                  <div className="max-w-xs">
                    <Label htmlFor="m365-auth-mode">Sign-in method</Label>
                    <Select
                      id="m365-auth-mode"
                      value={advAuthMode}
                      onChange={(e) => setAdvAuthMode(e.target.value as "certificate" | "secret")}
                      data-testid="m365-auth-mode"
                    >
                      <option value="certificate">Certificate (recommended)</option>
                      <option value="secret">Client secret</option>
                    </Select>
                  </div>

                  {advAuthMode === "certificate" && (
                    <div className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-2/20 p-3.5" data-testid="advanced-cert-panel">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-medium text-fg">
                            {certInfo?.present ? "Certificate ready" : "No certificate yet"}
                          </span>
                          {certInfo?.present && certInfo.thumbprint && (
                            <p className="font-mono text-[11px] text-fg-muted">
                              Thumbprint: {certInfo.thumbprint} · expires {certInfo.expiresAt?.slice(0, 10)}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="button" variant="outline" size="sm" disabled={certBusy || keyMissing} onClick={() => void generateLocalCert()}>
                            {certBusy ? "Generating…" : certInfo?.present ? "Replace certificate" : "Create certificate"}
                          </Button>
                          {certInfo?.present && (
                            <>
                              <a
                                href={`/api/integrations/${PROVIDER}/cert?download=1`}
                                download
                                className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs font-medium text-fg hover:bg-surface-2"
                              >
                                Download .cer
                              </a>
                              {certInfo.scripts && <SetupScriptButton scripts={certInfo.scripts} appName="Microsoft 365 reporting app" testId="m365-script" />}
                            </>
                          )}
                        </div>
                      </div>

                    </div>
                  )}

                  <div className="flex flex-col gap-4">
                    {visibleCredFields.map((f) => {
                      const current = vault?.entries.find((e) => e.key === f.key);
                      return (
                        <div key={f.key}>
                          <Label>
                            {f.label}
                            {current && <span className="ml-2 font-mono text-[11px] text-fg-muted/60">stored: {current.masked}</span>}
                          </Label>
                          <div className="relative">
                            <Input
                              type={f.secret && !showSecret ? "password" : "text"}
                              value={values[f.key] ?? ""}
                              placeholder={current ? "•••••• (unchanged)" : ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setValues((v) => ({ ...v, [f.key]: val }));
                                if (fieldErrors[f.key]) {
                                  setFieldErrors((fe) => {
                                    const next = { ...fe };
                                    delete next[f.key];
                                    return next;
                                  });
                                }
                              }}
                              onBlur={(e) => {
                                const err = validateField(f.key, e.target.value);
                                setFieldErrors((fe) => {
                                  const next = { ...fe };
                                  if (err) next[f.key] = err;
                                  else delete next[f.key];
                                  return next;
                                });
                              }}
                              disabled={keyMissing}
                              data-testid={`cred-${f.key}`}
                            />
                            {f.secret && (
                              <button
                                type="button"
                                onClick={() => setShowSecret((s) => !s)}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg transition-colors"
                              >
                                {showSecret ? <IconEyeOff className="h-4 w-4" /> : <IconEye className="h-4 w-4" />}
                              </button>
                            )}
                          </div>
                          {fieldErrors[f.key] && <p className="mt-1 text-[12px] text-danger">{fieldErrors[f.key]}</p>}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant="solid" size="sm" onClick={() => void saveCreds()} disabled={savingCreds || keyMissing} data-testid="save-creds">
                      {savingCreds ? "Saving…" : "Save credentials"}
                    </Button>
                    {credMsg && <span className={`text-xs ${credMsg.startsWith("Error") ? "text-danger" : "text-fg-muted"}`}>{credMsg}</span>}
                  </div>

                </div>

        </SidePanel>
      )}
    </SidePanel>
  );
}
