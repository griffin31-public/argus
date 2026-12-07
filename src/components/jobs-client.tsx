"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, EmptyState, Input, LinkButton } from "@/components/ui/primitives";
import { BarStatus, OUTCOME_BAR, WorkItemKindBar } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { useToast } from "@/components/ui/toast";
import { ALL, jobLifecycle, lastOutcome } from "@/lib/job-filter";
import { countByKind, filterWorkItems, type WorkItem } from "@/lib/work-items";
import { cn } from "@/lib/utils";

type KindTab = "all" | "report" | "automation";

export function JobsClient({ jobs }: { jobs: WorkItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [tab, setTab] = useState<KindTab>("all");
  const [query, setQuery] = useState("");
  const [activeTags, setActiveTags] = useState<Set<string>>(new Set());
  const [runningId, setRunningId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const counts = useMemo(() => countByKind(jobs), [jobs]);
  const allTags = useMemo(() => {
    const t = new Set<string>();
    for (const j of jobs) for (const tag of j.tags) t.add(tag);
    return [...t].sort();
  }, [jobs]);

  const filtered = useMemo(
    () =>
      filterWorkItems(
        jobs,
        {
          query,
          status: ALL,
          kind: tab === "all" ? ALL : tab,
          reportType: ALL,
          tags: [...activeTags],
        },
        new Date(now),
      ),
    [jobs, query, tab, activeTags, now],
  );

  const anyFilter = tab !== "all" || query !== "" || activeTags.size > 0;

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
      <p className="text-sm text-fg-muted">
        Every report and automation set up for this tenant. Click a row to change it, or click its last run to read the output.
      </p>

      {/* List tabs + search (DESIGN.md: tabs allowed only for switching what a list shows) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60">
          <div role="tablist" aria-label="Job types" className="flex gap-5">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`jobs-tab-${t.id}`}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "-mb-px border-b-2 px-0.5 py-2.5 text-sm font-medium transition-colors",
                    active ? "border-primary text-fg" : "border-transparent text-fg-muted hover:text-fg",
                  )}
                >
                  {t.label} <span className="ml-1 text-xs tabular-nums text-fg-muted">{t.count}</span>
                </button>
              );
            })}
          </div>
          <div className="pb-2">
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search jobs…"
              data-testid="job-search"
              className="h-8.5 w-60"
            />
          </div>
        </div>

        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="tag-filter">
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                data-testid={`tag-${tag}`}
                className={cn(
                  "rounded-md border px-2 py-0.5 text-xs font-medium transition-colors",
                  activeTags.has(tag) ? "border-primary bg-primary/10 text-primary" : "border-border text-fg-muted hover:text-fg",
                )}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title={anyFilter ? "Nothing matches these filters" : "No jobs yet"}
          hint={anyFilter ? "Try clearing the search or switching tabs." : "Add a report or an automation from the Catalog."}
          action={
            anyFilter ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="clear-filters"
                onClick={() => {
                  setTab("all");
                  setQuery("");
                  setActiveTags(new Set());
                }}
              >
                Clear filters
              </Button>
            ) : (
              <LinkButton href="/catalog" variant="primary" size="sm">
                Browse catalog
              </LinkButton>
            )
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border/60 bg-surface">
          <table className="w-full text-sm" data-testid="data-table">
            <thead className="border-b border-border/60 bg-surface-2/30 text-left text-xs text-fg-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Kind</th>
                <th className="px-4 py-2.5 font-medium">Schedule</th>
                <th className="px-4 py-2.5 font-medium">Last run</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filtered.map((item) => {
                const lifecycle = jobLifecycle(item, new Date(now));
                const outcome = lastOutcome(item);
                const ob = OUTCOME_BAR[outcome];
                const templateLabel = item.typeLabel ?? item.reportType;
                const subParts = [
                  templateLabel !== item.name ? templateLabel : null,
                  item.groupsLabel ? `→ ${item.groupsLabel}` : null,
                  ...item.tags.map((t) => `#${t}`),
                ].filter(Boolean);

                return (
                  <tr
                    key={`${item.kind}:${item.id}`}
                    data-testid="data-row"
                    onClick={() => router.push(item.manageHref, { scroll: false })}
                    className="group cursor-pointer transition-colors hover:bg-surface-2/40"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-fg">{item.name}</div>
                      {subParts.length > 0 && <div className="mt-0.5 text-xs text-fg-muted">{subParts.join(" · ")}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <WorkItemKindBar item={item} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {lifecycle === "paused" ? (
                        <BarStatus tone="muted">Paused</BarStatus>
                      ) : lifecycle === "snoozed" ? (
                        <BarStatus tone="warn" title={item.snoozedUntil ? `Snoozed until ${new Date(item.snoozedUntil).toLocaleString()}` : undefined}>
                          Snoozed
                        </BarStatus>
                      ) : (
                        <span>
                          <span className="text-fg">{item.scheduleSummary}</span>
                          {item.nextRunAt && (
                            <span className="text-fg-muted">
                              {" · "}
                              <RelativeTime iso={item.nextRunAt} />
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3" onClick={item.lastRunHref ? (e) => e.stopPropagation() : undefined}>
                      {outcome === "never" || !item.lastRun ? (
                        <span className="text-fg-muted/70">Never</span>
                      ) : item.lastRunHref ? (
                        <Link href={item.lastRunHref} data-testid="last-run-link" className="inline-flex items-center gap-1.5 hover:underline">
                          <BarStatus tone={ob.tone}>
                            {ob.label} · <RelativeTime iso={item.lastRun.startedAt} className="text-fg-muted" />
                          </BarStatus>
                        </Link>
                      ) : (
                        <BarStatus tone={ob.tone}>
                          {ob.label} · <RelativeTime iso={item.lastRun.startedAt} className="text-fg-muted" />
                        </BarStatus>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={runningId !== null}
                          onClick={() => void runNow(item)}
                        >
                          {runningId === item.id ? "Running…" : "Run"}
                        </Button>
                        {item.lastRunHref && (
                          <LinkButton href={item.lastRunHref} variant="ghost" size="sm">
                            Logs
                          </LinkButton>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
