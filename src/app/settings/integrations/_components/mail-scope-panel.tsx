"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardContent } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { authorizeWindow, openAuthorizeWindow } from "@/lib/authorize-popup";
import type { MailScopeReport, ScopeState } from "@/services/graph/mail-scope";
import type { DeploySessionSnapshot } from "@/services/graph/provisioner";

const DEPLOY = "/api/integrations/microsoft365/deploy";

interface RecentSend {
  id: string;
  kind: string;
  sender: string;
  recipients: string[];
  subject: string;
  graphRequestId: string | null;
  status: "accepted" | "bounced";
  bounceCode: string | null;
  bounceDiagnostic: string | null;
  createdAt: string;
}

export interface MailScopeView {
  scope: MailScopeReport | null;
  recent: RecentSend[];
}

/** `short` is the row's value on the Reporting panel. */
export const MAIL_SCOPE_STATE: Record<ScopeState, { label: string; short: string; tone: string; text: string }> = {
  scoped: { label: "Limited to the sender mailbox", short: "Only the sender mailbox", tone: "text-success", text: "Argus can read only its sender mailbox(es) and nothing else." },
  pending: {
    label: "Not active yet",
    short: "The limit is not active yet",
    tone: "text-warning",
    text: "Argus can't read its sender mailbox yet, so it can't see bounces. A new limit takes 30 minutes to 2 hours to apply.",
  },
  "too-broad": {
    label: "Too broad",
    short: "Too broad: can open other mailboxes",
    tone: "text-danger",
    text: "Argus can read other people's mailboxes. Remove tenant-wide Mail.Read from its app in Entra ID.",
  },
  unknown: { label: "Unknown", short: "Unknown", tone: "text-fg-muted", text: "No sender mailbox, or no other mailbox to compare with." },
};

