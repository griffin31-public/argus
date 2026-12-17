"use client";

import { useCallback, useEffect, useState } from "react";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { Notice } from "@/components/ui/notice";
import { Button } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { ROW_ACTIONS, ROW_LINK, TD, TH } from "@/components/ui/table";
import type { LiveCheckResult, LiveCheckStatus } from "@/services/community/live-check";

/** One draft as GET /api/catalog/drafts returns it. */
export interface CatalogDraft {
  id: string;
  fileName: string;
  ready: boolean;
  problems: string[];
  updatedAt: string;
  inCatalog: boolean;
  title?: string;
  summary?: string;
  product?: string;
  author?: string;
}

const STATUS_LABEL: Record<LiveCheckStatus, string> = { included: "Included", excluded: "Left out", uncertain: "Can't tell" };
const STATUS_TONE: Record<LiveCheckStatus, BarTone> = { included: "ok", excluded: "muted", uncertain: "warn" };

/**
 * Report drafts (`data/community-drafts/`): reports someone is still writing,
 * listed apart from the catalog. A draft never runs on a schedule and never
 * sends email; the only thing it does is a live check, on request.
 * Shows nothing when the folder is empty or missing.
 */
export function CatalogDrafts() {
  const [drafts, setDrafts] = useState<CatalogDraft[]>([]);
  const [folder, setFolder] = useState("data/community-drafts");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetch("/api/catalog/drafts")
        .then((r) => r.json())
        .then((body) => {
          if (!body.success) return;
          setDrafts(body.data.drafts);
          setFolder(body.data.folder);
        })
        .catch(() => {
          /* drafts are optional; the catalog works without them */
        }),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (drafts.length === 0) return null;
  const open = drafts.find((d) => d.id === openId) ?? null;

  return (
    <section className="mb-4 rounded-lg border border-border bg-surface shadow-sm" data-testid="catalog-drafts">
      <div className="flex flex-wrap items-baseline gap-2 px-4 pt-3.5">
        <h2 className="text-base font-semibold">Report drafts</h2>
        <span className="font-mono text-xs text-fg-muted">{drafts.length}</span>
      </div>
      <p className="px-4 pb-3 pt-1 text-sm text-fg-muted">
        Reports in <code className="font-mono text-xs">{folder}</code> that aren&apos;t in the catalog yet. Check one on your
        tenant&apos;s data before you open a pull request. Drafts never run on a schedule and never send email.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-y border-border-subtle bg-bg-subtle/50">
            <tr>
              <th className={TH}>Draft</th>
              <th className={TH}>State</th>
              <th className={TH}>Changed</th>
              <th className={TH}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {drafts.map((d) => (
              <tr
                key={d.id}
                className={ROW_LINK}
                onClick={() => setOpenId(d.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setOpenId(d.id);
                  }
                }}
                tabIndex={0}
                data-testid={`catalog-draft-${d.id}`}
              >
                <td className={TD}>
                  <div className="font-medium">{d.title ?? d.id}</div>
                  <div className="font-mono text-xs text-fg-muted">
                    {d.fileName}
                    {d.inCatalog && " · changes a report in the catalog"}
                  </div>
                </td>
                <td className={TD}>
                  {d.ready ? (
                    <BarStatus tone="ok">Ready to check</BarStatus>
                  ) : (
                    <BarStatus tone="warn">
                      {d.problems.length} to fix
                    </BarStatus>
                  )}
                </td>
                <td className={`${TD} font-mono text-xs text-fg-muted`}>
                  <RelativeTime iso={d.updatedAt} />
                </td>
                <td className={`${TD} text-right`}>
                  <Button size="sm" variant="link" className={ROW_ACTIONS} tabIndex={-1}>
                    {d.ready ? "Check" : "Open"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <DraftPanel
          key={open.id}
          draft={open}
          onClose={() => setOpenId(null)}
          onReload={() => void load()}
        />
      )}
    </section>
  );
}

function DraftPanel({ draft, onClose, onReload }: { draft: CatalogDraft; onClose: () => void; onReload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LiveCheckResult | null>(null);

  async function runCheck() {
    setBusy(true);
    setError(null);
    try {
      const body = await (await fetch(`/api/catalog/drafts/${encodeURIComponent(draft.id)}/check`, { method: "POST" })).json();
      if (body.success) setResult(body.data);
      else setError(body.error?.message ?? "The check failed.");
    } catch {
      setError("Argus could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SidePanel
      title={draft.title ?? draft.id}
      subtitle={`Report draft · ${draft.fileName}`}
      onClose={onClose}
      wide
      testId="catalog-draft-panel"
      footer={
        <PanelActions onCancel={onClose} cancelLabel="Close">
          <Button type="button" variant="outline" onClick={onReload}>
            Read files again
          </Button>
          {draft.ready && (
            <Button type="button" variant="solid" onClick={runCheck} disabled={busy} data-testid="catalog-draft-check">
              {busy ? "Checking…" : result ? "Check again" : "Check on live data"}
            </Button>
          )}
        </PanelActions>
      }
    >
      {draft.summary && <p className="text-sm text-fg-2">{draft.summary}</p>}

      {!draft.ready && (
        <PanelSection title="What to fix">
          <p className="text-sm text-fg-muted">
            Fix these in the draft&apos;s files, then read the files again. <code className="font-mono text-xs">bun run report:test</code> shows the same list.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="catalog-draft-problems">
            {draft.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </PanelSection>
      )}

      {draft.ready && !result && !error && (
        <PanelSection title="Live check">
          <p className="text-sm text-fg-muted">
            Runs the draft once on your tenant with the Reporting app and shows, for every row, whether the report would include
            it and why. It only reads: nothing is saved and no email is sent.
          </p>
        </PanelSection>
      )}

      {error && (
        <Notice tone="danger" title="The check didn't finish" testId="catalog-draft-error">
          {error}
        </Notice>
      )}

      {result && <CheckResult result={result} />}
    </SidePanel>
  );
}

function CheckResult({ result }: { result: LiveCheckResult }) {
  const { counts } = result;
  return (
    <PanelSection title="Live check">
      <p className="font-mono text-xs text-fg-muted" data-testid="catalog-draft-counts">
        {counts.total} rows · {counts.included} included · {counts.excluded} left out · {counts.uncertain} can&apos;t tell
      </p>
      <p className="break-all font-mono text-xs text-fg-muted">GET {result.request}</p>
      {result.truncated && (
        <Notice tone="warn" title="Not every row was read">
          Graph had more pages than Argus reads in one run, so these counts are a lower bound.
        </Notice>
      )}
      {counts.uncertain > 0 && (
        <Notice tone="warn" title={`${counts.uncertain} row(s) left out because a value is missing`}>
          A real run leaves these out without saying so. Check whether the report should select or test another field.
        </Notice>
      )}
      {result.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border-subtle">
          <table className="w-full text-sm" data-testid="catalog-draft-rows">
            <thead className="bg-bg-subtle/50">
              <tr>
                <th className={TH}>Result</th>
                <th className={TH}>Why</th>
                {result.columns.map((c) => (
                  <th key={c} className={TH}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {result.rows.map((r, i) => (
                <tr key={i}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <BarStatus tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</BarStatus>
                  </td>
                  <td className={`${TD} min-w-48 text-fg-2`}>{r.reason}</td>
                  {result.columns.map((c) => (
                    <td key={c} className={`${TD} max-w-64 truncate`} title={String(r.cells[c] ?? "")}>
                      {r.cells[c] ?? "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result.rowsShown < counts.total && (
        <p className="text-xs text-fg-muted">
          Showing the first {result.rowsShown} of {counts.total} rows (rows that can&apos;t be told first).
        </p>
      )}
    </PanelSection>
  );
}
