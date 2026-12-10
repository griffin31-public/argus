"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, EmptyState, Input, LinkButton, Select } from "@/components/ui/primitives";
import { BarStatus, OUTCOME_BAR, WorkItemKindBar, type BarTone } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { IconSearch } from "@/components/icons";
import { useToast } from "@/components/ui/toast";
import { ALL, jobLifecycle, lastOutcome, type JobLifecycle, type LastOutcome } from "@/lib/job-filter";
import { countByKind, filterWorkItems, type WorkItem } from "@/lib/work-items";
import { cn } from "@/lib/utils";
import { TabBar } from "@/components/ui/tabs";

type KindTab = "all" | "report" | "automation";

/** "Last run" filter: the outcomes grouped the way people ask about them. */
const LAST_RUN_FILTERS: Array<{ id: string; label: string; outcomes: LastOutcome[] }> = [
  { id: ALL, label: "Any", outcomes: [] },
  { id: "failed", label: "Failed", outcomes: ["failed", "halted", "interrupted"] },
  { id: "attention", label: "Needs a look", outcomes: ["warning", "drift"] },
  { id: "fine", label: "Fine", outcomes: ["success", "suppressed"] },
  { id: "never", label: "Never ran", outcomes: ["never"] },
];

const LIFECYCLE: Record<JobLifecycle, { tone: BarTone; label: string }> = {
  active: { tone: "ok", label: "Active" },
  paused: { tone: "muted", label: "Paused" },
  snoozed: { tone: "warn", label: "Snoozed" },
};

const TH = "h-10 px-3 text-left text-xs font-medium text-fg-muted first:pl-4 last:pr-4";
const TD = "px-3 py-2.5 first:pl-4 last:pr-4";

