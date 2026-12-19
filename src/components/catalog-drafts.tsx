"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WorkloadIcon } from "@/components/icons";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { Notice } from "@/components/ui/notice";
import { Button, Input, Label } from "@/components/ui/primitives";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { TD, TH } from "@/components/ui/table";
import { draftReportType, submitPromptText, type CatalogDraft } from "@/lib/catalog-drafts";
import { cn } from "@/lib/utils";
import type { LiveCheckResult, LiveCheckStatus } from "@/services/community/live-check";

const STATUS_LABEL: Record<LiveCheckStatus, string> = { included: "Included", excluded: "Left out", uncertain: "Can't tell" };
const STATUS_TONE: Record<LiveCheckStatus, BarTone> = { included: "ok", excluded: "muted", uncertain: "warn" };

/** Dashed tag on a draft's card and panel: not part of the catalog. */
export function DraftTag() {
  return (
    <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-dashed border-warning px-2 py-0.5 text-[11px] font-medium text-warning">
      Draft
    </span>
  );
}

/** "My drafts" at the right end of the Catalog's tabs; shown only when there are drafts. */
export function MyDraftsButton({ count, active, onClick }: { count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      data-testid="catalog-type-draft"
      className={cn(
        "inline-flex items-center gap-2 rounded-md border border-dashed px-3 py-1.5 text-sm text-fg transition-colors",
        active ? "border-warning bg-warning/15 font-medium" : "border-warning/70 bg-warning/5 hover:bg-warning/10",
      )}
    >
      My drafts <span className="font-mono text-xs text-warning">{count}</span>
    </button>
  );
}

/**
 * The Catalog's drafts view: reports a coding agent put in
 * `data/community-drafts/`. A draft runs only as a job an admin schedules from
 * it. A live check sends nothing; its only email is a [TEST] copy sent on purpose.
 */
