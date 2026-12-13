"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/primitives";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { STARTER_REPORTS } from "@/lib/starter-pack";
import { CADENCE_LABEL } from "@/lib/schedule";
import { ConnectStep } from "./connect-step";
import { MailboxStep, postJson } from "./mailbox-step";
import { SetupPillButton } from "./setup-pill";
import { SETUP_STEP_LABELS as STEP_LABELS, setupCardKey, setupProgress, type SetupState } from "@/lib/setup-progress";

type Mode = "hidden" | "open" | "min";

/**
 * First-run setup as a card floating over the page, mounted on every page by the app shell.
 * It opens by itself only where `autoOpen` is set (the dashboard); elsewhere it starts as the
 * corner button, which opens the card in place. "Later" (✕, Esc) shrinks it back on every page.
 * Progress comes from the server, so it resumes correctly in any browser. Admins only; gone
 * once setup is done.
 */
export function SetupCard({ autoOpen }: { autoOpen: boolean }) {
  const router = useRouter();
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";
  const [state, setState] = useState<SetupState | null>(null);

  // After a step changes something, re-read progress and the page underneath.
  const reload = useCallback(() => {
    void fetch("/api/onboarding/state")
      .then((r) => r.json())
      .then((b) => {
        if (b.success) setState(b.data as SetupState);
      })
      .catch(() => undefined);
  }, []);
  const changed = useCallback(() => {
    reload();
    router.refresh();
  }, [reload, router]);
  useEffect(() => {
    if (isAdmin) reload();
  }, [isAdmin, reload]);

  if (!isAdmin || !state) return null;
  return <SetupCardView state={state} autoOpen={autoOpen} onChanged={changed} />;
}

function SetupCardView({ state, autoOpen, onChanged }: { state: SetupState; autoOpen: boolean; onChanged: () => void }) {
  const me = useCurrentUser();
  const { done, doneCount, firstOpen, complete } = setupProgress(state);
  const [mode, setMode] = useState<Mode>("hidden");
  const [step, setStep] = useState(firstOpen);
  const [sendTo, setSendTo] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(STARTER_REPORTS.map((s) => s.reportType)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState<string | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  // Per user, so a fresh install at the same address starts with the wizard open.
  // "welcomed" is set once the welcome screen's "Get started" is pressed.
  const userId = me?.id ?? null;
  const minimizedKey = setupCardKey("minimized", userId);
  const welcomedKey = setupCardKey("welcomed", userId);

  // Read "Later" after mount (localStorage is browser-only), so the server render shows nothing.
  useEffect(() => {
    setMode(autoOpen && window.localStorage.getItem(minimizedKey) !== "1" ? "open" : "min");
    setWelcome(window.localStorage.getItem(welcomedKey) !== "1");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first mount only: navigating remounts the shell
  }, []);
  useEffect(() => {
    if (!sendTo && me?.email) setSendTo(me.email);
  }, [me, sendTo]);
  useEffect(() => {
    if (mode === "open") dialog.current?.focus();
  }, [mode]);

  // Right after a deploy, move on to the mailbox step without a Continue click.
  const onDeployed = useCallback(() => {
    onChanged();
    setStep(1);
  }, [onChanged]);
  if (mode === "hidden" || (complete && !finished)) return null;

  function minimize() {
    window.localStorage.setItem(minimizedKey, "1");
    setMode("min");
  }
  function reopen() {
    window.localStorage.removeItem(minimizedKey);
    setStep(firstOpen);
    setError(null);
    setMode("open");
  }

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      const b = await postJson("/api/onboarding/starter-pack", { reportTypes: [...picked], recipient: sendTo.trim() || undefined });
      if (!b.success) {
        setError(b.error?.fields?.recipient ?? b.error?.message ?? "Could not turn on the reports.");
        return;
      }
      const jobs = b.data.jobs as Array<{ id: string; name: string; reportType: string; status: string }>;
      const first = jobs.find((j) => j.status === "active");
      // Fire and forget: the run is queued for the worker; the dashboard shows it running.
      if (first) void fetch(`/api/jobs/${first.id}/run`, { method: "POST" }).catch(() => undefined);
      setFinished(first ? first.name : "");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (mode === "min") {
    if (finished !== null) return null;
    return <SetupPillButton doneCount={doneCount} next={firstOpen} onClick={reopen} />;
  }

  const nextDisabled = busy || (step === 0 && !done[0]) || (step === 2 && (picked.size === 0 || !done[0]));
  const nextLabel =
    step === 2 ? (picked.size === 0 ? "Pick a report to turn on" : `Turn on ${picked.size} report${picked.size === 1 ? "" : "s"} and send one now`) : step === 1 && !testSent ? "Continue without a test" : "Continue";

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
                Argus emails you when something in Microsoft 365 needs a look.
              </p>
            </div>
            <ol className="space-y-3">
              {[
                ["Connect Microsoft 365", "Sign in once as a Global Administrator."],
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
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-5">
              <Button variant="ghost" onClick={minimize}>Later</Button>
              <Button
                data-testid="setup-get-started"
                onClick={() => {
                  window.localStorage.setItem(welcomedKey, "1");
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
                  Sign in once as a Global Administrator. Argus creates its own app: it reads your tenant and sends mail.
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
                  onChanged={onChanged}
                />
              </section>
            )}

            {step === 2 && (
              <section className="space-y-4">
                <h2 className="text-xl font-semibold text-fg">Turn on your first reports</h2>
                <p className="text-sm leading-relaxed text-fg-muted">They email you only when something matters. Add more from the Catalog any time.</p>
                <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                  {STARTER_REPORTS.map((s) => (
                    <label key={s.reportType} className="flex cursor-pointer items-center gap-3 px-4 py-3">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        checked={picked.has(s.reportType)}
                        onChange={() =>
                          setPicked((prev) => {
                            const next = new Set(prev);
                            if (next.has(s.reportType)) next.delete(s.reportType);
                            else next.add(s.reportType);
                            return next;
                          })
                        }
                      />
                      <span className="flex-1">
                        <span className="block text-sm font-medium text-fg">{s.label}</span>
                        <span className="block text-xs text-fg-muted">{s.what}</span>
                      </span>
                      <span className="text-xs text-fg-muted">{CADENCE_LABEL[s.schedulePreset]}</span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-fg-muted">
                  {state.hasAlert ? (
                    <>Sent by your alerts · change who gets what on the Alerts page</>
                  ) : (
                    <>
                      Sent to <span className="text-fg">{sendTo || "you"}</span> by a new alert, Everything · add people later on the Alerts page
                    </>
                  )}
                </p>
                {!done[0] && <p className="text-xs text-warning">Connect Microsoft 365 first: reports read your tenant.</p>}
              </section>
            )}

            {error && <p className="mt-4 text-sm text-danger" role="status">{error}</p>}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-5">
              <Button variant="ghost" disabled={step === 0} onClick={() => { setError(null); setStep(step - 1); }}>Back</Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" onClick={minimize} data-testid="setup-later">Later</Button>
                <Button
                  disabled={nextDisabled}
                  data-testid="setup-next"
                  onClick={() => (step === 2 ? void turnOn() : (setError(null), setStep(step + 1)))}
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
