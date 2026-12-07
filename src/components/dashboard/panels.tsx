"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarStatus, OUTCOME_BAR, WorkItemKindBar } from "@/components/ui/bar-status";
import { Button, LinkButton } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { lastOutcome } from "@/lib/job-filter";
import type { WorkItem } from "@/lib/work-items";

export function NeedsALook({ items, totalJobs, activeJobs }: { items: WorkItem[]; totalJobs: number; activeJobs: number }) {
  const router = useRouter();

  return (
    <section className="space-y-2" data-testid="needs-a-look">
      <div className="flex items-center justify-between">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-fg-muted">Needs a look</h2>
        {items.length > 0 && (
          <span className="text-xs text-fg-muted">
            {items.length} of {totalJobs} {totalJobs === 1 ? "job" : "jobs"}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-surface px-4 py-3"
          data-testid="all-clear"
        >
          <BarStatus tone="ok">
            <strong className="font-medium text-fg">All clear</strong>{" "}
            <span className="text-fg-muted">
              · {activeJobs} active {activeJobs === 1 ? "job" : "jobs"} with no failures or drift
            </span>
          </BarStatus>
          <LinkButton href="/activity" variant="ghost" size="sm">
            See recent runs →
          </LinkButton>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border/60 bg-surface">
          <table className="w-full text-sm">
            <thead className="border-b border-border/60 bg-surface-2/30 text-left text-xs text-fg-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Job</th>
                <th className="px-4 py-2.5 font-medium">Kind</th>
                <th className="px-4 py-2.5 font-medium">What happened</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {items.map((item) => {
                const outcome = lastOutcome(item);
                const ob = OUTCOME_BAR[outcome];
                const template = item.typeLabel ?? item.reportType;
                return (
                  <tr
                    key={`${item.kind}:${item.id}`}
                    data-testid="attention-row"
                    onClick={() => router.push(item.manageHref, { scroll: false })}
                    className="cursor-pointer transition-colors hover:bg-surface-2/40"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-fg">{item.name}</div>
                      {template !== item.name && <div className="mt-0.5 text-xs text-fg-muted">{template}</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <WorkItemKindBar item={item} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3" onClick={item.lastRunHref ? (e) => e.stopPropagation() : undefined}>
                      {item.lastRun && item.lastRunHref ? (
                        <Link href={item.lastRunHref} className="inline-flex items-center gap-1.5 hover:underline">
                          <BarStatus tone={ob.tone}>
                            {ob.label} · <RelativeTime iso={item.lastRun.startedAt} className="text-fg-muted" />
                          </BarStatus>
                        </Link>
                      ) : (
                        <BarStatus tone={ob.tone}>{ob.label}</BarStatus>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {item.lastRunHref && (
                          <LinkButton href={item.lastRunHref} variant="ghost" size="sm">
                            Open run
                          </LinkButton>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => router.push(item.manageHref, { scroll: false })}>
                          Edit
                        </Button>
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
  );
}

export function ComingUp({ items, totalJobs }: { items: WorkItem[]; totalJobs: number }) {
  const router = useRouter();
  if (items.length === 0) return null;

  return (
    <section className="space-y-2" data-testid="coming-up">
      <div className="flex items-center justify-between">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider text-fg-muted">Coming up next</h2>
        <Link href="/jobs" className="text-xs font-medium text-fg-muted hover:text-fg">
          All {totalJobs} {totalJobs === 1 ? "job" : "jobs"} →
        </Link>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border/60 bg-surface">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-border/40">
            {items.map((i) => (
              <tr
                key={`${i.kind}:${i.id}`}
                data-testid="coming-up-row"
                onClick={() => router.push(i.manageHref, { scroll: false })}
                className="cursor-pointer transition-colors hover:bg-surface-2/40"
              >
                <td className="w-32 whitespace-nowrap px-4 py-3 text-fg-muted">
                  <RelativeTime iso={i.nextRunAt} />
                </td>
                <td className="px-4 py-3 font-medium text-fg">{i.name}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <WorkItemKindBar item={i} />
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right text-fg-muted">{i.scheduleSummary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
