"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, Select, EmptyState } from "@/components/ui/primitives";
import { StatusPill } from "@/components/ui/status-pill";
import { RelativeTime } from "@/components/ui/relative-time";
import { useRouter } from "next/navigation";
import { ModeTag } from "@/components/ui/bar-status";
import { ROW_LINK, TD, TH, TOOLBAR } from "@/components/ui/table";
import { formatDuration, runPillStatus, runSummary } from "@/lib/activity";

export interface RunRow {
  id: string;
  source: "report" | "automation";
  name: string;
  status: string;
  trigger: string | null;
  mode: "audit" | "enforce" | "rollback" | null;
  startedAt: string;
  durationMs: number | null;
  records: number;
  changes: number | null;
  errorMessage: string | null;
  href: string;
}

const PAGE_SIZE = 50;

/** One table for report executions and automation runs, newest first. */
export function ActivityRuns({ initialSource = "all" }: { initialSource?: "all" | "report" | "automation" }) {
  const router = useRouter();
  const [rows, setRows] = useState<RunRow[]>([]);
  const [source, setSource] = useState<string>(initialSource);
  const [outcome, setOutcome] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), source, outcome });
      if (cursor) qs.set("cursor", cursor);
      const res = await fetch(`/api/runs?${qs.toString()}`);
      const body = await res.json();
      return body.success
        ? { rows: body.data as RunRow[], total: (body.meta?.total ?? null) as number | null, next: (body.meta?.nextCursor ?? null) as string | null }
        : null;
    },
    [source, outcome],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchPage(null).then((page) => {
      if (cancelled) return;
      if (page) {
        setRows(page.rows);
        setTotal(page.total);
        setNextCursor(page.next);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchPage]);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    const page = await fetchPage(nextCursor);
    if (page) {
      setRows((prev) => [...prev, ...page.rows]);
      setTotal(page.total);
      setNextCursor(page.next);
    }
    setLoadingMore(false);
  }

  return (
    <Card className="overflow-hidden">
      <div className={TOOLBAR}>
        <Select
          value={source}
          onChange={(e) => {
            setLoading(true);
            setSource(e.target.value);
          }}
          aria-label="Filter runs by source"
          data-testid="run-source-filter"
          className="w-auto"
        >
          <option value="all">Kind: Any</option>
          <option value="report">Kind: Reports</option>
          <option value="automation">Kind: Automations</option>
        </Select>
        <Select
          value={outcome}
          onChange={(e) => {
            setLoading(true);
            setOutcome(e.target.value);
          }}
          aria-label="Filter runs by outcome"
          data-testid="run-outcome-filter"
          className="w-auto"
        >
          <option value="all">Outcome: Any</option>
          <option value="ok">Outcome: Succeeded</option>
          <option value="attention">Outcome: Needs attention</option>
          <option value="failed">Outcome: Failed</option>
        </Select>
        {total !== null && (
          <span className="ml-auto font-mono text-xs text-fg-muted" data-testid="run-count">
            {rows.length}
            {total !== rows.length ? ` of ${total}` : ""} {total === 1 ? "run" : "runs"}
          </span>
        )}
      </div>

      {loading ? (
        <p className="border-t border-border-subtle px-4 py-6 text-sm text-fg-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <div className="border-t border-border-subtle p-4">
          <EmptyState title="No runs yet" hint="Report jobs and automation policies show up here every time they run." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="run-list">
            <thead className="border-y border-border-subtle">
              <tr>
                <th className={TH}>Job</th>
                <th className={TH}>Kind</th>
                <th className={TH}>Outcome</th>
                <th className={TH}>Result</th>
                <th className={TH}>Took</th>
                <th className={TH}>Started by</th>
                <th className={`${TH} text-right`}>When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {rows.map((r) => (
                <tr
                  key={`${r.source}:${r.id}`}
                  data-testid="run-row"
                  data-source={r.source}
                  onClick={() => router.push(r.href)}
                  className={ROW_LINK}
                >
                  <td className={TD}>
                    <Link href={r.href} className="text-fg" onClick={(e) => e.stopPropagation()} title={r.errorMessage ?? undefined}>
                      {r.name}
                    </Link>
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    {r.source === "report" ? "Report" : "Automation"}
                    {r.mode && <ModeTag mode={r.mode} className="ml-2" />}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <StatusPill status={runPillStatus(r.status)} />
                  </td>
                  <td className={`${TD} whitespace-nowrap text-fg-muted`}>{runSummary(r)}</td>
                  <td className={`${TD} whitespace-nowrap font-mono text-xs text-fg-muted`}>{formatDuration(r.durationMs)}</td>
                  <td className={`${TD} whitespace-nowrap capitalize text-fg-muted`}>{r.trigger ?? "—"}</td>
                  <td className={`${TD} whitespace-nowrap text-right text-fg-muted`}>
                    <RelativeTime iso={r.startedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && nextCursor && (
        <div className="flex justify-center border-t border-border-subtle p-3">
          <Button variant="ghost" size="sm" onClick={() => void loadMore()} disabled={loadingMore} data-testid="runs-load-more">
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </Card>
  );
}
