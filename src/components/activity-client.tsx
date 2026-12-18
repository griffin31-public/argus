"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, EmptyState, Input, Select } from "@/components/ui/primitives";
import { PanelSection, SidePanel } from "@/components/ui/side-panel";
import {
  formatLogTimestamp,
  type ActivityAreaFilter,
  type ActivityFeedItem,
  type ActivityOutcomeFilter,
} from "@/lib/activity";
import { toCsv } from "@/lib/export";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 100;

type TimeRangeFilter = "all" | "24h" | "7d" | "30d";

const AREA_OPTIONS: ReadonlyArray<{ value: ActivityAreaFilter; label: string }> = [
  { value: "all", label: "All areas" },
  { value: "runs", label: "All runs" },
  { value: "report", label: "Report runs" },
  { value: "automation", label: "Automation runs" },
  { value: "events", label: "All events" },
  { value: "users", label: "Users" },
  { value: "mail", label: "Mail" },
  { value: "integrations", label: "Integrations" },
  { value: "system", label: "System" },
];

const OUTCOME_OPTIONS: ReadonlyArray<{ value: ActivityOutcomeFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "attention", label: "Warnings & errors" },
  { value: "failed", label: "Errors only" },
];

const RANGE_OPTIONS: ReadonlyArray<{ value: TimeRangeFilter; label: string }> = [
  { value: "all", label: "All time" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
];

function rangeToFromIso(range: TimeRangeFilter): string | undefined {
  if (range === "all") return undefined;
  const hours = range === "24h" ? 24 : range === "7d" ? 24 * 7 : 24 * 30;
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function downloadActivityCsv(rows: ActivityFeedItem[]) {
  const header = ["Timestamp", "Area", "Status", "Event", "Target / Summary", "Actor"];
  const csv = toCsv([
    header,
    ...rows.map((r) => [formatLogTimestamp(r.timestamp), r.areaLabel, r.statusLabel, r.title, r.subtitle, r.actor]),
  ]);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `argus-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ActivityClient({
  initialArea = "all",
  initialOutcome = "all",
}: {
  initialArea?: ActivityAreaFilter;
  initialOutcome?: ActivityOutcomeFilter;
}) {
  const router = useRouter();
  const [area, setArea] = useState<ActivityAreaFilter>(initialArea);
  const [outcome, setOutcome] = useState<ActivityOutcomeFilter>(initialOutcome);
  const [range, setRange] = useState<TimeRangeFilter>("all");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [rows, setRows] = useState<ActivityFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<ActivityFeedItem | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = query.trim();
      setDebouncedQuery((prev) => {
        if (prev !== next) setLoading(true);
        return next;
      });
    }, 180);
    return () => clearTimeout(t);
  }, [query]);

  // Keep the URL shareable without re-rendering the server page on every filter change.
  function syncUrl(nextArea: ActivityAreaFilter, nextOutcome: ActivityOutcomeFilter) {
    const qs = new URLSearchParams();
    if (nextArea !== "all") qs.set("area", nextArea);
    if (nextOutcome !== "all") qs.set("outcome", nextOutcome);
    const suffix = qs.toString();
    window.history.replaceState(null, "", suffix ? `/activity?${suffix}` : "/activity");
  }

  const fetchPage = useCallback(
    async (cursor: string | null, signal?: AbortSignal) => {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), area, outcome });
      const fromIso = rangeToFromIso(range);
      if (fromIso) qs.set("from", fromIso);
      if (debouncedQuery) qs.set("q", debouncedQuery);
      if (cursor) qs.set("cursor", cursor);
      const res = await fetch(`/api/activity?${qs.toString()}`, { signal });
      const body = await res.json();
      if (!body.success) return null;
      return {
        rows: body.data as ActivityFeedItem[],
        total: (body.meta?.total ?? null) as number | null,
        next: (body.meta?.nextCursor ?? null) as string | null,
      };
    },
    [area, outcome, range, debouncedQuery],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    fetchPage(null, ctrl.signal)
      .then((page) => {
        if (page) {
          setRows(page.rows);
          setTotal(page.total);
          setNextCursor(page.next);
        }
        setLoading(false);
      })
      .catch(() => {
        // An aborted request belongs to an older filter; the newer one owns the loading state.
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [fetchPage]);

  async function loadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    const page = await fetchPage(nextCursor);
    if (page) {
      // total comes with the first page only.
      setRows((prev) => [...prev, ...page.rows]);
      setNextCursor(page.next);
    }
    setLoadingMore(false);
  }

  function handleAreaChange(next: ActivityAreaFilter) {
    setLoading(true);
    setArea(next);
    syncUrl(next, outcome);
  }

  function handleOutcomeChange(next: ActivityOutcomeFilter) {
    setLoading(true);
    setOutcome(next);
    syncUrl(area, next);
  }

  function handleRangeChange(next: TimeRangeFilter) {
    setLoading(true);
    setRange(next);
  }

  function clearFilters() {
    setLoading(true);
    setArea("all");
    setOutcome("all");
    setRange("all");
    setQuery("");
    setDebouncedQuery("");
    syncUrl("all", "all");
  }

  const anyFilter = area !== "all" || outcome !== "all" || range !== "all" || query.trim() !== "";

  function openItem(item: ActivityFeedItem) {
    if (item.href) {
      router.push(item.href);
    } else {
      setSelectedEvent(item);
    }
  }

  return (
    <div className="space-y-3" data-testid="activity-page">
      {/* Operational Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={area}
          onChange={(e) => handleAreaChange(e.target.value as ActivityAreaFilter)}
          aria-label="Filter activity by area"
          data-testid="activity-area-filter"
          className="h-8.5 w-44 py-0 text-[13px]"
        >
          {AREA_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>

        <Select
          value={outcome}
          onChange={(e) => handleOutcomeChange(e.target.value as ActivityOutcomeFilter)}
          aria-label="Filter activity by status"
          data-testid="activity-outcome-filter"
          className="h-8.5 w-44 py-0 text-[13px]"
        >
          {OUTCOME_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>

        <Select
          value={range}
          onChange={(e) => handleRangeChange(e.target.value as TimeRangeFilter)}
          aria-label="Filter activity by time range"
          data-testid="activity-range-filter"
          className="h-8.5 w-40 py-0 text-[13px]"
        >
          {RANGE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {total !== null && (
            <span className="mr-1 hidden text-xs tabular-nums text-fg-muted md:inline" data-testid="result-count">
              {rows.length}
              {total !== rows.length ? ` of ${total}` : ""} {total === 1 ? "entry" : "entries"}
            </span>
          )}
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search logs…"
            aria-label="Search logs"
            data-testid="activity-search"
            className="h-8.5 w-56 text-[13px]"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={rows.length === 0}
            onClick={() => downloadActivityCsv(rows)}
            data-testid="activity-export-csv"
            className="h-8.5 text-[12.5px]"
          >
            Export CSV
          </Button>
        </div>
      </div>

      {/* Single-Line High-Density Enterprise Log Table */}
      {!loading && rows.length === 0 ? (
        <EmptyState
          title={anyFilter ? "Nothing matches these filters" : "No activity yet"}
          hint={
            anyFilter
              ? "Try clearing the search or widening the area, status, and time range filters."
              : "Runs, mail delivery, sign-ins, and admin changes appear here automatically."
          }
          action={
            anyFilter ? (
              <Button variant="outline" size="sm" onClick={clearFilters} data-testid="activity-clear-filters">
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="relative overflow-x-auto rounded-lg border border-border/60 bg-surface">
          <table className="w-full min-w-[880px] table-fixed border-collapse text-[13.5px]" data-testid="data-table">
            <colgroup>
              <col className="w-[172px]" />
              <col className="w-[144px]" />
              <col className="w-[240px]" />
              <col />
              <col className="w-[170px]" />
              <col className="w-[36px]" />
            </colgroup>
            <thead className="border-b border-border/60 bg-surface-2/35 text-left text-xs text-fg-muted">
              <tr className="h-[34px]">
                <th className="px-3.5 pl-4 font-medium">Date &amp; time</th>
                <th className="px-3.5 font-medium">Area</th>
                <th className="px-3.5 font-medium">Event</th>
                <th className="px-3.5 font-medium">Target / Summary</th>
                <th className="px-3.5 font-medium">Actor</th>
                <th className="pr-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40" data-testid="activity-list">
              {loading ? (
                <tr className="h-12">
                  <td colSpan={6} className="px-4 text-sm text-fg-muted">
                    Loading…
                  </td>
                </tr>
              ) : (
                rows.map((item) => {
                  const isError = item.tone === "danger";
                  const isWarn = item.tone === "warn";
                  const formattedTs = formatLogTimestamp(item.timestamp);

                  return (
                    <tr
                      key={`${item.kind}:${item.id}`}
                      data-testid="activity-row"
                      data-kind={item.kind}
                      data-area={item.area}
                      onClick={() => openItem(item)}
                      className={cn(
                        "group h-[37px] cursor-pointer transition-colors",
                        isError
                          ? "bg-danger/[0.055] hover:bg-danger/[0.095]"
                          : isWarn
                            ? "bg-warning/[0.045] hover:bg-warning/[0.085]"
                            : "hover:bg-surface-2/45",
                      )}
                    >
                      <td
                        title={item.timestamp}
                        className={cn(
                          "relative truncate whitespace-nowrap px-3.5 pl-4 text-[13px] tabular-nums text-fg-muted",
                          isError && "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-danger",
                          isWarn && "before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-warning",
                        )}
                      >
                        {formattedTs}
                      </td>
                      <td className="truncate whitespace-nowrap px-3.5 text-fg-muted" title={item.areaLabel}>
                        {item.areaLabel}
                      </td>
                      <td className="truncate whitespace-nowrap px-3.5 font-medium text-fg" title={item.title}>
                        {item.title}
                      </td>
                      <td className="truncate whitespace-nowrap px-3.5 text-fg-muted" title={item.subtitle ?? undefined}>
                        {item.subtitle ?? "—"}
                      </td>
                      <td className="truncate whitespace-nowrap px-3.5 text-fg-muted" title={item.actor}>
                        {item.actor}
                      </td>
                      <td className="whitespace-nowrap pr-3 text-right text-sm text-fg-muted/60 group-hover:text-fg">
                        {item.href ? "→" : "›"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          {!loading && nextCursor && (
            <div className="flex justify-center border-t border-border/40 p-2.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                data-testid="activity-load-more"
              >
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Slide-over Event Details Drawer */}
      {selectedEvent && (
        <SidePanel
          title={selectedEvent.title}
          subtitle={`${selectedEvent.areaLabel} · ${formatLogTimestamp(selectedEvent.timestamp)}`}
          onClose={() => setSelectedEvent(null)}
          testId="activity-event-panel"
        >
          <PanelSection title="Summary">
            <div className="divide-y divide-border/40 rounded-lg border border-border/60 bg-bg/40 text-sm">
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <span className="text-fg-muted">Status</span>
                <BarStatus tone={selectedEvent.tone}>{selectedEvent.statusLabel}</BarStatus>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <span className="text-fg-muted">Timestamp</span>
                <span className="tabular-nums text-fg">{formatLogTimestamp(selectedEvent.timestamp)}</span>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <span className="text-fg-muted">Area</span>
                <span className="text-fg">{selectedEvent.areaLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <span className="text-fg-muted">Actor</span>
                <span className="text-fg">{selectedEvent.actor}</span>
              </div>
            </div>
          </PanelSection>

          {selectedEvent.details.length > 0 && (
            <PanelSection title="Attributes">
              <div className="divide-y divide-border/40 rounded-lg border border-border/60 bg-bg/40 text-sm">
                {selectedEvent.details.map((f) => (
                  <div key={`${f.label}:${f.value}`} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="shrink-0 text-fg-muted">{f.label}</span>
                    <span className="break-all text-right tabular-nums text-fg">{f.value}</span>
                  </div>
                ))}
              </div>
            </PanelSection>
          )}

          {selectedEvent.note && (
            <PanelSection title="Context">
              <p className="rounded-lg border border-border/60 bg-surface-2/50 px-3.5 py-3 text-sm leading-relaxed text-fg-muted">
                {selectedEvent.note}
              </p>
            </PanelSection>
          )}

          <div className="flex items-center justify-between border-t border-border/50 pt-4">
            {selectedEvent.contextLink ? (
              <Link
                href={selectedEvent.contextLink.href}
                className="text-sm font-medium text-primary hover:underline"
              >
                {selectedEvent.contextLink.label}
              </Link>
            ) : (
              <span />
            )}
            <Button variant="secondary" size="sm" onClick={() => setSelectedEvent(null)}>
              Close
            </Button>
          </div>
        </SidePanel>
      )}
    </div>
  );
}
