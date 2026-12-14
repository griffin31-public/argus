"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SidePanel, PanelSection } from "@/components/ui/side-panel";
import { Button } from "@/components/ui/primitives";
import { Notice } from "@/components/ui/notice";
import { RelativeTime } from "@/components/ui/relative-time";
import { IconCheck, IconCopy } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { UpdateView } from "@/services/update/view";
import type { ReleaseCategory, UpdateHighlightCategory } from "@/services/update/releases";

const REPO_URL = "https://github.com/griffin31-public/argus";
const COMMAND = "./install.sh update";
/** How often the panel reads the updater's progress while an update runs. */
const POLL_MS = 2000;

/** "12 Dec 2026": the date leads, so it reads like an app, not a git log. */
export function formatBuildDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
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

const STEPS: { title: (v: UpdateView) => string; hint: (v: UpdateView) => string }[] = [
  {
    title: (v) => `Download ${v.check?.last?.latestVersion ?? "the latest release"}`,
    hint: () => "From GitHub Releases. Your settings and secrets stay as they are.",
  },
  { title: () => "Build the new version", hint: () => "Argus keeps running while it builds." },
  { title: () => "Stop Argus and back up the database", hint: () => "Argus is offline from here, for about a minute." },
  {
    title: () => "Start the new version",
    hint: (v) => {
      const n = v.check?.last?.migrations ?? 0;
      if (n === 0) return "No database changes.";
      return `Updates the database: ${n} ${n === 1 ? "change" : "changes"}, which can't be undone without the backup.`;
    },
  },
  { title: () => "Check Argus is healthy", hint: () => "The new version answers, and you can sign in." },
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

function CopyCommand() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] text-fg-muted">In the Argus folder on the server</p>
      <div className="flex items-center gap-2">
        <code className="flex h-8 min-w-0 flex-1 items-center truncate rounded-md border border-border-subtle bg-bg-subtle px-2.5 font-mono text-[13px]" data-testid="update-command">
          {COMMAND}
        </code>
        <Button
          variant="outline"
          onClick={() => {
            void navigator.clipboard?.writeText(COMMAND).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <IconCheck /> : <IconCopy />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

function StepIcon({ state }: { state: "todo" | "now" | "done" | "failed" }) {
  if (state === "done") return <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-success/15 text-success"><IconCheck className="h-3 w-3" /></span>;
  if (state === "failed") return <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-danger/15 text-[11px] font-bold text-danger">!</span>;
  if (state === "now") return <span aria-label="In progress" className="block h-[18px] w-[18px] animate-spin rounded-full border-2 border-primary/25 border-t-primary" />;
  return <span className="block h-[18px] w-[18px] rounded-full border-[1.6px] border-border" />;
}

function Steps({ view, current, failedAt }: { view: UpdateView; current?: number; failedAt?: number }) {
  return (
    <ol className="rounded-lg border border-border-subtle bg-surface" data-testid="update-steps">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const state = failedAt === n ? "failed" : current === undefined ? "todo" : n < current ? "done" : n === current ? "now" : "todo";
        const title = s.title(view);
        return (
          <li key={title} className={cn("flex gap-3 px-4 py-3", i > 0 && "border-t border-border-subtle")} data-state={state}>
            <span className="flex-none pt-0.5"><StepIcon state={state} /></span>
            <div className="min-w-0">
              <p className={cn("text-sm", state === "now" && "font-medium")}>{title}</p>
              <p className="text-[13px] text-fg-muted">{s.hint(view)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const CATEGORY_BAR: Record<ReleaseCategory, string> = {
  security: "bg-danger",
  features: "bg-info",
  fixes: "bg-success",
  changed: "bg-border-strong",
};

function ReleaseHighlights({
  highlights,
  showVersions,
}: {
  highlights: UpdateHighlightCategory[];
  showVersions: boolean;
}) {
  return (
    <div className="space-y-3" data-testid="update-highlights">
      {highlights.map((group) => (
        <div key={group.category} className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-fg">
            <span aria-hidden className={cn("h-3.5 w-[2px] rounded-xs", CATEGORY_BAR[group.category])} />
            <span>{group.label}</span>
          </div>
          <ul className="space-y-1 pl-4 text-sm text-fg-2">
            {group.items.map((item, idx) => (
              <li key={`${item.version}-${idx}`} className="list-disc">
                <span>{inline(item.text)}</span>
                {showVersions && (
                  <span className="ml-1.5 rounded border border-border-subtle bg-bg px-1 py-0.5 font-mono text-[11px] text-fg-muted">
                    {item.version}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Update Argus (option D): what runs, what's waiting on main, the upgrade notes, and
 * Update now, which asks the server's updater to run `./install.sh update`. Without
 * an updater (Docker Desktop) it shows the command instead.
 */
export function UpdatePanel({ initial, onClose, onChange }: { initial: UpdateView | null; onClose: () => void; onChange?: (v: UpdateView) => void }) {
  const [view, setView] = useState<UpdateView | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "update" | "switch" | null>(null);
  const [notesRead, setNotesRead] = useState(false);
  /** Argus stopped answering mid-update: it is restarting on the new version. */
  const [restarting, setRestarting] = useState(false);
  const target = useRef<string | undefined>(undefined);
  const lastCommitRef = useRef<string | undefined>(initial?.check?.last?.latestCommit);

  const apply = useCallback((v: UpdateView) => {
    const nextCommit = v.check?.last?.latestCommit;
    if (nextCommit !== lastCommitRef.current) {
      lastCommitRef.current = nextCommit;
      setNotesRead(false);
    }
    // Remember where a running update goes, so the panel reloads once Argus runs it.
    if (v.status?.state === "running" && v.status.to) target.current = v.status.to;
    else if (
      !v.requested &&
      (v.status?.state === "failed" || v.status?.state === "rolled-back" || v.status?.state === "rollback-failed")
    ) {
      target.current = undefined;
    }
    setView(v);
    onChange?.(v);
  }, [onChange]);

  const load = useCallback(async () => {
    try {
      const v = await api();
      setRestarting(false);
      apply(v);
      // Back after a restart on the new commit: reload so every page runs the new code.
      if (target.current && v.build.commit === target.current && v.status?.state === "succeeded") {
        target.current = undefined;
        window.location.reload();
      }
    } catch {
      if (target.current) setRestarting(true);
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

  const running = view?.status?.state === "running" || view?.requested === true;

  useEffect(() => {
    if (!running && !restarting) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [running, restarting, load]);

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
  const runLabel = view.build.version
    ? `${view.build.version}${ranDate ? ` (${ranDate})` : ""}`
    : ranDate
      ? `Updated ${ranDate}`
      : "Version unknown";
  const latestDateLabel = formatBuildDate(last?.latestDate);
  const tracksLabel =
    view.build.branch && view.build.branch !== "HEAD" && view.build.branch !== "main"
      ? view.build.branch
      : "Stable releases";
  const migrations = last?.migrations ?? 0;
  const migrationSummary =
    migrations === 0
      ? "no database changes"
      : `${migrations} database ${migrations === 1 ? "migration" : "migrations"}`;

  const subtitle = running
    ? restarting
      ? "Argus is restarting on the new version."
      : `Updating · step ${Math.max(1, status?.step ?? 1)} of ${status?.steps ?? STEPS.length}`
    : failed
      ? "The update didn't finish."
      : available
        ? last?.latestVersion
          ? `${last.latestVersion} is available${multiRelease ? ` (${aheadCount} releases ahead)` : ""}${last.hasSecurity ? " · Security update" : ""}`
          : "A newer release is on GitHub."
        : last?.state === "up-to-date"
          ? "Argus is up to date."
          : undefined;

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
          onClick={() => void act("update", { action: "update", notesRead, expectedCommit: last?.latestCommit })}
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
          <p>{status.message ?? "See the log for what happened."}</p>
          <a className="mt-1 inline-block text-primary-press hover:underline" href="/api/system/update?log=1">Download the log</a>
        </Notice>
      )}

      {/* Unified Release Card */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-sm" data-testid="update-facts">
        <div className="px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-sm font-semibold text-fg">
                {available && last?.latestVersion
                  ? `${view.build.version ?? "Current"} → ${last.latestVersion}`
                  : runLabel}
              </span>
              {available && latestDateLabel && (
                <span className="text-xs text-fg-muted">({latestDateLabel})</span>
              )}
            </div>
            {!running && available && last?.hasSecurity && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger" data-testid="update-security-notice">
                <span aria-hidden className="h-3.5 w-[2px] rounded-xs bg-danger" />
                Security update
              </span>
            )}
            {!running && last?.state === "up-to-date" && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-success">
                <span aria-hidden className="h-3.5 w-[2px] rounded-xs bg-success" />
                Up to date
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-fg-muted">
            <span>{tracksLabel}</span>
            <span aria-hidden>·</span>
            {!view.check?.enabled ? (
              <span>Update check is off</span>
            ) : (
              <>
                <span>Checked {last ? <RelativeTime iso={last.checkedAt} /> : "not yet"}</span>
                {!running && (
                  <>
                    <span aria-hidden>·</span>
                    <button
                      type="button"
                      className="text-primary-press hover:underline disabled:opacity-50"
                      disabled={busy !== null}
                      onClick={() => void act("check", { action: "check" })}
                      data-testid="update-check-now"
                    >
                      {busy === "check" ? "Checking…" : "Check now"}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {!running && (
          <div className="space-y-3 px-4 py-3.5">
            {!available ? (
              <StateSummary view={view} />
            ) : (
              <>
                {view.block === "truncated" && (
                  <p className="text-sm text-fg-2">
                    GitHub truncated the change list because there are too many changes to summarize here. Run{" "}
                    <code className="font-mono text-[13px]">./install.sh update</code> on the server so every upgrade note is shown.
                  </p>
                )}
                {last?.highlights && last.highlights.length > 0 ? (
                  <>
                    <ReleaseHighlights highlights={last.highlights} showVersions={multiRelease} />
                    <div>
                      <a className="text-sm text-primary-press hover:underline" href={last.releaseUrl ?? `${REPO_URL}/releases`} target="_blank" rel="noreferrer">
                        Read full release notes on GitHub
                      </a>
                    </div>
                  </>
                ) : (
                  last?.changes && last.changes.length > 0 && (
                    <>
                      <ul className="space-y-1 pl-4 text-sm text-fg-2">
                        {last.changes.map((c) => (
                          <li key={c.sha} className="list-disc">{c.title}</li>
                        ))}
                      </ul>
                      <div>
                        <a className="text-sm text-primary-press hover:underline" href={`${REPO_URL}/compare/${view.build.commit}...${last.latestVersion ?? "main"}`} target="_blank" rel="noreferrer">
                          See the changes on GitHub
                        </a>
                      </div>
                    </>
                  )
                )}
              </>
            )}
          </div>
        )}

        {!running && notes && (
          <div className="space-y-2.5 border-l-[3px] border-l-warning bg-warning/[0.04] px-4 py-3.5" role="note">
            <p className="text-sm font-semibold text-fg">Read this before you update</p>
            <UpgradeNotes markdown={notes} />
            <a className="inline-block text-sm text-primary-press hover:underline" href={`${REPO_URL}/blob/main/CHANGELOG.md`} target="_blank" rel="noreferrer">
              Read the upgrade notes on GitHub
            </a>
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
          <Steps view={view} current={restarting ? 4 : Math.max(1, status?.step ?? 1)} />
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
              Builds while Argus runs, backs up the database, applies {migrationSummary}, and rolls back automatically if it doesn&apos;t come up.
            </p>
          )}

          <PanelSection title={view.canUpdate ? "Rather run it yourself?" : "Update on the server"}>
            {!view.canUpdate && available && view.block === "no-updater" && (
              <p className="text-sm text-fg-2">
                This server has no updater set up, so the update runs from a terminal. On Linux, <code className="font-mono text-[13px]">./install.sh updater on</code> lets you update from here next time.
              </p>
            )}
            <CopyCommand />
          </PanelSection>

          {view.check?.allowed && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-fg-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={view.check.enabled}
                disabled={busy !== null}
                onChange={(e) => void act("switch", { action: "setCheck", enabled: e.target.checked })}
                data-testid="update-check-switch"
              />
              Check GitHub for updates twice a day
            </label>
          )}
        </>
      )}
    </SidePanel>
  );
}

/** One line on why there's no Update now. */
function StateSummary({ view }: { view: UpdateView }) {
  const last = view.check?.last;
  switch (view.block) {
    case "up-to-date":
      return <p className="text-sm text-fg-2">No newer stable release on GitHub.</p>;
    case "custom":
      return <p className="text-sm text-fg-2">This install runs a commit that doesn&apos;t match GitHub releases, so Argus doesn&apos;t compare it.</p>;
    case "branch":
      return <p className="text-sm text-fg-2">Follows <code className="font-mono text-[13px]">{view.build.branch}</code>. Updates follow stable releases on main; update this checkout on the server.</p>;
    case "unreachable":
      return <p className="text-sm text-fg-2">{last?.error ?? "Couldn't reach GitHub"}. Argus tries again at the next check.</p>;
    case "check-off":
      return <p className="text-sm text-fg-2">Update check is off, so Argus doesn&apos;t ask GitHub whether a release is waiting.</p>;
    case "unknown-version":
      return <p className="text-sm text-fg-2">This image was built without install.sh, so Argus doesn&apos;t know which version it runs. Update with the command below.</p>;
    case "not-checked":
      return <p className="text-sm text-fg-2">Not checked yet. Press Check now to ask GitHub.</p>;
    default:
      return null;
  }
}
