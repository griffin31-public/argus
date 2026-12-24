"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, EmptyState, Input, LinkButton, Select } from "@/components/ui/primitives";
import { BarStatus, OUTCOME_BAR, WorkItemKindBar, type BarTone } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { IconSearch } from "@/components/icons";
import { useToast } from "@/components/ui/toast";
import { DriftMonitorDrawer } from "@/components/drift/drift-monitor-drawer";
import { ACTIVE_SNAPSHOT_STATUSES, toJobsDriftState, type JobsDriftState } from "@/lib/drift-human";
import { ALL, jobLifecycle, lastOutcome, type JobLifecycle, type LastOutcome } from "@/lib/job-filter";
import { countByKind, filterWorkItems, type WorkItem } from "@/lib/work-items";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { TabBar } from "@/components/ui/tabs";
import { ROW_ACTIONS, TD, TH } from "@/components/ui/table";
import { ShowMoreFooter, useShowMore } from "@/components/ui/show-more";
import type { DriftOverview, DriftPackView } from "@/services/drift/overview";

type KindTab = "all" | "report" | "automation" | "drift";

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


export function JobsClient({
  jobs,
  drift = null,
  initialTab = "all",
}: {
  jobs: WorkItem[];
  drift?: JobsDriftState | null;
  initialTab?: KindTab;
}) {
  const router = useRouter();
  const toast = useToast();
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";
  const [tab, setTab] = useState<KindTab>(initialTab);
  const [query, setQuery] = useState("");
  const [lifecycle, setLifecycle] = useState<string>(ALL);
  const [lastRun, setLastRun] = useState<string>(ALL);
  const [activeTags, setActiveTags] = useState<Set<string>>(new Set());
  const [runningId, setRunningId] = useState<string | null>(null);
  const [driftState, setDriftState] = useState<JobsDriftState | null>(drift);
  const [selectedDriftId, setSelectedDriftId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const reloadDrift = useCallback(async () => {
    try {
      const res = await fetch("/api/drift");
      const body = await res.json();
      if (body?.success) setDriftState(toJobsDriftState(body.data as DriftOverview));
    } catch {
      // keep existing state
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/drift")
      .then((r) => r.json())
      .then((body) => {
        if (active && body?.success) setDriftState(toJobsDriftState(body.data as DriftOverview));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const counts = useMemo(() => countByKind(jobs), [jobs]);
  const allTags = useMemo(() => {
    const t = new Set<string>();
    for (const j of jobs) for (const tag of j.tags) t.add(tag);
    return [...t].sort();
  }, [jobs]);

  const filtered = useMemo(() => {
    if (tab === "drift") return [];
    const outcomes = LAST_RUN_FILTERS.find((f) => f.id === lastRun)?.outcomes ?? [];
    return filterWorkItems(
      jobs,
      { query, status: ALL, lifecycle, kind: tab === "all" ? ALL : tab, reportType: ALL, tags: [...activeTags] },
      new Date(now),
    ).filter((j) => outcomes.length === 0 || outcomes.includes(lastOutcome(j)));
  }, [jobs, query, tab, lifecycle, lastRun, activeTags, now]);

  const filteredDrift = useMemo<DriftPackView[]>(() => {
    const packs = driftState?.packs ?? [];
    if (tab !== "all" && tab !== "drift") return [];
    if (activeTags.size > 0) return [];
    const q = query.trim().toLowerCase();
    return packs.filter((p) => {
      if (q && ![p.name, p.description, p.workloadLabel, "drift", p.id].join(" ").toLowerCase().includes(q)) {
        return false;
      }
      if (lifecycle === "active" && !p.enabled) return false;
      if (lifecycle === "paused" && p.enabled) return false;
      if (lifecycle === "snoozed") return false;

      const learning = Boolean(p.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(p.snapshot.status));
      const failed = !learning && Boolean(p.lastError || p.snapshot?.status === "failed");
      const openCount = driftState?.openCountByPack[p.id] ?? 0;
      if (lastRun === "failed" && !failed) return false;
      if (lastRun === "attention" && openCount === 0) return false;
      if (lastRun === "fine" && (failed || openCount > 0 || !driftState?.lastCheckedAt || !p.baseline)) return false;
      if (lastRun === "never" && (failed || openCount > 0 || Boolean(driftState?.lastCheckedAt))) return false;
      return true;
    });
  }, [driftState, tab, query, lifecycle, lastRun, activeTags]);

  // Jobs first, then drift monitors, shown a page at a time (a tenant can have thousands of jobs).
  const listed = useMemo(
    () => [
      ...filtered.map((item) => ({ kind: "job" as const, item })),
      ...filteredDrift.map((pack) => ({ kind: "drift" as const, pack })),
    ],
    [filtered, filteredDrift],
  );
  const page = useShowMore(listed, [tab, query, lifecycle, lastRun, [...activeTags].join(",")].join("|"));
  const visibleJobs = page.visible.flatMap((r) => (r.kind === "job" ? [r.item] : []));
  const visibleDrift = page.visible.flatMap((r) => (r.kind === "drift" ? [r.pack] : []));
  const totalVisible = filtered.length + filteredDrift.length;
  const hasSubFilter = query !== "" || lifecycle !== ALL || lastRun !== ALL || activeTags.size > 0;
  const anyFilter = hasSubFilter || (tab !== "all" && !(tab === "drift" && (driftState?.packs.length ?? 0) === 0));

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

  async function checkDriftNow(pack: DriftPackView) {
    setRunningId(`drift:${pack.id}`);
    try {
      const res = await fetch("/api/drift/check", { method: "POST" });
      const body = await res.json();
      if (!body.success) toast.push(body.error?.message ?? "Drift check failed", "danger");
      else toast.push("Drift check finished", "success");
      await reloadDrift();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setRunningId(null);
    }
  }

  const driftPacksCount = driftState?.packs.length ?? 0;
  const tabs: Array<{ id: KindTab; label: string; count: number }> = [
    { id: "all", label: "All", count: jobs.length + driftPacksCount },
    { id: "report", label: "Reports", count: counts.report },
    { id: "automation", label: "Automations", count: counts.automation },
    ...(driftPacksCount > 0 || tab === "drift"
      ? [{ id: "drift" as KindTab, label: "Drift", count: driftPacksCount }]
      : []),
  ];
  const selectedDrift = selectedDriftId ? driftState?.packs.find((p) => p.id === selectedDriftId) ?? null : null;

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
            {totalVisible} {totalVisible === 1 ? "job" : "jobs"}
          </span>
        </div>

        {totalVisible === 0 ? (
          <div className="border-t border-border-subtle p-4">
            <EmptyState
              title={
                anyFilter
                  ? "Nothing matches these filters"
                  : tab === "drift"
                    ? "No drift monitors turned on yet"
                    : "No jobs yet"
              }
              hint={
                anyFilter
                  ? "Try clearing the search or the filters."
                  : tab === "drift"
                    ? "Turn on a security drift pack from the Catalog."
                    : "Add a report, automation, or drift pack from the Catalog."
              }
              action={
                anyFilter ? (
                  <Button variant="outline" size="sm" data-testid="clear-filters" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : (
                  <LinkButton href={tab === "drift" ? "/catalog?type=drift" : "/catalog"} variant="solid" size="sm">
                    {tab === "drift" ? "Browse drift packs in Catalog" : "Browse catalog"}
                  </LinkButton>
                )
              }
            />
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm" data-testid="data-table">
              <thead className="border-y border-border-subtle">
                <tr>
                  <th className={TH}>Name</th>
                  <th className={`${TH} max-sm:hidden`}>Kind</th>
                  <th className={TH}>Schedule</th>
                  <th className={`${TH} max-sm:hidden`}>Last run</th>
                  <th className={TH}>Status</th>
                  {/* On a phone the row opens its panel, which has the same actions. */}
                  <th className={`${TH} max-sm:hidden`}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {visibleJobs.map((item) => {
                  const life = LIFECYCLE[jobLifecycle(item, new Date(now))];
                  const outcome = lastOutcome(item);
                  const ob = OUTCOME_BAR[outcome];
                  const templateLabel = item.typeLabel ?? item.reportType;
                  const subParts = [
                    templateLabel !== item.name ? templateLabel : null,
                    item.alertsLabel ?? null,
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
                      <td className={`${TD} whitespace-nowrap max-sm:hidden`}>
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
                      <td className={`${TD} whitespace-nowrap max-sm:hidden`} onClick={item.lastRunHref ? (e) => e.stopPropagation() : undefined}>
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
                      <td className={`${TD} whitespace-nowrap text-right max-sm:hidden`} onClick={(e) => e.stopPropagation()}>
                        {/* Row actions stay quiet until the row is hovered or focused. */}
                        <div className={cn("flex items-center justify-end gap-0.5", ROW_ACTIONS)}>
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
                {visibleDrift.map((pack) => {
                  const openCount = driftState?.openCountByPack[pack.id] ?? 0;
                  const learning = Boolean(pack.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(pack.snapshot.status));
                  const failed = !learning && Boolean(pack.lastError || pack.snapshot?.status === "failed");
                  const statusTone: BarTone = learning
                    ? "info"
                    : (failed && !pack.baseline) || pack.missingMonitor
                      ? "danger"
                      : pack.enabled
                        ? "ok"
                        : "muted";
                  const statusLabel = learning
                    ? "Learning…"
                    : failed && !pack.baseline
                      ? "Needs setup"
                      : pack.missingMonitor
                        ? "Not monitored"
                        : pack.enabled
                        ? "Active"
                        : "Paused";
                  const scheduleLabel =
                    pack.workload === "entra" ? "Every 30m · 6h (Microsoft)" : "Every 6h (Microsoft)";

                  return (
                    <tr
                      key={`drift:${pack.id}`}
                      data-testid={`drift-job-row-${pack.id}`}
                      onClick={() => setSelectedDriftId(pack.id)}
                      className="group cursor-pointer transition-colors hover:bg-bg-subtle/70"
                    >
                      <td className={TD}>
                        <div className="text-fg">{pack.name}</div>
                        <div className="text-xs text-fg-muted">
                          {pack.workloadLabel} ·{" "}
                          {pack.baseline
                            ? `${pack.baseline.resourceCount} saved settings`
                            : learning
                              ? "Learning starting settings"
                              : failed && pack.lastError
                                ? pack.lastError.summary
                                : "Not baselined yet"}
                        </div>
                      </td>
                      <td className={`${TD} whitespace-nowrap max-sm:hidden`}>
                        <BarStatus tone="info">Drift</BarStatus>
                      </td>
                      <td className={`${TD} text-fg-2`}>
                        {scheduleLabel}
                        {pack.baseline && (
                          <div className="font-mono text-xs text-fg-muted">
                            saved <RelativeTime iso={pack.baseline.approvedAt} />
                          </div>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap max-sm:hidden`}>
                        {failed ? (
                          <span className="inline-flex items-center gap-2">
                            <BarStatus tone="danger">{pack.lastError?.badge ?? "Failed"}</BarStatus>
                            {pack.lastError?.at && (
                              <RelativeTime iso={pack.lastError.at} className="font-mono text-xs text-fg-muted" />
                            )}
                          </span>
                        ) : openCount > 0 ? (
                          <Link href="/drift" onClick={(e) => e.stopPropagation()} className="hover:underline">
                            <BarStatus tone="warn">
                              {openCount} {openCount === 1 ? "change" : "changes"}
                            </BarStatus>
                          </Link>
                        ) : pack.baseline && driftState?.lastCheckedAt ? (
                          <span className="inline-flex items-center gap-2">
                            <BarStatus tone="ok">All clear</BarStatus>
                            <RelativeTime iso={driftState.lastCheckedAt} className="font-mono text-xs text-fg-muted" />
                          </span>
                        ) : (
                          <span className="text-fg-muted">Never</span>
                        )}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <BarStatus tone={statusTone}>{statusLabel}</BarStatus>
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right max-sm:hidden`} onClick={(e) => e.stopPropagation()}>
                        <div className={cn("flex items-center justify-end gap-0.5", ROW_ACTIONS)}>
                          {isAdmin && pack.baseline && (
                            <Button
                              variant="link"
                              size="sm"
                              disabled={runningId !== null}
                              onClick={() => void checkDriftNow(pack)}
                            >
                              {runningId === `drift:${pack.id}` ? "Checking…" : "Check now"}
                            </Button>
                          )}
                          <Button variant="link" size="sm" onClick={() => setSelectedDriftId(pack.id)}>
                            Manage
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ShowMoreFooter shown={page.shown} total={page.total} onMore={page.more} testId="jobs-more" />
          </div>
        )}
      </section>

      {selectedDrift && (
        <DriftMonitorDrawer
          pack={selectedDrift}
          configured={driftState?.configured ?? false}
          isAdmin={isAdmin}
          openCount={driftState?.openCountByPack[selectedDrift.id] ?? 0}
          onClose={() => setSelectedDriftId(null)}
          onUpdated={reloadDrift}
        />
      )}
    </div>
  );
}
