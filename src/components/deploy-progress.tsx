"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { authorizeWindow, openAuthorizeWindow } from "@/lib/authorize-popup";

type StepStatus = "pending" | "running" | "done" | "error";

/** What every Microsoft sign-in session (deploy, update, give a role) reports while it runs. */
export interface DeploySessionView {
  id: string;
  mode: string;
  phase: "awaiting_login" | "running" | "succeeded" | "failed";
  authFlow?: "device-code" | "auth-code";
  authorizeUrl?: string;
  steps: Array<{ id: string; label: string; status: StepStatus; detail?: string; correlationId?: string }>;
  deviceCode?: { userCode: string; verificationUri: string; expiresAt: string; intervalSec: number };
  error?: string;
}

const STEP_MARK: Record<StepStatus, string> = { pending: "○", running: "◌", done: "✓", error: "✕" };
const STEP_TONE: Record<StepStatus, string> = {
  pending: "text-fg-muted/60",
  running: "text-info",
  done: "text-success",
  error: "text-danger",
};

const isRunning = (s: DeploySessionView | null) => s?.phase === "awaiting_login" || s?.phase === "running";

/** Start a sign-in session for one integration and follow it to the end. */
export function useDeploySession<S extends DeploySessionView = DeploySessionView>(
  provider: string,
  onSettled: (session: S) => void | Promise<void>,
) {
  const [session, setSession] = useState<S | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  }, [onSettled]);

  // Call it on the click itself: browsers block a sign-in window that opens later.
  async function start(body: Record<string, unknown>) {
    const popup = authorizeWindow();
    setStarting(true);
    setError(null);
    try {
      const res = await fetch(`/api/integrations/${provider}/deploy/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const b = await res.json();
      if (b.success) {
        setSession(b.data);
        if (b.data.authorizeUrl) popup.go(b.data.authorizeUrl);
      } else setError(b.error?.message ?? "Could not start the Microsoft sign-in.");
    } catch {
      setError("Could not reach Argus. Try again.");
    } finally {
      setStarting(false);
      popup.done();
    }
  }

  const clear = useCallback(() => {
    setSession(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!session || !isRunning(session)) return;
    const waitMs = session.phase === "awaiting_login" ? (session.deviceCode?.intervalSec ?? 4) * 1000 : 1200;
    let active = true;
    let timer = 0;
    const poll = async () => {
      const res = await fetch(`/api/integrations/${provider}/deploy/${session.id}`).catch(() => null);
      const b = await res?.json().catch(() => null);
      if (!active) return;
      if (b?.success) {
        const next = b.data as S;
        setSession(next);
        if (!isRunning(next)) void settled.current(next);
      } else if (res?.status === 404) {
        // Sessions live in memory: a restart forgets them, so asking again can't help.
        setSession(null);
        setError("Argus no longer has this sign-in. Start it again.");
      } else {
        // A dropped request or a server error says nothing about the sign-in: ask again.
        timer = window.setTimeout(poll, waitMs);
      }
    };
    timer = window.setTimeout(poll, waitMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [provider, session]);

  return { session, starting, running: isRunning(session), error, start, clear };
}

/** The Microsoft sign-in step and the list of what Argus is doing. */
export function DeployProgress({
  session,
  testId = "deploy-progress",
  children,
}: {
  session: DeploySessionView;
  testId?: string;
  /** What to offer once it ended. */
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const { deviceCode, authorizeUrl } = session;
  const waiting = session.phase === "awaiting_login";

  return (
    <div className="space-y-4 rounded-lg border border-border-subtle bg-surface p-5 text-sm shadow-sm" data-testid={testId}>
      {waiting && authorizeUrl && (
        <div className="space-y-2">
          <p className="font-medium text-fg">Sign in as an administrator in the Microsoft window.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => openAuthorizeWindow(authorizeUrl)}>
            Open Microsoft sign-in again
          </Button>
        </div>
      )}
      {waiting && deviceCode && (
        <div className="space-y-2">
          <p className="font-medium text-fg">Open the Microsoft sign-in and enter this code. Use a Global Administrator account.</p>
          <p className="font-mono text-xl font-semibold tracking-[0.12em] text-fg">{deviceCode.userCode}</p>
          <div className="flex flex-wrap gap-2">
            <a
              href={deviceCode.verificationUri}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center rounded-md bg-primary-solid px-2.5 text-xs text-primary-fg shadow-sm"
            >
              Open Microsoft sign-in ↗
            </a>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(deviceCode.userCode);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? "Copied" : "Copy code"}
            </Button>
          </div>
        </div>
      )}
      <ul className="space-y-2" aria-live="polite">
        {session.steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2">
            <span aria-hidden className={`font-mono ${STEP_TONE[s.status]}`}>{STEP_MARK[s.status]}</span>
            <span className="min-w-0 break-words">
              <span className={s.status === "pending" ? "text-fg-muted" : "text-fg"}>{s.label}</span>
              {s.detail && <span className={`block text-xs ${s.status === "error" ? "text-danger" : "text-fg-muted"}`}>{s.detail}</span>}
              {s.correlationId && <span className="block font-mono text-[11px] text-fg-muted">Correlation ID: {s.correlationId}</span>}
            </span>
          </li>
        ))}
      </ul>
      {session.phase === "failed" && session.error && !session.steps.some((s) => s.detail === session.error) && (
        <p role="alert" className="text-danger">{session.error}</p>
      )}
      {!isRunning(session) && children}
    </div>
  );
}