/** Is Argus limited to its sender mailbox(es)? `onLoaded` keeps the row that opened this in step. */
export function MailScopePanel({ onLoaded }: { onLoaded?: (view: MailScopeView) => void }) {
  const [scope, setScope] = useState<MailScopeReport | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<DeploySessionSnapshot | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);

  const load = useCallback(() =>
    fetch("/api/integrations/microsoft365/mail-scope")
      .then((r) => r.json())
      .then((b) => {
        if (b.success) {
          setScope(b.data.scope);
          onLoaded?.(b.data);
          if (b.data.scopeError) setError(b.data.scopeError);
        } else setError(b.error?.message ?? "Could not check mail access.");
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false)), [onLoaded]);

  const checkAgain = useCallback(() => {
    setBusy(true);
    setError(null);
    return load();
  }, [load]);

  useEffect(() => {
    void load();
  }, [load]);

  // Apply or update the limit: an admin signs in once (device code or Microsoft sign-in); Argus's app never holds this right.
  async function applyLimit() {
    setError(null);
    const popup = authorizeWindow();
    try {
      const b = await fetch(`${DEPLOY}/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "scope" }),
      }).then((r) => r.json());
      if (b.success) {
        setSession(b.data);
        setAuthorizeUrl(b.data.authorizeUrl ?? null);
        if (b.data.authorizeUrl) popup.go(b.data.authorizeUrl);
      } else setError(b.error?.message ?? "Could not start the sign-in.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      popup.done();
    }
  }

  useEffect(() => {
    if (!session || session.phase === "succeeded" || session.phase === "failed") return;
    const waitMs = Math.max(3, session.deviceCode?.intervalSec ?? 3) * 1000;
    let active = true;
    let t = 0;
    const poll = async () => {
      const res = await fetch(`${DEPLOY}/${session.id}`).catch(() => null);
      const b = await res?.json().catch(() => null);
      if (!active) return;
      if (b?.success) {
        setSession(b.data);
        if (b.data.phase === "succeeded") void checkAgain();
      } else if (res?.status === 404) {
        // Sign-ins live in memory: a restart forgets them, so asking again can't help.
        setSession(null);
        setAuthorizeUrl(null);
        setError("Argus no longer has this sign-in. Start it again.");
      } else {
        // A dropped request or a server error says nothing about the sign-in: ask again.
        t = window.setTimeout(poll, waitMs);
      }
    };
    t = window.setTimeout(poll, waitMs);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [session, checkAgain]);

  const scopeStep = session?.steps.find((st) => st.id === "mailscope");

  const s = scope ? MAIL_SCOPE_STATE[scope.state] : null;
  return (
    <Card data-testid="mail-scope-panel">
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-fg-muted">Argus sends from, and reads bounces in, only the sender mailbox(es) you configure.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void checkAgain()} disabled={busy}>{busy ? "Checking…" : "Check again"}</Button>
            <Button size="sm" onClick={() => void applyLimit()} disabled={Boolean(session && session.phase !== "failed" && session.phase !== "succeeded")} data-testid="mail-scope-apply">
              {scope?.state === "scoped" ? "Update the limit" : "Limit to sender mailbox"}
            </Button>
          </div>
        </div>

        {session?.phase === "awaiting_login" && session.deviceCode && (
          <div className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="mail-scope-device-code">
            <p className="text-fg">Sign in as a Global Administrator: open the page and enter this code.</p>
            <p className="font-mono text-xl font-semibold tracking-[0.12em] text-fg">{session.deviceCode.userCode}</p>
            <a href={session.deviceCode.verificationUri} target="_blank" rel="noreferrer" className="text-sm font-medium text-primary hover:underline">
              Open Microsoft sign-in ↗
            </a>
          </div>
        )}
        {session?.phase === "awaiting_login" && session.authFlow === "auth-code" && authorizeUrl && (
          <div className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="mail-scope-auth-code">
            <p className="text-fg">Sign in as an administrator in the Microsoft window. This page updates when you finish.</p>
            <button type="button" onClick={() => openAuthorizeWindow(authorizeUrl)} className="text-sm font-medium text-primary hover:underline">
              Open Microsoft sign-in again
            </button>
          </div>
        )}
        {session && session.phase !== "awaiting_login" && scopeStep?.detail && (
          <p className={cn("text-xs", session.phase === "failed" ? "text-danger" : "text-fg-muted")} role="status">
            {session.phase === "failed" ? session.error ?? scopeStep.detail : scopeStep.detail}
          </p>
        )}

        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        {s && scope && (
          <div className="space-y-1.5 text-sm" data-testid="mail-scope-state" data-state={scope.state}>
            <p className={cn("font-medium", s.tone)}>{s.label}</p>
            <p className="text-xs text-fg-muted">{s.text}</p>
            <ul className="text-xs text-fg-muted">
              {scope.senders.map((x) => (
                <li key={x.address}>{x.readable ? "✓" : "○"} {x.address}</li>
              ))}
              {scope.probe && <li>{scope.probe.readable ? "✗ can read" : "✓ refused"} {scope.probe.address} (another mailbox, as proof)</li>}
            </ul>
            {scope.sendTenantWide && (
              <p className="text-xs text-warning" data-testid="mail-send-tenant-wide">
                Mail.Send is granted for the whole tenant in Entra ID, so Argus could send as any mailbox. Limit it to the sender mailbox.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The latest emails Argus sent, and which ones came back. */
export function RecentEmails({ recent }: { recent: RecentSend[] }) {
  if (recent.length === 0) return <p className="text-sm text-fg-muted">No emails sent yet.</p>;
  return (
    <ul className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface text-sm" data-testid="mail-recent">
      {recent.map((m) => (
        <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5">
          <span className="min-w-0 break-words text-fg">{m.subject} → {m.recipients.join(", ")}</span>
          {m.status === "bounced" ? (
            <span className="text-xs text-danger" title={m.bounceDiagnostic ?? undefined}>Bounced: {m.bounceCode}</span>
          ) : (
            <span className="text-xs text-fg-muted">Accepted{m.graphRequestId ? ` · request ${m.graphRequestId.slice(0, 8)}` : ""}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