export function JobsClient({ jobs }: { jobs: WorkItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [tab, setTab] = useState<KindTab>("all");
  const [query, setQuery] = useState("");
  const [lifecycle, setLifecycle] = useState<string>(ALL);
  const [lastRun, setLastRun] = useState<string>(ALL);
  const [activeTags, setActiveTags] = useState<Set<string>>(new Set());
  const [runningId, setRunningId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const counts = useMemo(() => countByKind(jobs), [jobs]);
  const allTags = useMemo(() => {
    const t = new Set<string>();
    for (const j of jobs) for (const tag of j.tags) t.add(tag);
    return [...t].sort();
  }, [jobs]);

  const filtered = useMemo(() => {
    const outcomes = LAST_RUN_FILTERS.find((f) => f.id === lastRun)?.outcomes ?? [];
    return filterWorkItems(
      jobs,
      { query, status: ALL, lifecycle, kind: tab === "all" ? ALL : tab, reportType: ALL, tags: [...activeTags] },
      new Date(now),
    ).filter((j) => outcomes.length === 0 || outcomes.includes(lastOutcome(j)));
  }, [jobs, query, tab, lifecycle, lastRun, activeTags, now]);

  const anyFilter = tab !== "all" || query !== "" || lifecycle !== ALL || lastRun !== ALL || activeTags.size > 0;

  function clearFilters() {
    setTab("all");
    setQuery("");
    setLifecycle(ALL);
    setLastRun(ALL);
    setActiveTags(new Set());
  }

  function toggleTag(tag: string) {
    setActiveTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }

  async function runNow(item: WorkItem) {
    setRunningId(item.id);
    try {
      const res =
        item.kind === "report"
          ? await fetch(`/api/jobs/${encodeURIComponent(item.id)}/run`, { method: "POST" })
          : await fetch(`/api/automations/${encodeURIComponent(item.id)}/run`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ mode: item.mode ?? "audit" }),
            });
      const body = await res.json();
      if (!body.success) toast.push(body.error?.message ?? "Run failed to start", "danger");
      else toast.push("Run finished", "success");
      router.refresh();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setRunningId(null);
    }
  }

  const tabs: Array<{ id: KindTab; label: string; count: number }> = [
    { id: "all", label: "All", count: jobs.length },
    { id: "report", label: "Reports", count: counts.report },
    { id: "automation", label: "Automations", count: counts.automation },
  ];

  return (
    <div className="space-y-5" data-testid="jobs-page">
      {/* DESIGN.md: tabs only switch what a list shows. */}
      <TabBar tabs={tabs} value={tab} onChange={setTab} label="Job types" testIdPrefix="jobs-tab" />

      <section className="rounded-lg border border-border-subtle bg-surface shadow-sm">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3.5">
          <label className="relative flex w-72 max-w-full items-center">
            <IconSearch className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-muted" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search jobs…"
              aria-label="Search jobs"
              data-testid="job-search"
              className="pl-8"
            />
          </label>
          <Select value={lifecycle} onChange={(e) => setLifecycle(e.target.value)} aria-label="Status" data-testid="job-status-filter" className="w-auto">
            <option value={ALL}>Status: Any</option>
            <option value="active">Status: Active</option>
            <option value="paused">Status: Paused</option>
            <option value="snoozed">Status: Snoozed</option>
          </Select>
          <Select value={lastRun} onChange={(e) => setLastRun(e.target.value)} aria-label="Last run" data-testid="job-last-run-filter" className="w-auto">
            {LAST_RUN_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                Last run: {f.label}
              </option>
            ))}
          </Select>
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="tag-filter">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={activeTags.has(tag)}
                  onClick={() => toggleTag(tag)}
                  data-testid={`tag-${tag}`}
                  className={cn(
                    "h-7 rounded-md border px-2 text-xs transition-colors",
                    activeTags.has(tag) ? "border-primary/35 bg-primary/14 text-primary-press" : "border-border text-fg-muted hover:text-fg",
                  )}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
          <span className="ml-auto font-mono text-xs text-fg-muted" data-testid="job-count">
            {filtered.length} {filtered.length === 1 ? "job" : "jobs"}
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="border-t border-border-subtle p-4">
            <EmptyState
              title={anyFilter ? "Nothing matches these filters" : "No jobs yet"}
              hint={anyFilter ? "Try clearing the search or the filters." : "Add a report or an automation from the Catalog."}
              action={
                anyFilter ? (
                  <Button variant="outline" size="sm" data-testid="clear-filters" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : (
                  <LinkButton href="/catalog" variant="solid" size="sm">
                    Browse catalog
                  </LinkButton>
                )
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="data-table">
              <thead className="border-y border-border-subtle">
                <tr>
                  <th className={TH}>Name</th>
                  <th className={TH}>Kind</th>
                  <th className={TH}>Schedule</th>
                  <th className={TH}>Last run</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filtered.map((item) => {
                  const life = LIFECYCLE[jobLifecycle(item, new Date(now))];
                  const outcome = lastOutcome(item);
                  const ob = OUTCOME_BAR[outcome];
                  const templateLabel = item.typeLabel ?? item.reportType;
                  const subParts = [
                    templateLabel !== item.name ? templateLabel : null,
                    item.groupsLabel ? `emails ${item.groupsLabel}` : null,
                    ...item.tags.map((t) => `#${t}`),
                  ].filter(Boolean);

                  return (
                    <tr
                      key={`${item.kind}:${item.id}`}
                      data-testid="data-row"
                      onClick={() => router.push(item.manageHref, { scroll: false })}
                      className="group cursor-pointer transition-colors hover:bg-bg-subtle/70"
                    >
                      <td className={TD}>
                        <div className="text-fg">{item.name}</div>
                        {subParts.length > 0 && <div className="text-xs text-fg-muted">{subParts.join(" · ")}</div>}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <WorkItemKindBar item={item} />
                      </td>
                      <td className={`${TD} text-fg-2`}>
                        {item.scheduleSummary}
                        {life.label === "Active" && item.nextRunAt && (
                          <div className="font-mono text-xs text-fg-muted">
                            next <RelativeTime iso={item.nextRunAt} />
                          </div>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`} onClick={item.lastRunHref ? (e) => e.stopPropagation() : undefined}>
                        {outcome === "never" || !item.lastRun ? (
                          <span className="text-fg-muted">Never</span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            {item.lastRunHref ? (
                              <Link href={item.lastRunHref} data-testid="last-run-link" className="hover:underline">
                                <BarStatus tone={ob.tone}>{ob.label}</BarStatus>
                              </Link>
                            ) : (
                              <BarStatus tone={ob.tone}>{ob.label}</BarStatus>
                            )}
                            <RelativeTime iso={item.lastRun.startedAt} className="font-mono text-xs text-fg-muted" />
                          </span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <BarStatus
                          tone={life.tone}
                          testId="job-lifecycle"
                          title={life.label === "Snoozed" && item.snoozedUntil ? `Snoozed until ${new Date(item.snoozedUntil).toLocaleString()}` : undefined}
                        >
                          {life.label}
                        </BarStatus>
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right`} onClick={(e) => e.stopPropagation()}>
                        {/* Row actions stay quiet until the row is hovered or focused. */}
                        <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                          <Button variant="link" size="sm" disabled={runningId !== null} onClick={() => void runNow(item)}>
                            {runningId === item.id ? "Running…" : "Run"}
                          </Button>
                          {item.lastRunHref && (
                            <LinkButton href={item.lastRunHref} variant="link" size="sm">
                              Logs
                            </LinkButton>
                          )}
                          <LinkButton href={item.manageHref} scroll={false} variant="link" size="sm">
                            Edit
                          </LinkButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
