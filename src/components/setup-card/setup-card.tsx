"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/primitives";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { ConnectStep } from "./connect-step";
import { MailboxStep } from "./mailbox-step";

/** What the server knows about first-run setup (computed in the dashboard page). */
export interface SetupState {
  integrationStatus: "connected" | "disconnected" | "error";
  /** The Entra app exists and its credentials are in the vault (permissions may still be propagating). */
  deployed: boolean;
  tenantDisplayName?: string;
  primaryDomain?: string;
  hasMailSend: boolean;
  /** Sender mailbox stored in the vault. */
  senderMailbox?: string;
  /** Addresses a report with no recipients of its own would go to (Settings → Recipients defaults). */
  defaultRecipients: string[];
  jobsCount: number;
}

const MINIMIZED_KEY = "argus.setup-card.minimized";
/** Set once the welcome screen's "Get started" is pressed in this browser. */
const WELCOMED_KEY = "argus.setup-card.welcomed";
const STEP_LABELS = ["Connect Microsoft 365", "Send a test email", "Turn on reports"] as const;
/** Must match STARTER_JOBS in /api/onboarding/starter-pack. */
const STARTERS = [
  { type: "risky-users", name: "Risky Users", what: "Users Microsoft flags as at risk or compromised", when: "Daily" },
  { type: "mfa-registration", name: "MFA Registration Coverage", what: "Users with no strong sign-in method", when: "Weekly" },
  { type: "app-secrets-expiry", name: "App Secrets & Certificates Expiring", what: "App credentials that expire within 30 days", when: "Weekly" },
  { type: "license-utilization", name: "License Utilization", what: "Paid licenses nobody uses", when: "Weekly" },
] as const;

type Mode = "hidden" | "open" | "min";
type Msg = { ok: boolean; text: string } | null;

