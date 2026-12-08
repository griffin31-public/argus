import Link from "next/link";
import { StatusPill, type JobStatus } from "@/components/ui/status-pill";
import { RelativeTime } from "@/components/ui/relative-time";
import { sparkColor } from "@/lib/job-health";
import { cn } from "@/lib/utils";
import { runHref } from "@/lib/work-items";

/** Shared building blocks of /runs/:id — the same page for report and automation runs. */

const LEVEL_COLOR: Record<string, string> = { info: "text-info", warning: "text-warning", error: "text-danger" };

export function durationLabel(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return "—";
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function RunHeader({
  kind,
  status,
  startedAt,
  trigger,
  duration,
  manageHref,
  history,
  currentId,
}: {
  kind: string;
  status: JobStatus | null;
  startedAt: string;
  trigger: string;
  duration: string;
  manageHref: string | null;
  /** Newest first: this item's recent runs. */
  history: Array<{ id: string; outcome: string; startedAt: string }>;
  currentId: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-fg-muted" data-testid="run-header">
      {status && (
        <span data-testid="run-status">
          <StatusPill status={status} />
        </span>
      )}
      <span>
        {kind} · <RelativeTime iso={startedAt} /> · {trigger} · {duration}
      </span>
      {history.length > 1 && (
        <span className="flex items-end gap-0.5" data-testid="run-timeline" aria-label="Recent runs">
          {[...history].reverse().map((r) => (
            <Link
              key={r.id}
              href={runHref(r.id)}
              title={`${r.outcome} · ${new Date(r.startedAt).toLocaleString()}`}
              aria-label={`Run of ${new Date(r.startedAt).toLocaleString()}: ${r.outcome}`}
              className={cn("h-4 w-2 rounded-sm", sparkColor(r.outcome), r.id === currentId && "ring-2 ring-accent ring-offset-1 ring-offset-bg")}
            />
          ))}
        </span>
      )}
      {manageHref && (
        <Link href={manageHref} className="ml-auto text-primary hover:underline" data-testid="manage-item">
          Edit settings →
        </Link>
      )}
    </div>
  );
}

export function RunSection({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="space-y-3 border-t border-border-subtle pt-5" data-testid={testId}>
      <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-muted">{title}</h2>
      {children}
    </section>
  );
}

export function Notice({ tone, title, children, testId }: { tone: "info" | "danger"; title: string; children: React.ReactNode; testId?: string }) {
  return (
    <div
      className={cn(
        "rounded-lg border p-3 text-sm",
        tone === "danger" ? "border-danger/30 bg-danger/5" : "border-info/25 bg-info/5",
      )}
      data-testid={testId}
    >
      <strong className={cn("text-xs uppercase tracking-wider", tone === "danger" ? "text-danger" : "text-info")}>{title}</strong>
      <p className="mt-1 text-fg-muted">{children}</p>
    </div>
  );
}

export function RunConsole({ logs }: { logs: Array<{ id: string; timestamp: string; level: string; message: string }> }) {
  return (
    <details className="border-t border-border-subtle pt-5" data-testid="run-console">
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-fg-muted">
        Console · {logs.length} {logs.length === 1 ? "line" : "lines"}
      </summary>
      <div className="mt-3 max-h-[480px] overflow-auto rounded-lg bg-sidebar-bg p-4 font-mono text-xs leading-relaxed">
        {logs.length === 0 ? (
          <span className="text-sidebar-fg-muted/50">no log entries</span>
        ) : (
          logs.map((l) => (
            <div key={l.id} className="flex items-start gap-3 rounded px-2 py-0.5">
              <span className="shrink-0 tabular-nums text-sidebar-fg-muted/50">{new Date(l.timestamp).toLocaleTimeString()}</span>
              <span className={cn(LEVEL_COLOR[l.level], "shrink-0 text-[11px] font-semibold uppercase")}>[{l.level}]</span>
              <span className="text-sidebar-fg-muted">{l.message}</span>
            </div>
          ))
        )}
      </div>
    </details>
  );
}

/** First `max` rows as a plain table; columns from the first row. */
export function RowsTable({ rows, total }: { rows: Array<Record<string, string | number>>; total: number }) {
  if (rows.length === 0) return null;
  const cols = Object.keys(rows[0]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="run-rows">
        <thead>
          <tr className="text-left text-[12px] uppercase tracking-wider text-fg-muted">
            {cols.map((c) => (
              <th key={c} className="py-1.5 pr-4 font-semibold">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c} className="py-1.5 pr-4 text-fg">{String(r[c] ?? "")}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {total > rows.length && <p className="mt-2 text-xs text-fg-muted">Showing {rows.length} of {total}. Download the CSV for all rows.</p>}
    </div>
  );
}
