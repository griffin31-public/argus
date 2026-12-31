"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SidePanel, PanelSection } from "@/components/ui/side-panel";
import { Button } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/notice";
import { RelativeTime } from "@/components/ui/relative-time";
import { IconCheck, IconCopy } from "@/components/icons";
import { cn } from "@/lib/utils";
import { followsReleases } from "@/services/update/releases";
import type { UpdateView } from "@/services/update/view";
import type { ReleaseCategory, UpdateHighlightCategory } from "@/services/update/releases";

const REPO_URL = "https://github.com/griffin31-public/argus";
const COMMAND = "./install.sh update";
/** How often the panel reads the updater's progress while an update runs. */
const POLL_MS = 2000;
/** This many polls in a row without an answer mean that Argus is offline, not one request that failed. */
const OFFLINE_AFTER = 3;
/** The scheduler looks once a minute whether a retry time has passed. */
const RETRY_SEEN_MS = 90_000;

/** "12 Dec 2026": the date leads, so it reads like an app, not a git log. */
function formatBuildDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "Try again after 15:26." in the reader's own time, or later when GitHub gave no time. */
function tryAgain(retryAt: string | undefined): string {
  const at = retryAt ? new Date(retryAt) : null;
  if (!at || Number.isNaN(at.getTime())) return "Try again later.";
  if (at.getTime() <= Date.now()) return "Try again now.";
  return `Try again after ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.`;
}

/** The sidebar's one line: what runs, and whether an update waits (admins). */
export function updateLineLabel(view: UpdateView | null): { text: string; badge: string | null; urgent?: boolean } {
  const date = formatBuildDate(view?.build.date);
  const text = view?.build.version ?? (date ? `Updated ${date}` : "Version unknown");
  if (!view?.admin) return { text, badge: null };
  if (view.status?.state === "running" || view.requested) return { text, badge: "Updating" };
  if (view.check?.last?.state === "available") {
    if (view.check.last.hasSecurity) return { text, badge: "Security update", urgent: true };
    return { text, badge: "Update" };
  }
  return { text, badge: null };
}

/**
 * The view to show after `shown`: the steps of a running update never go back. Until the updater
 * starts, the server still has the last update's result, which isn't progress of the new one.
 */
export function onlyForward(shown: UpdateView | null, next: UpdateView): UpdateView {
  const reported = next.status?.state === "running" ? next.status : null;
  if (!reported && !next.requested) return next;
  const running = reported ?? { state: "running" as const, step: 1, steps: STEPS.length, source: "portal" as const };
  const before = shown?.status?.state === "running" ? shown.status : null;
  // One update keeps its start time. A request that still waits has none.
  const same = before && (!before.startedAt || !running.startedAt || before.startedAt === running.startedAt);
  return { ...next, status: { ...running, step: Math.max(1, running.step, same ? before.step : 1) } };
}

async function api(body?: object): Promise<UpdateView> {
  const res = await fetch("/api/system/update", body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : { cache: "no-store" });
  const json = (await res.json()) as { success: boolean; data?: UpdateView; error?: { message?: string } };
  if (!json.success || !json.data) throw new Error(json.error?.message ?? "Something went wrong.");
  return json.data;
}

const STEPS: { title: string; hint: (v: UpdateView) => string }[] = [
  { title: "Check the release and this server", hint: () => "Your settings and secrets stay as they are." },
  { title: "Download the new version", hint: () => "Checks its signature first. Argus keeps running." },
  { title: "Stop Argus and back up the database", hint: () => "Argus is offline from here, for about a minute." },
  {
    title: "Start the new version",
    hint: (v) => {
      // The new version doesn't have the check that the version before made.
      if (!v.check?.last) return "Updates the database if it needs to.";
      const n = v.check.last.migrations ?? 0;
      if (n === 0) return "No database changes.";
      return `Updates the database: ${n} ${n === 1 ? "change" : "changes"}, which can't be undone without the backup.`;
    },
  },
  { title: "Check Argus is healthy", hint: () => "The new version answers, and you can sign in." },
];

/** Inline `**bold**` and `code` from the changelog, rendered as text (never as HTML). */
function inline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/u).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="rounded bg-bg-subtle px-1 font-mono text-[12px]">{part.slice(1, -1)}</code>;
    return part;
  });
}