async function postJson(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

/**
 * First-run setup as a card floating over the dashboard. "Later" (✕, Esc) shrinks it to a
 * corner button that reopens it on the first unfinished step. Progress comes from the
 * server, so it resumes correctly in any browser. Admins only; gone once setup is done.
 */
export function SetupCard({ state }: { state: SetupState }) {
  const router = useRouter();
  const me = useCurrentUser();
  const done = [
    state.deployed || state.integrationStatus === "connected",
    Boolean(state.senderMailbox) && state.hasMailSend,
    state.jobsCount > 0,
  ];
  // Never skip the test email: once connected, open on it even when a mailbox is already set.
  const firstOpen = done[0] ? 1 : 0;
  const [mode, setMode] = useState<Mode>("hidden");
  const [step, setStep] = useState(firstOpen);
  const [sendTo, setSendTo] = useState(state.defaultRecipients[0] ?? "");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(STARTERS.map((s) => s.type)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [finished, setFinished] = useState<string | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);

  // Read "Later" after mount (localStorage is browser-only), so the server render shows nothing.
  useEffect(() => {
    setMode(window.localStorage.getItem(MINIMIZED_KEY) === "1" ? "min" : "open");
    setWelcome(window.localStorage.getItem(WELCOMED_KEY) !== "1");
  }, []);
  useEffect(() => {
    if (!sendTo && me?.email) setSendTo(me.email);
  }, [me, sendTo]);
  useEffect(() => {
    if (mode === "open") dialog.current?.focus();
  }, [mode]);

  const complete = done.every(Boolean);
  // Right after a deploy, move on to the mailbox step without a Continue click.
  const onDeployed = useCallback(() => {
    router.refresh();
    setStep(1);
  }, [router]);
  if (mode === "hidden" || me?.role !== "admin" || (complete && !finished)) return null;

  function minimize() {
    window.localStorage.setItem(MINIMIZED_KEY, "1");
    setMode("min");
  }
  function reopen() {
    window.localStorage.removeItem(MINIMIZED_KEY);
    setStep(firstOpen);
    setMsg(null);
    setMode("open");
  }

  async function turnOn() {
    setBusy(true);
    setMsg(null);
    try {
      const b = await postJson("/api/onboarding/starter-pack", { reportTypes: [...picked], recipient: sendTo.trim() || undefined });
      if (!b.success) {
        setMsg({ ok: false, text: b.error?.fields?.recipient ?? b.error?.message ?? "Could not turn on the reports." });
        return;
      }
      const jobs = b.data.jobs as Array<{ id: string; name: string; reportType: string; status: string }>;
      const first = jobs.find((j) => j.status === "active");
      // Fire and forget: the run is queued for the worker; the dashboard shows it running.
      if (first) void fetch(`/api/jobs/${first.id}/run`, { method: "POST" }).catch(() => undefined);
      setFinished(first ? first.name : "");
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  const doneCount = done.filter(Boolean).length;

  if (mode === "min") {
    if (finished !== null) return null;
    const pct = Math.round((doneCount / 3) * 100);
    return (
      <button
        type="button"
        onClick={reopen}
        data-testid="setup-pill"
        className="fixed bottom-6 right-6 z-40 flex min-h-12 items-center gap-3 rounded-full border border-border bg-surface py-2 pl-2.5 pr-4 text-left text-xs shadow-xl transition-colors hover:bg-surface-2"
      >
        <span
          aria-hidden
          className="flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-bold text-fg"
          style={{ background: `conic-gradient(hsl(var(--primary)) ${pct}%, hsl(var(--border)) 0)`, boxShadow: "inset 0 0 0 4px hsl(var(--surface))" }}
        >
          {doneCount}/3
        </span>
        <span className="flex flex-col">
          <span className="text-[13px] font-semibold text-fg">Finish setting up Argus</span>
          <span className="text-fg-muted">Next: {STEP_LABELS[firstOpen]}</span>
        </span>
      </button>
    );
  }

  const nextDisabled = busy || (step === 0 && !done[0]) || (step === 2 && (picked.size === 0 || !done[0]));
  const nextLabel =
    step === 2 ? `Turn on ${picked.size} report${picked.size === 1 ? "" : "s"} and send one now` : step === 1 && !testSent ? "Continue without a test" : "Continue";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4" data-testid="setup-card-backdrop">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-card-title"
        tabIndex={-1}
        onKeyDown={(e) => e.key === "Escape" && (finished !== null ? setMode("hidden") : minimize())}
        data-testid="setup-card"
        className="w-full max-w-[640px] rounded-2xl border border-border bg-surface p-6 shadow-2xl outline-none sm:p-7"
      >
        <div className="mb-5 flex items-center justify-between">
          <p id="setup-card-title" className="text-sm font-semibold text-fg">Set up Argus</p>
          <button
            type="button"
            onClick={finished !== null ? () => setMode("hidden") : minimize}
            aria-label="Close setup, continue later"
            className="-mr-2 flex h-10 w-10 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        {welcome && finished === null ? (
          <div className="space-y-5" data-testid="setup-welcome">
            <div className="space-y-2">
              <h2 className="text-2xl font-semibold text-fg">Welcome to Argus</h2>
              <p className="text-sm leading-relaxed text-fg-muted">
                Argus watches your Microsoft 365 tenant and emails you only when something matters: risky users, missing MFA,
                app secrets about to expire, licenses nobody uses.
              </p>
            </div>
            <ol className="space-y-3">
              {[
                ["Connect Microsoft 365", "Sign in once as a Global Administrator. Argus creates its own read-only app."],
                ["Send a test email", "Pick the mailbox reports come from and check one arrives."],
                ["Turn on reports", "Start with four reports most admins want. The first one runs right away."],
              ].map(([title, text], i) => (
                <li key={title} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{i + 1}</span>
                  <span>
                    <span className="block text-sm font-medium text-fg">{title}</span>
                    <span className="block text-xs text-fg-muted">{text}</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="text-xs text-fg-muted">About 5 minutes. You can stop at any step and pick up later.</p>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-5">
              <Button variant="ghost" onClick={minimize}>Later</Button>
              <Button
                data-testid="setup-get-started"
                onClick={() => {
                  window.localStorage.setItem(WELCOMED_KEY, "1");
                  setWelcome(false);
                }}
              >
                Get started
              </Button>
            </div>
          </div>
        ) : finished !== null ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center" data-testid="setup-done">
            <h2 className="text-2xl font-semibold text-fg">Check your inbox</h2>
            <p className="max-w-md text-sm leading-relaxed text-fg-muted">
              {finished ? `${finished} is running now and will reach ${sendTo || "you"} in about a minute. ` : ""}
              Your reports are on; the rest run on their schedule.
            </p>
            <Button className="mt-2" onClick={() => setMode("hidden")}>Done</Button>
          </div>
        ) : (
          <>
            <ol className="mb-6 grid grid-cols-3 gap-2.5" aria-label="Setup steps">
              {STEP_LABELS.map((label, i) => (
                <li key={label} className={cn("border-t-[3px] pt-2.5", i === step ? "border-primary" : done[i] ? "border-success" : "border-border")}>
                  <span className={cn("text-xs", i === step ? "font-semibold text-fg" : "text-fg-muted")}>
                    {done[i] && i !== step ? "✓ " : `${i + 1}. `}
                    {label}
                  </span>
                </li>
              ))}
            </ol>

            {step === 0 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold text-fg">Connect Microsoft 365</h2>
                <p className="text-sm leading-relaxed text-fg-muted">
                  Argus creates its own read-only app in your tenant. You sign in once as a Global Administrator; the app&apos;s key never leaves this server.
                </p>
                <ConnectStep
                  connected={done[0]}
                  tenant={`${state.tenantDisplayName ?? "Microsoft 365"}${state.primaryDomain ? ` (${state.primaryDomain})` : ""}`}
                  onConnected={onDeployed}
                />
              </section>
            )}

            {step === 1 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold text-fg">Send a test email</h2>
                <p className="text-sm leading-relaxed text-fg-muted">Reports are sent from a mailbox in your tenant. Send one test to prove delivery works.</p>
                <MailboxStep
                  senderMailbox={state.senderMailbox}
                  hasMailSend={state.hasMailSend}
                  ready={state.integrationStatus === "connected"}
                  sendTo={sendTo}
                  setSendTo={setSendTo}
                  onTestSent={() => setTestSent(true)}
                />
              </section>
            )}

            {step === 2 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold text-fg">Turn on your first reports</h2>
                <p className="text-sm leading-relaxed text-fg-muted">They email you only when something matters. Add more from the Catalog any time.</p>
                <div className="divide-y divide-border/60 rounded-lg border border-border/60">
                  {STARTERS.map((s) => (
                    <label key={s.type} className="flex cursor-pointer items-center gap-3 px-4 py-3">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={picked.has(s.type)}
                        onChange={() =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (next.has(s.type)) next.delete(s.type);
                            else next.add(s.type);
                            return next;
                          })
                        }
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium text-fg">{s.name}</span>
                        <span className="block text-xs text-fg-muted">{s.what}</span>
                      </span>
                      <span className="text-xs text-fg-muted">{s.when}</span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-fg-muted">
                  Sent to <span className="text-fg">{sendTo || "your default recipients"}</span> · add people later in Settings → Recipients
                </p>
                {!done[0] && <p className="text-xs text-warning">Connect Microsoft 365 first: reports read your tenant.</p>}
              </section>
            )}

            {msg && <p className={cn("mt-4 text-sm", msg.ok ? "text-success" : "text-danger")} role="status">{msg.text}</p>}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
              <Button variant="ghost" disabled={step === 0} onClick={() => { setMsg(null); setStep(step - 1); }}>Back</Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" onClick={minimize} data-testid="setup-later">Later</Button>
                <Button
                  disabled={nextDisabled}
                  data-testid="setup-next"
                  onClick={() => (step === 2 ? void turnOn() : (setMsg(null), setStep(step + 1)))}
                >
                  {busy && step === 2 ? "Turning on…" : nextLabel}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
