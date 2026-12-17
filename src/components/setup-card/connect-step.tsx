"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { authorizeWindow, openAuthorizeWindow } from "@/lib/authorize-popup";
import type { DeploySessionSnapshot } from "@/services/graph/provisioner";

export const REPORTING = "/settings/integrations/reporting";
const deployPath = (provider: string) => `/api/integrations/${provider}/deploy`;
/** The running deploy, so closing the card or reloading picks it up again. */
const sessionKey = (provider: string) =>
  provider === "microsoft365" ? "argus.setup-card.deploy" : `argus.deploy.${provider}`;

/**
 * The same one-click deploy as Settings → Integrations (Microsoft sign-in as a
 * Global Administrator), on the page where it is needed: setup card step 1 for the
 * reporting app, the catalog for the automation app.
 */
export function ConnectStep({
  connected,
  tenant,
  onConnected,
  provider = "microsoft365",
  label = "Deploy to Microsoft 365",
  handByHandHref = REPORTING,
}: {
  connected: boolean;
  tenant: string;
  onConnected: () => void;
  provider?: string;
  label?: string;
  handByHandHref?: string;
}) {
  const DEPLOY = deployPath(provider);
  const SESSION_KEY = sessionKey(provider);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const [session, setSession] = useState<DeploySessionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [includeDrift, setIncludeDrift] = useState(false);
  const [driftDetailsOpen, setDriftDetailsOpen] = useState(false);

  const poll = useCallback(async (id: string) => {
    const b = await fetch(`${DEPLOY}/${id}`).then((r) => r.json());
    if (!b.success) {
      // Sessions live in memory: a restart forgets them. Start over.
      window.localStorage.removeItem(SESSION_KEY);
      setAuthorizeUrl(null);
      setSession(null);
      return;
    }
    const snapshot = b.data as DeploySessionSnapshot;
    if (snapshot.phase !== "awaiting_login") {
      setAuthorizeUrl(null);
    } else {
      setAuthorizeUrl((previous) => snapshot.authFlow === "auth-code" ? snapshot.authorizeUrl ?? previous : null);
    }
    setSession(snapshot);
  }, [DEPLOY, SESSION_KEY]);

  // Resume a deploy started before the card was closed or the page reloaded.
  useEffect(() => {
    const id = window.localStorage.getItem(SESSION_KEY);
    if (id && !connected) void poll(id);
  }, [connected, poll, SESSION_KEY]);

  // Keep polling while Microsoft sign-in or the deploy itself is in progress.
  useEffect(() => {
    if (!session || (session.phase !== "awaiting_login" && session.phase !== "running")) return;
    const ms = Math.max(3, session.deviceCode?.intervalSec ?? 3) * 1000;
    const t = window.setTimeout(() => void poll(session.id), ms);
    return () => window.clearTimeout(t);
  }, [session, poll]);

  useEffect(() => {
    if (session?.phase !== "succeeded") return;
    window.localStorage.removeItem(SESSION_KEY);
    onConnected();
  }, [session?.phase, onConnected, SESSION_KEY]);

  async function start() {
    const popup = authorizeWindow();
    setBusy(true);
    setError(null);
    setAuthorizeUrl(null);
    try {
      const b = await fetch(`${DEPLOY}/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "create",
          ...(provider === "microsoft365" ? { includeDrift } : {}),
        }),
      }).then((r) => r.json());
      if (!b.success) {
        setError(b.error?.message ?? "Could not start the deployment.");
        return;
      }
      const snap = b.data as DeploySessionSnapshot;
      window.localStorage.setItem(SESSION_KEY, snap.id);
      setSession(snap);
      if (snap.authFlow === "auth-code" && snap.authorizeUrl) {
        setAuthorizeUrl(snap.authorizeUrl);
        popup.go(snap.authorizeUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      popup.done();
    }
  }

  async function copyCode(code: string) {
    await navigator.clipboard?.writeText(code).catch(() => undefined);
    setCopied(true);
  }

  if (connected) {
    return (
      <p className="rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-fg" data-testid="setup-connected">
        ✓ Connected to {tenant}
      </p>
    );
  }

  const handByHand = (
    <p className="text-xs text-fg-muted">
      Can&apos;t sign in as a Global Administrator right now?{" "}
      <a href={handByHandHref} className="font-medium text-primary hover:underline">Set it up by hand</a> or choose Later.
    </p>
  );

  if (session?.phase === "awaiting_login" && session.authFlow === "auth-code") {
    return (
      <div className="space-y-3 rounded-lg border border-border p-4" data-testid="setup-auth-code">
        <p className="text-sm text-fg">Sign in with Microsoft as a Global Administrator. Argus then finishes setting up its app automatically.</p>
        {authorizeUrl ? (
          <>
            <Button onClick={() => openAuthorizeWindow(authorizeUrl)} data-testid="setup-microsoft-sign-in">
              Sign in with Microsoft
            </Button>
            <p className="text-xs text-fg-muted">Complete sign-in in the Microsoft window. This continues on its own.</p>
          </>
        ) : (
          <>
            <p className="text-xs text-fg-muted">Continue in the sign-in window you already opened, or start a new sign-in.</p>
            <Button onClick={() => void start()} disabled={busy} data-testid="setup-restart-sign-in">
              {busy ? "Starting…" : "Start sign-in again"}
            </Button>
          </>
        )}
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      </div>
    );
  }

  if (session?.phase === "awaiting_login" && session.authFlow === "device-code" && session.deviceCode) {
    const { userCode, verificationUri } = session.deviceCode;
    return (
      <div className="space-y-3 rounded-lg border border-border p-4" data-testid="setup-device-code">
        <p className="text-sm text-fg">Open Microsoft sign-in and enter this code:</p>
        <p className="font-mono text-2xl font-semibold tracking-[0.12em] text-fg">{userCode}</p>
        <div className="flex flex-wrap gap-2">
          <a
            href={verificationUri}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-fg hover:bg-primary/90"
          >
            Open Microsoft sign-in ↗
          </a>
          <Button variant="outline" onClick={() => void copyCode(userCode)}>{copied ? "Copied" : "Copy code"}</Button>
        </div>
        <p className="text-xs text-fg-muted">Sign in as a Global Administrator. Argus creates its app and certificate, then continues here.</p>
      </div>
    );
  }

  if (session?.phase === "running") {
    const doneCount = session.steps.filter((s) => s.status === "done").length;
    const current = session.steps.find((s) => s.status === "running");
    return (
      <div className="space-y-2 rounded-lg border border-border p-4" role="status" data-testid="setup-deploying">
        <p className="text-sm font-medium text-fg">Setting up Argus in your tenant…</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-border/60">
          <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((doneCount / session.steps.length) * 100)}%` }} />
        </div>
        <p className="text-xs text-fg-muted">
          Step {Math.min(doneCount + 1, session.steps.length)} of {session.steps.length}: {current?.label ?? "Finishing"}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {session?.phase === "failed" && (
        <p className="text-sm text-danger" role="alert">{session.error ?? "The deployment failed."}</p>
      )}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {provider === "microsoft365" && (
        <div className="rounded-lg border border-border bg-surface-2 p-3 text-xs">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={includeDrift}
              onChange={(e) => setIncludeDrift(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
              data-testid="setup-include-drift"
            />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block text-sm font-medium text-fg">Watch for security setting changes</span>
              <span className="block text-fg-muted">
                Alerts you if MFA, admin roles, or tenant security rules change. Uses the Reporting app.
              </span>
            </span>
          </label>
          <button
            type="button"
            onClick={() => setDriftDetailsOpen((v) => !v)}
            className="mt-2 pl-6 text-xs font-medium text-primary-press hover:underline"
          >
            {driftDetailsOpen ? "Hide permission details ▾" : "What permissions does this add? ▸"}
          </button>
          {driftDetailsOpen && (
            <p className="mt-1.5 ml-6 rounded border border-border-subtle bg-bg px-2.5 py-2 font-mono text-[11px] leading-relaxed text-fg-2">
              Reporting app: adds ConfigurationMonitoring.ReadWrite.All (create drift monitors) and read-only policy and audit scopes.
              <br />
              Microsoft&apos;s UTCM service principal (it reads your settings for drift): read-only Graph scopes for Entra and Intune,
              Exchange.ManageAsApp, and the Global Reader and Security Reader roles. Read-only, nothing that can change settings.
            </p>
          )}
        </div>
      )}
      <Button onClick={() => void start()} disabled={busy} data-testid="setup-deploy">
        {busy ? "Starting…" : session?.phase === "failed" ? "Try again" : label}
      </Button>
      {handByHand}
    </div>
  );
}