/** The changelog's upgrade notes: paragraphs and "- " bullets, continuation lines joined. */
function UpgradeNotes({ markdown }: { markdown: string }) {
  const blocks: { bullet: boolean; text: string }[] = [];
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (!line) {
      blocks.push({ bullet: false, text: "" });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (line.startsWith("- ")) blocks.push({ bullet: true, text: line.slice(2) });
    else if (last && last.text) last.text += ` ${line}`;
    else blocks.push({ bullet: false, text: line });
  }
  return (
    <div className="max-h-64 space-y-2 overflow-y-auto pr-1 text-sm text-fg-2" data-testid="update-notes">
      {blocks.filter((b) => b.text).map((b, i) =>
        b.bullet ? (
          <p key={i} className="relative pl-4 before:absolute before:left-0 before:content-['•']">{inline(b.text)}</p>
        ) : (
          <p key={i}>{inline(b.text)}</p>
        ),
      )}
    </div>
  );
}

const QUIET_LINK = "text-fg-2 underline decoration-border-strong underline-offset-4 hover:text-fg disabled:opacity-50";

function CopyCommand({ compact = false, command = COMMAND }: { compact?: boolean; command?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>Terminal fallback:</span>
        <span className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-surface px-2.5 py-1 text-xs text-fg-2">
          <code className="font-mono" data-testid="update-command">{command}</code>
          <button type="button" className={cn("font-sans font-medium", QUIET_LINK)} onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] text-fg-muted">In the Argus folder on the server</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-words py-1.5 rounded-md border border-border-subtle bg-bg-subtle px-2.5 font-mono text-[13px]" data-testid="update-command">
          {command}
        </code>
        <Button variant="outline" onClick={copy}>
          {copied ? <IconCheck /> : <IconCopy />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

function StepIcon({ state }: { state: "todo" | "now" | "done" }) {
  if (state === "done") return <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-success/15 text-success"><IconCheck className="h-3 w-3" /></span>;
  if (state === "now") return <span aria-label="In progress" className="block h-[18px] w-[18px] animate-spin rounded-full border-2 border-primary/25 border-t-primary" />;
  return <span className="block h-[18px] w-[18px] rounded-full border-[1.6px] border-border" />;
}

function Steps({ view }: { view: UpdateView }) {
  const current = view.status?.step ?? 1;
  return (
    <ol className="rounded-lg border border-border-subtle bg-surface" data-testid="update-steps">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const state = n < current ? "done" : n === current ? "now" : "todo";
        return (
          <li key={s.title} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-border-subtle")} data-state={state}>
            <span className="flex-none pt-0.5"><StepIcon state={state} /></span>
            <div className="min-w-0">
              <p className={cn("text-sm", state === "now" && "font-medium")}>{s.title}</p>
              <p className="text-[13px] text-fg-muted">{s.hint(view)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const CATEGORY_ROW_LABEL: Record<ReleaseCategory, string> = {
  security: "Security",
  features: "Feature",
  fixes: "Fix",
  changed: "Changed",
};

function countLabel(category: ReleaseCategory, n: number): string {
  switch (category) {
    case "security":
      return `${n} ${n === 1 ? "security fix" : "security fixes"}`;
    case "features":
      return `${n} ${n === 1 ? "feature" : "features"}`;
    case "fixes":
      return `${n} ${n === 1 ? "bug fix" : "bug fixes"}`;
    case "changed":
      return `${n} ${n === 1 ? "change" : "changes"}`;
  }
}

function ReleaseSummary({
  highlights,
  showVersions,
  releaseUrl,
  open,
  onToggle,
}: {
  highlights: UpdateHighlightCategory[];
  showVersions: boolean;
  releaseUrl?: string;
  open: boolean;
  onToggle: () => void;
}) {
  const rows = highlights.flatMap((group) =>
    group.items.map((item) => ({
      kind: CATEGORY_ROW_LABEL[group.category],
      isSecurity: group.category === "security",
      text: item.text,
      version: item.version,
    })),
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex flex-wrap items-center gap-x-1.5 text-fg-2">
          {highlights.map((group, idx) => (
            <span key={group.category} className="inline-flex items-center gap-1.5">
              {idx > 0 && <span aria-hidden className="text-fg-muted">·</span>}
              <span className={group.category === "security" ? "font-semibold text-danger" : undefined}>
                {countLabel(group.category, group.items.length)}
              </span>
            </span>
          ))}
        </span>
        <button
          type="button"
          className={cn("text-[13px] font-medium", QUIET_LINK)}
          onClick={onToggle}
          data-testid="update-details-toggle"
        >
          {open ? "Hide details ▴" : "Show details ▾"}
        </button>
      </div>

      {open && (
        <div className="divide-y divide-border-subtle border-t border-border-subtle pt-1" data-testid="update-highlights">
          {rows.map((row, idx) => (
            <div
              key={`${row.version}-${idx}`}
              className={cn(
                "grid items-center gap-x-2.5 py-2 text-sm",
                showVersions ? "grid-cols-[72px_1fr_auto]" : "grid-cols-[72px_1fr]",
              )}
            >
              <span className={cn("text-xs", row.isSecurity ? "font-semibold text-danger" : "font-medium text-fg-muted")}>
                {row.kind}
              </span>
              <span className="min-w-0 text-fg-2">{inline(row.text)}</span>
              {showVersions && <span className="font-mono text-xs text-fg-muted">{row.version}</span>}
            </div>
          ))}
        </div>
      )}

      <div>
        <a
          className={cn("text-[13px] font-medium", QUIET_LINK)}
          href={releaseUrl ?? `${REPO_URL}/releases`}
          target="_blank"
          rel="noreferrer"
        >
          Full release notes on GitHub ↗
        </a>
      </div>
    </div>
  );
}

/**
 * Update Argus: what runs, what's waiting on GitHub Releases, the upgrade notes, and
 * Update now, which asks the server's updater to run `./install.sh update`. Without
 * an updater (Docker Desktop) it shows the command instead.
 */
export function UpdatePanel({ initial, onClose, onChange }: { initial: UpdateView | null; onClose: () => void; onChange?: (v: UpdateView) => void }) {
  const [view, setView] = useState<UpdateView | null>(() => initial && onlyForward(null, initial));
  const shown = useRef(view);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "update" | "switch" | null>(null);
  const [notesRead, setNotesRead] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  /** Argus stopped answering mid-update: it is restarting on the new version. */
  const [restarting, setRestarting] = useState(false);
  const missed = useRef(0);
  const target = useRef<string | undefined>(undefined);
  const lastCommitRef = useRef(selectionKey(initial));

  const apply = useCallback((answer: UpdateView) => {
    const v = onlyForward(shown.current, answer);
    shown.current = v;
    const nextCommit = selectionKey(v);
    if (nextCommit !== lastCommitRef.current) {
      lastCommitRef.current = nextCommit;
      setNotesRead(false);
      setDetailsOpen(false);
    }
    // Remember where a running update goes, so the panel reloads once Argus runs it.
    if (v.status?.state === "running" && v.status.to) target.current = v.status.to;
    else if (v.status?.state === "failed" || v.status?.state === "rolled-back" || v.status?.state === "rollback-failed") {
      target.current = undefined;
    }
    setView(v);
    onChange?.(v);
  }, [onChange]);

  const load = useCallback(async () => {
    try {
      const v = await api();
      missed.current = 0;
      setRestarting(false);
      apply(v);
      // Back after a restart on the new commit: reload so every page runs the new code.
      if (target.current && v.build.commit === target.current && v.status?.state === "succeeded") {
        target.current = undefined;
        window.location.reload();
      }
    } catch {
      const v = shown.current;
      if (v?.status?.state !== "running" || ++missed.current < OFFLINE_AFTER) return;
      setRestarting(true);
      apply({ ...v, status: { ...v.status, step: Math.max(4, v.status.step) } });
    }
  }, [apply]);

  useEffect(() => {
    let active = true;
    void api()
      .then((v) => {
        if (active) apply(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apply]);

  const running = view?.status?.state === "running";

  useEffect(() => {
    if (!running && !restarting) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [running, restarting, load]);

  // Argus checks again by itself after GitHub's retry time (scheduler.ts): show that answer.
  const retryAt = view?.check?.last?.failed?.retryAt;
  useEffect(() => {
    const wait = Date.parse(retryAt ?? "") + RETRY_SEEN_MS - Date.now();
    if (!(wait > 0)) return;
    const t = setTimeout(() => void load(), wait);
    return () => clearTimeout(t);
  }, [retryAt, load]);

  async function act(kind: "check" | "update" | "switch", body: object) {
    setBusy(kind);
    setError(null);
    try {
      const v = await api(body);
      if (kind === "update") target.current = v.check?.last?.latestCommit;
      apply(v);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      if (kind === "update") {
        void api()
          .then((v) => {
            apply(v);
            if (v.block === "up-to-date") setError(null);
          })
          .catch(() => {});
      }
    } finally {
      setBusy(null);
    }
  }

  if (!view) {
    return (
      <SidePanel title="Update Argus" onClose={onClose} testId="update-panel" wide>
        <p className="text-sm text-fg-muted">Loading…</p>
      </SidePanel>
    );
  }

  const last = view.check?.last ?? null;
  const status = view.status ?? null;
  const ranDate = formatBuildDate(view.build.date);
  const failed = !running && (status?.state === "rolled-back" || status?.state === "failed" || status?.state === "rollback-failed");
  const available = last?.state === "available";
  const notes = available ? last?.upgradeNotes : undefined;
  const aheadCount = last?.releasesAhead ?? 1;
  const multiRelease = aheadCount > 1;
  const footerIdentity = view.build.version && view.build.shortCommit
    ? `${view.build.version} (${view.build.shortCommit})`
    : (view.build.version ?? view.build.shortCommit ?? "");
  const latestDateLabel = formatBuildDate(last?.latestDate);
  const headerVersion = available && last?.latestVersion ? last.latestVersion : view.build.version;
  const headerDate = available ? latestDateLabel : ranDate;
  const tracksLabel = followsReleases(view.build.branch, view.build.version) ? "Stable releases" : view.build.branch;
  const migrations = last?.migrations ?? 0;
  const migrationSummary =
    migrations === 0
      ? "no database changes"
      : `${migrations} database ${migrations === 1 ? "migration" : "migrations"}`;

  const subtitle = running
    ? restarting
      ? "Argus is restarting on the new version."
      : `Updating · step ${status?.step} of ${status?.steps}`
    : failed
      ? "The update didn't finish."
      : `${view.build.version ? `Running ${view.build.version}` : ranDate ? `Updated ${ranDate}` : "Version unknown"} · ${tracksLabel}`;

  const footer = running ? (
    <>
      <span className="mr-auto text-[13px] text-fg-muted">You can close this. The update goes on.</span>
      <Button variant="outline" onClick={onClose}>Close</Button>
    </>
  ) : (
    <>
      <span className="mr-auto font-mono text-[13px] text-fg-muted" data-testid="update-commit">{footerIdentity}</span>
      <Button variant="outline" onClick={onClose}>{view.canUpdate ? "Cancel" : "Close"}</Button>
      {view.canUpdate && (
        <Button
          variant="solid"
          data-testid="update-now"
          disabled={busy !== null || (!!notes && !notesRead)}
          onClick={() => void act("update", { action: "update", notesRead, expectedCommit: last?.latestCommit, expectedVersion: last?.latestVersion, expectedNotesHash: last?.notesHash })}
        >
          {busy === "update" ? "Starting…" : failed ? "Try again" : "Update now"}
        </Button>
      )}
    </>
  );

  return (
    <SidePanel title="Update Argus" subtitle={subtitle} onClose={onClose} testId="update-panel" wide footer={footer}>
      {error && <Notice tone="danger" title="Couldn't do that">{error}</Notice>}

      {failed && status && (
        <Notice tone="danger" title={status.state === "failed" ? "The update stopped before changing anything" : status.state === "rolled-back" ? `Argus went back to ${view.build.version ?? ranDate ?? "the version you ran"}` : "Argus couldn't go back on its own"} testId="update-failed">
          <p>{status.message ?? "The updater gave no reason."}{status.retryAt ? ` ${tryAgain(status.retryAt)}` : ""}</p>
          {view.hasLog && (
            <a className={cn("mt-1 inline-block", QUIET_LINK)} href="/api/system/update?log=1">Download the log</a>
          )}
        </Notice>
      )}

      {/* Unified Release Card */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-sm" data-testid="update-facts">
        <div className="px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              {headerVersion ? (
                <span className="font-mono text-sm font-semibold text-fg">{headerVersion}</span>
              ) : (
                <span className="text-sm font-semibold text-fg">
                  {headerDate ? `Updated ${headerDate}` : "Version unknown"}
                </span>
              )}
              {headerVersion && headerDate && (
                <span className="text-xs text-fg-muted">
                  ({headerDate}){available && multiRelease ? ` · ${aheadCount} releases` : ""}
                </span>
              )}
            </div>
            {!running && available && last?.hasSecurity && (
              <span className="text-xs font-semibold text-danger" data-testid="update-security-notice">
                Security update
              </span>
            )}
            {!running && last?.state === "up-to-date" && (
              <span className="text-xs font-medium text-fg-muted">Up to date</span>
            )}
          </div>
        </div>

        {!running && (
          <div className="space-y-3 px-4 py-3.5">
            {!available ? (
              <StateSummary view={view} />
            ) : (
              <>
                {!view.canUpdate && <StateSummary view={view} />}
                {view.block === "truncated" && (
                  <p className="text-sm text-fg-2">
                    The upgrade notes are incomplete. Review the GitHub Releases and follow the manual bridge in INSTALL.md.
                  </p>
                )}
                {last?.highlights && last.highlights.length > 0 ? (
                  <ReleaseSummary
                    highlights={last.highlights}
                    showVersions={multiRelease}
                    releaseUrl={last.releaseUrl}
                    open={detailsOpen}
                    onToggle={() => setDetailsOpen((o) => !o)}
                  />
                ) : null}
              </>
            )}
          </div>
        )}

        {!running && notes && (
          <div className="space-y-2.5 bg-bg-subtle/60 px-4 py-3.5" role="note">
            <p className="text-sm font-semibold text-fg">Before you update</p>
            <UpgradeNotes markdown={notes} />
            {view.canUpdate && (
              <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={notesRead} onChange={(e) => setNotesRead(e.target.checked)} data-testid="update-notes-read" />
                I read the upgrade notes
              </label>
            )}
          </div>
        )}
      </div>

      {running ? (
        <PanelSection title="Progress">
          <Steps view={view} />
          <p className="text-[13px] text-fg-muted">
            {restarting
              ? "Argus is offline while it starts. This page reloads when the new version answers."
              : "If a step fails, Argus goes back to the version you run now, with the database as it was when it stopped."}
          </p>
        </PanelSection>
      ) : (
        <>
          {available && view.canUpdate && (
            <p className="text-[13px] text-fg-muted">
              Checks the signature and downloads while Argus runs, then backs up the database ({migrationSummary}). If recovery cannot be verified, service stays paused for manual inspection.
            </p>
          )}

          <div className="space-y-2.5 border-t border-border-subtle pt-3 text-[13px] text-fg-muted">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {!view.check?.enabled ? (
                  "Update check is off"
                ) : (
                  <>
                    Checked {last ? <RelativeTime iso={last.checkedAt} /> : "not yet"} ·{" "}
                    <button
                      type="button"
                      className={cn("font-medium", QUIET_LINK)}
                      disabled={busy !== null}
                      onClick={() => void act("check", { action: "check" })}
                      data-testid="update-check-now"
                    >
                      {busy === "check" ? "Checking…" : "Check now"}
                    </button>
                  </>
                )}
              </span>
              {view.check?.allowed && (
                <label className="flex cursor-pointer items-center gap-2 text-[13px] text-fg-muted">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    checked={view.check.enabled}
                    disabled={busy !== null}
                    onChange={(e) => void act("switch", { action: "setCheck", enabled: e.target.checked })}
                    data-testid="update-check-switch"
                  />
                  Check twice a day
                </label>
              )}
            </div>
            {view.canUpdate && <CopyCommand compact />}
          </div>
        </>
      )}
    </SidePanel>
  );
}

/** One line on why there's no Update now. */
function StateSummary({ view }: { view: UpdateView }) {
  const text: Record<string, string | undefined> = {
    "up-to-date": "No newer stable release on GitHub.",
    custom: "This server runs a changed copy of Argus, so it won't update itself. Run this on your server:",
    branch: `This server runs from your own branch (${view.build.branch}), so Argus won't update it. Run this on your server:`,
    "manual-bridge": "This update can't be installed from Argus. Run this on your server:",
    "request-stale": "The update request expired or isn't valid. Run this on your server to check:",
    "no-updater": "Argus can't update itself yet. Set up updates once by running this on your server:",
    incomplete: "The release information on GitHub is incomplete. Try again later.",
    unreachable: `${view.check?.last?.failed?.error ?? "Couldn't reach GitHub"}. ${tryAgain(view.check?.last?.failed?.retryAt)}`,
    "check-off": "Update check is off, so Argus doesn't ask GitHub whether a release is waiting.",
    "unknown-version": "This image was built without install.sh, so Argus doesn't know which version it runs. Check the installation with ./install.sh doctor.",
    "not-checked": "Not checked yet. Press Check now to ask GitHub.",
  };
  const commands: Record<string, string> = {
    "manual-bridge": "sed -n '/^## Manual bridge$/,/^## Where the data lives$/p' INSTALL.md",
    "no-updater": "./install.sh updater on",
    branch: "./install.sh doctor",
    custom: "./install.sh doctor",
    "request-stale": "./install.sh doctor",
  };
  const msg = view.block && text[view.block];
  const command = view.block && commands[view.block];
  if (msg && command) return (
    <div className="space-y-2">
      <p className="text-sm text-fg-2">{msg}</p>
      <CopyCommand command={command} />
    </div>
  );
  return msg ? <p className="text-sm text-fg-2">{msg}</p> : null;
}

function selectionKey(view: UpdateView | null | undefined) {
  const last = view?.check?.last;
  return [last?.latestCommit, last?.latestVersion, last?.notesHash].join(":");
}