export function CatalogDraftsView({ drafts, folder }: { drafts: CatalogDraft[]; folder: string }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = drafts.find((d) => d.id === openId) ?? null;

  return (
    <div className="space-y-3" data-testid="catalog-drafts">
      <p className="text-sm text-fg-muted">
        Reports your coding agent put in <code className="font-mono text-xs">{folder}</code>. Check one on your tenant before you open a
        pull request. A draft runs only when you schedule it as a job. Checking sends nothing.
      </p>
      <p className="font-mono text-xs text-fg-muted" data-testid="catalog-drafts-count">
        {drafts.length} {drafts.length === 1 ? "draft" : "drafts"}
      </p>
      <div className="@container">
        <div className="grid gap-3 @2xl:grid-cols-2">
          {drafts.map((d) => (
            <DraftCard key={d.id} draft={d} onOpen={() => setOpenId(d.id)} />
          ))}
        </div>
      </div>
      {open && (
        <DraftPanel
          key={open.id}
          initial={open}
          folder={folder}
          onClose={() => setOpenId(null)}
          onDeleted={() => {
            setOpenId(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function DraftCard({ draft, onOpen }: { draft: CatalogDraft; onOpen: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`catalog-draft-card-${draft.id}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group flex h-full min-w-0 cursor-pointer flex-col gap-2.5 rounded-lg border border-dashed border-border bg-surface p-4 shadow-sm transition-colors duration-150 hover:border-border-strong focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-subtle">
            <WorkloadIcon icon={draft.icon ?? "graph"} className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold leading-snug text-fg">{draft.title ?? draft.id}</h3>
            <p className="truncate font-mono text-xs text-fg-muted">{draft.fileName}</p>
          </div>
        </div>
        <DraftTag />
      </div>
      <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-fg-muted">
        {draft.summary ?? "This draft doesn't pass its checks yet, so Argus can't read its summary."}
      </p>
      <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-xs text-fg-muted">
        <span className="truncate">
          {draft.author && <span className="font-medium text-fg">{draft.author} · </span>}
          {draft.inCatalogNow ? (
            <span className="font-medium text-info">In the catalog now · move it</span>
          ) : draft.submittedPr ? (
            <span className="font-medium text-fg-2">Submitted · waiting for review</span>
          ) : draft.ready ? (
            draft.inCatalog ? "Ready to check · changes a report in the catalog" : "Ready to check"
          ) : (
            <span className="font-medium text-warning">{draft.problems.length} to fix</span>
          )}
        </span>
        <span className="shrink-0 font-medium text-fg-2 group-hover:text-fg">{draft.ready ? "Check" : "Open"} →</span>
      </div>
    </div>
  );
}

function DraftPanel({
  initial,
  folder,
  onClose,
  onDeleted,
}: {
  initial: CatalogDraft;
  folder: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [draft, setDraft] = useState<CatalogDraft | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LiveCheckResult | null>(null);

  // The files may have changed since the page loaded (the agent keeps editing them): read them again.
  useEffect(() => {
    let live = true;
    fetch("/api/catalog/drafts")
      .then((r) => r.json())
      .then((body) => {
        if (live && body.success) setDraft((body.data.drafts as CatalogDraft[]).find((d) => d.id === initial.id) ?? null);
      })
      .catch(() => {
        /* keep what the page loaded */
      });
    return () => {
      live = false;
    };
  }, [initial.id]);

  async function runCheck() {
    setBusy(true);
    setError(null);
    try {
      const body = await (await fetch(`/api/catalog/drafts/${encodeURIComponent(initial.id)}/check`, { method: "POST" })).json();
      if (body.success) setResult(body.data);
      else setError(body.error?.message ?? "The check failed.");
    } catch {
      setError("Argus could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const title = draft?.title ?? initial.title ?? initial.id;
  return (
    <SidePanel
      title={title}
      subtitle={`Report draft${draft?.product ? ` · ${draft.product}` : ""}`}
      icon={
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface">
          <WorkloadIcon icon={draft?.icon ?? initial.icon ?? "graph"} className="h-5 w-5" />
        </span>
      }
      onClose={onClose}
      wide
      testId="catalog-draft-panel"
      footer={
        <PanelActions onCancel={onClose} cancelLabel="Close">
          {draft?.ready && (
            <Button type="button" variant="solid" onClick={runCheck} disabled={busy} data-testid="catalog-draft-check">
              {busy ? "Checking…" : result ? "Check again" : "Check on live data"}
            </Button>
          )}
        </PanelActions>
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <DraftTag />
        <span>
          {initial.inCatalogNow ? "In the catalog now" : initial.inCatalog ? "Changes a report in the catalog" : "Not in the catalog yet"} · read-only ·{" "}
          <span className="font-mono">{initial.fileName}</span>
          {draft?.author && ` · ${draft.author}`}
        </span>
      </div>

      {!draft ? (
        <Notice tone="warn" title="This draft is gone">
          Its files are no longer in the drafts folder.
        </Notice>
      ) : (
        <>
          {initial.inCatalogNow && <MoveToCatalog draft={initial} onMoved={onDeleted} />}
          {initial.submittedPr && !initial.inCatalogNow && (
            <Notice tone="info" title="Submitted" testId="catalog-draft-submitted">
              In{" "}
              <a href={initial.submittedPr} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                pull request #{initial.submittedPr.split("/").pop()}
              </a>
              . Its jobs keep running from this draft. Once the report is in an Argus release you install, you can move them to it here.
            </Notice>
          )}
          {draft.summary && <p className="text-sm text-fg-2">{draft.summary}</p>}

          {!draft.ready && (
            <>
              <Notice tone="warn" title="Not ready to check yet">
                Copy the list below to your coding agent. Open this panel again after it fixes the files.
              </Notice>
              <PanelSection title={`What to fix (${draft.problems.length})`}>
                <FixList text={fixListText(draft, folder)} />
              </PanelSection>
            </>
          )}

          {draft.ready && !result && !error && (
            <PanelSection title="Try it on your tenant">
              <p className="text-sm text-fg-muted">
                Runs this draft once on your tenant&apos;s data and shows which rows it would report, and why. Nothing is saved and no
                email is sent.
              </p>
            </PanelSection>
          )}
        </>
      )}

      {error && (
        <Notice tone="danger" title="The check didn't finish" testId="catalog-draft-error">
          {error}
        </Notice>
      )}

      {result && <CheckResult result={result} draftId={initial.id} />}

      {draft?.ready && !initial.inCatalogNow && (
        <>
          <ScheduleDraft draftId={initial.id} jobs={initial.jobs ?? []} onSchedule={onClose} />
          {!initial.submittedPr && <SubmitDraft draft={draft} folder={folder} />}
        </>
      )}

      {draft && <DeleteDraft draft={draft} jobs={initial.jobs ?? []} onDeleted={onDeleted} />}
    </SidePanel>
  );
}

function CountTile({ n, label, tone, testId }: { n: number; label: string; tone?: string; testId: string }) {
  return (
    <div className="flex-1 rounded-lg border border-border-subtle bg-surface px-3.5 py-3" data-testid={testId}>
      <div className={cn("font-mono text-2xl", tone ?? "text-fg")}>{n}</div>
      <div className="text-xs text-fg-muted">{label}</div>
    </div>
  );
}

function CheckResult({ result, draftId }: { result: LiveCheckResult; draftId: string }) {
  const { counts } = result;
  // The report's first column names the row (a user, a guest, a device…).
  const nameColumn = result.columns[0];
  return (
    <>
      <PanelSection title="Result on your tenant">
        <div className="flex gap-2">
          <CountTile n={counts.included} label="would be reported" testId="catalog-draft-included" />
          <CountTile n={counts.excluded} label="left out" tone="text-fg-muted" testId="catalog-draft-excluded" />
          <CountTile n={counts.uncertain} label="can't tell" tone={counts.uncertain > 0 ? "text-warning" : "text-fg-muted"} testId="catalog-draft-uncertain" />
        </div>
        <p className="text-xs text-fg-muted">
          Checked just now · {counts.total} {counts.total === 1 ? "row" : "rows"} read · nothing saved, no email sent
        </p>
      </PanelSection>
      {result.truncated && (
        <Notice tone="warn" title="Not every row was read">
          Graph had more rows than Argus reads in one run, so these numbers are a lower bound.
        </Notice>
      )}
      {counts.uncertain > 0 && (
        <Notice tone="warn" title={counts.uncertain === 1 ? "1 row is missing a value" : `${counts.uncertain} rows are missing a value`}>
          A real run would leave {counts.uncertain === 1 ? "it" : "them"} out without saying so. {result.uncertainAdvice}
        </Notice>
      )}
      {result.rows.length > 0 && (
        <div className="relative overflow-x-auto rounded-lg border border-border-subtle bg-surface">
          <table className="w-full text-sm" data-testid="catalog-draft-rows">
            <thead className="bg-bg-subtle/50">
              <tr>
                <th className={TH}>Result</th>
                <th className={TH}>{nameColumn}</th>
                <th className={TH}>Why</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {result.rows.map((r, i) => (
                <tr key={i}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <BarStatus tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</BarStatus>
                  </td>
                  <td className={`${TD} max-w-56 truncate`} title={String(r.cells[nameColumn] ?? "")}>
                    {r.cells[nameColumn] ?? "—"}
                  </td>
                  <td className={`${TD} text-fg-2`}>{r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result.rowsShown < counts.total && (
        <p className="text-xs text-fg-muted">
          Showing the first {result.rowsShown} of {counts.total} rows, the ones that can&apos;t be told first.
        </p>
      )}
      <PanelSection title="The email">
        <p className="text-xs text-fg-muted">What a real run would send now. This is a preview: nothing was sent.</p>
        <p className="text-sm" data-testid="catalog-draft-rule">
          <span className={result.rule.send ? "font-medium text-fg" : "font-medium text-fg-muted"}>
            {result.rule.send ? "Would send." : "Would stay silent."}
          </span>{" "}
          <span className="text-fg-muted">{result.rule.text}</span>
        </p>
        <p className="text-sm" data-testid="catalog-draft-email-subject">
          <span className="text-fg-muted">Subject: </span>
          {result.email.subject}
        </p>
        {/* Empty sandbox: the email's HTML can't run scripts or reach this page. */}
        <iframe
          title="Email preview"
          sandbox=""
          srcDoc={result.email.html}
          className="h-[36rem] w-full rounded-lg border border-border-subtle bg-white"
          data-testid="catalog-draft-email"
        />
        <SendEmail draftId={draftId} />
      </PanelSection>
    </>
  );
}

/** The "What to fix" text as a coding agent gets it: which file, then one problem per line. */
function fixListText(draft: CatalogDraft, folder: string): string {
  return [`Fix ${draft.fileName} in ${folder}:`, ...draft.problems].join("\n");
}

function FixList({ text }: { text: string }) {
  return <CopyBox text={text} testId="catalog-draft-problems" />;
}

/** Text a coding agent gets, with a Copy button. */
function CopyBox({ text, testId }: { text: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <div className="relative">
      <pre
        className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-surface-2/40 p-3 pr-20 font-mono text-[12px] leading-relaxed text-fg"
        data-testid={testId}
      >
        {text}
      </pre>
      <Button variant="outline" size="sm" className="absolute right-2 top-2" onClick={copy} data-testid={`${testId}-copy`}>
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/**
 * Run the draft on a schedule: opens the usual "Add report" panel for `draft:<id>`.
 * The job reads the draft file on every run, so the agent's edits change it.
 */
function ScheduleDraft({ draftId, jobs, onSchedule }: { draftId: string; jobs: { id: string; name: string }[]; onSchedule: () => void }) {
  const router = useRouter();
  const addHref = `/catalog?type=draft&new=report:${draftReportType(encodeURIComponent(draftId))}`;
  return (
    <PanelSection title="Run it on a schedule" className="border-t border-border-subtle pt-5">
      <p className="text-sm text-fg-muted">
        Make a job that runs this draft from its file, like any report. Each run reads the file again, so your agent&apos;s edits change
        the job. Who gets the email is up to your alerts.
      </p>
      {jobs.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="catalog-draft-jobs">
          {jobs.map((j) => (
            <li key={j.id}>
              <Link href={`/jobs?edit=job:${encodeURIComponent(j.id)}`} className="font-medium text-fg underline-offset-2 hover:underline">
                {j.name}
              </Link>{" "}
              <span className="text-fg-muted">already runs this draft</span>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        data-testid="catalog-draft-schedule"
        onClick={() => {
          onSchedule();
          router.push(addHref, { scroll: false });
        }}
      >
        {jobs.length > 0 ? "Schedule another job" : "Schedule as a job"}
      </Button>
    </PanelSection>
  );
}

/** Hand the draft to the contributor's coding agent, which opens the pull request. */
function SubmitDraft({ draft, folder }: { draft: CatalogDraft; folder: string }) {
  return (
    <PanelSection title="Submit to Argus" className="border-t border-border-subtle pt-5">
      <p className="text-sm text-fg-muted">
        When it works, copy this to your coding agent. It opens the pull request to Argus with the community report skill and shows
        you the text first. Argus never needs access to your GitHub.
      </p>
      <CopyBox text={submitPromptText(draft, folder)} testId="catalog-draft-submit" />
    </PanelSection>
  );
}

/** Send the email above to one address, marked [TEST], to see it in a real inbox. */
function SendEmail({ draftId }: { draftId: string }) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/catalog/drafts/${encodeURIComponent(draftId)}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to }),
      });
      const body = await res.json();
      setNote(body.success ? { tone: "ok", text: `Sent to ${body.data.to}, marked [TEST].` } : { tone: "danger", text: body.error?.message ?? "Not sent." });
    } catch {
      setNote({ tone: "danger", text: "Argus could not be reached. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="space-y-2" data-testid="catalog-draft-send">
      <Label htmlFor="draft-send-to">Send it to</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="draft-send-to" className="min-w-0 flex-1 basis-56" type="email" required placeholder="you@company.com" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button type="submit" variant="solid" disabled={busy || !to.trim()} data-testid="catalog-draft-send-button">
          {busy ? "Checking and sending…" : "Recheck and send test email"}
        </Button>
      </div>
      <p className="text-xs text-fg-muted">Checks the tenant again and sends that email once, with [TEST] in the subject.</p>
      {note && (
        <p className={cn("text-sm", note.tone === "ok" ? "text-success" : "text-danger")} role="status" data-testid="catalog-draft-send-note">
          {note.text}
        </p>
      )}
    </form>
  );
}

/**
 * The draft's report reached the catalog (merged and installed): move its jobs to
 * the catalog report, keeping their history, then delete the draft's files.
 */
function MoveToCatalog({ draft, onMoved }: { draft: CatalogDraft; onMoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const jobs = draft.jobs ?? [];

  async function move() {
    setBusy(true);
    setError(null);
    try {
      const body = await (await fetch(`/api/catalog/drafts/${encodeURIComponent(draft.id)}/move`, { method: "POST" })).json();
      if (body.success) onMoved();
      else setError(body.error?.message ?? "The draft was not moved.");
    } catch {
      setError("Argus could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Notice tone="info" title="In the catalog now" testId="catalog-draft-in-catalog">
      <p>
        This report is in the catalog at this version or newer.{" "}
        {jobs.length === 0
          ? "Move to catalog deletes the draft's files."
          : `Move to catalog switches ${jobs.length === 1 ? "its job" : `its ${jobs.length} jobs`} to the catalog report, keeping ${jobs.length === 1 ? "its" : "their"} run history, then deletes the draft's files.`}
      </p>
      <Button type="button" variant="solid" size="sm" className="mt-2" disabled={busy} onClick={() => void move()} data-testid="catalog-draft-move">
        {busy ? "Moving…" : "Move to catalog"}
      </Button>
      {error && <p className="mt-1 text-sm text-danger">{error}</p>}
    </Notice>
  );
}

/** Danger zone: remove the draft's files from the drafts folder, after asking. */
function DeleteDraft({ draft, jobs, onDeleted }: { draft: CatalogDraft; jobs: { id: string; name: string }[]; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const body = await (await fetch(`/api/catalog/drafts/${encodeURIComponent(draft.id)}`, { method: "DELETE" })).json();
      if (body.success) onDeleted();
      else setError(body.error?.message ?? "The draft was not deleted.");
    } catch {
      setError("Argus could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PanelSection title="Danger zone" className="border-t border-danger/20 pt-5">
      <p className="text-xs text-fg-muted">
        Deletes <span className="font-mono">{draft.fileName}</span> and its .md from the drafts folder.{" "}
        {draft.repoCopy ? (
          "The copy in community-reports/ stays."
        ) : (
          <span className="font-medium text-danger" data-testid="catalog-draft-only-copy">
            There is no copy in community-reports/, so this is the only copy and it can&apos;t be undone. Copy the files somewhere first if you want to keep them.
          </span>
        )}
      </p>
      {jobs.length > 0 && (
        <p className="text-xs font-medium text-warning" data-testid="catalog-draft-delete-jobs">
          {jobs.length === 1 ? "1 job runs" : `${jobs.length} jobs run`} this draft. Its runs fail until you delete {jobs.length === 1 ? "it" : "them"} or
          put the draft back.
        </p>
      )}
      {confirm ? (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" className="flex-1" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="danger" className="flex-1" disabled={busy} onClick={() => void remove()} data-testid="catalog-draft-delete-confirm">
            {busy ? "Deleting…" : "Delete draft"}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="danger" className="w-full" onClick={() => setConfirm(true)} data-testid="catalog-draft-delete">
          Delete draft
        </Button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </PanelSection>
  );
}
