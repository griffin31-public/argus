"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarStatus, OUTCOME_BAR, WorkItemKindBar } from "@/components/ui/bar-status";
import { AllClear } from "@/components/ui/all-clear";
import { Badge } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { lastOutcome } from "@/lib/job-filter";
import type { WorkItem } from "@/lib/work-items";
import type { HumanDriftItem } from "@/lib/drift-human";
import type { DriftPackView } from "@/services/drift/overview";

const TH = "h-10 px-3 text-left text-xs font-medium text-fg-muted first:pl-5 last:pr-5";
const TD = "px-3 py-2.5 first:pl-5 last:pr-5";
const ROW = "cursor-pointer transition-colors hover:bg-bg-subtle/70";

/**
 * A dashboard card: title (and an optional count) on the left, one quiet link on the
 * right, then a full-width table or chart. Tables run edge to edge inside the card.
 */
export function DashboardCard({
  title,
  count,
  link,
  actions,
  testId,
  flush = false,
  children,
}: {
  title: string;
  count?: number;
  link?: { href: string; label: string; testId?: string };
  /** Controls on the right of the title (e.g. the trend's dropdowns). */
  actions?: React.ReactNode;
  testId?: string;
  /** Edge-to-edge content (tables): no side padding, a little bottom padding. */
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className={
        flush
          ? "flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface pb-2 pt-5 shadow-sm"
          : "flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface p-5 shadow-sm"
      }
    >
      <div className={flush ? "flex flex-wrap items-center justify-between gap-3 px-5" : "flex flex-wrap items-center justify-between gap-3"}>
        <div className="flex items-center gap-2.5">
          <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2>
          {count !== undefined && (
            <Badge className="font-mono" data-testid={testId ? `${testId}-count` : undefined}>
              {count}
            </Badge>
          )}
        </div>
        {actions}
        {link && (
          <Link
            href={link.href}
            data-testid={link.testId}
            className="rounded-md px-2 py-1 text-sm font-medium text-primary-press transition-colors hover:bg-primary/8"
          >
            {link.label}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

export function NeedsALook({
  items,
  activeJobs,
  drifts = [],
  unmonitored = [],
  driftActive = false,
}: {
  items: WorkItem[];
  activeJobs: number;
  drifts?: HumanDriftItem[];
  /** Drift packs that are on but that Microsoft doesn't monitor. */
  unmonitored?: DriftPackView[];
  driftActive?: boolean;
}) {
  const router = useRouter();
  const totalAttention = items.length + drifts.length + unmonitored.length;

  if (totalAttention === 0) {
    const baseDetail = `${activeJobs} active ${activeJobs === 1 ? "job" : "jobs"} with no failures or drift`;
    const detail = driftActive ? `${baseDetail} · security settings unchanged` : baseDetail;
    return (
      <section data-testid="needs-a-look" className="space-y-2">
        <h2 className="sr-only">Needs a look</h2>
        <AllClear
          detail={detail}
          action={
            <div className="flex flex-wrap items-center justify-center gap-4">
              <Link href="/activity?area=runs" className="text-sm font-medium text-primary-press hover:underline">
                See recent runs
              </Link>
              {driftActive && (
                <Link href="/drift" className="text-sm font-medium text-primary-press hover:underline">
                  Review security drift
                </Link>
              )}
            </div>
          }
        />
      </section>
    );
  }

  const link = drifts.length > 0 && items.length === 0
    ? { href: "/drift", label: "Open Drift" }
    : unmonitored.length > 0 && items.length === 0
      ? { href: "/jobs?tab=drift", label: "Open Jobs" }
      : { href: "/activity", label: "Open Activity" };

  return (
    <DashboardCard title="Needs a look" count={totalAttention} link={link} testId="needs-a-look" flush>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border-subtle">
            <tr>
              <th className={TH}>{drifts.length > 0 && items.length === 0 ? "Setting" : "Job"}</th>
              <th className={TH}>Kind</th>
              <th className={TH}>What happened</th>
              <th className={`${TH} text-right`}>When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {unmonitored.map((p) => (
              <tr
                key={`pack:${p.id}`}
                data-testid="attention-unmonitored-row"
                onClick={() => router.push("/jobs?tab=drift", { scroll: false })}
                className={ROW}
              >
                <td className={TD}>
                  <div className="text-fg">{p.name}</div>
                </td>
                <td className={`${TD} whitespace-nowrap text-fg-2`}>Security drift · {p.workloadLabel}</td>
                <td className={`${TD} whitespace-nowrap`}>
                  <BarStatus tone="danger">Not monitored</BarStatus>
                </td>
                <td className={`${TD} whitespace-nowrap text-right font-mono text-[13px] text-fg-muted`}>
                  {p.lastError?.at ? <RelativeTime iso={p.lastError.at} /> : "—"}
                </td>
              </tr>
            ))}
            {drifts.map((d) => (
              <tr
                key={`drift:${d.id}`}
                data-testid="attention-drift-row"
                onClick={() => router.push(`/drift?item=${encodeURIComponent(d.id)}`, { scroll: false })}
                className={ROW}
              >
                <td className={TD}>
                  <div className="text-fg">{d.headline}</div>
                  <div className="text-xs text-fg-muted">{d.actor}</div>
                </td>
                <td className={`${TD} whitespace-nowrap text-fg-2`}>
                  Security drift · {d.area}
                </td>
                <td className={`${TD} whitespace-nowrap`}>
                  <BarStatus tone={d.barTone}>{d.urgencyLabel}</BarStatus>
                </td>
                <td className={`${TD} whitespace-nowrap text-right font-mono text-[13px] text-fg-muted`}>
                  <RelativeTime iso={d.lastSeenAt} />
                </td>
              </tr>
            ))}
            {items.map((item) => {
              const ob = OUTCOME_BAR[lastOutcome(item)];
              const template = item.typeLabel ?? item.reportType;
              return (
                <tr
                  key={`${item.kind}:${item.id}`}
                  data-testid="attention-row"
                  onClick={() => router.push(item.manageHref, { scroll: false })}
                  className={ROW}
                >
                  <td className={TD}>
                    <div className="text-fg">{item.name}</div>
                    {template !== item.name && <div className="text-xs text-fg-muted">{template}</div>}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <WorkItemKindBar item={item} />
                  </td>
                  <td className={`${TD} whitespace-nowrap`} onClick={item.lastRunHref ? (e) => e.stopPropagation() : undefined}>
                    {item.lastRunHref ? (
                      <Link href={item.lastRunHref} className="hover:underline" title="Open the run">
                        <BarStatus tone={ob.tone}>{ob.label}</BarStatus>
                      </Link>
                    ) : (
                      <BarStatus tone={ob.tone}>{ob.label}</BarStatus>
                    )}
                  </td>
                  <td className={`${TD} whitespace-nowrap text-right font-mono text-[13px] text-fg-muted`}>
                    {item.lastRun ? <RelativeTime iso={item.lastRun.startedAt} /> : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DashboardCard>
  );
}

export function ComingUp({ items }: { items: WorkItem[] }) {
  const router = useRouter();
  if (items.length === 0) return null;

  return (
    <DashboardCard title="Coming up next" link={{ href: "/jobs", label: "All jobs" }} testId="coming-up" flush>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border-subtle">
            <tr>
              <th className={TH}>Job</th>
              <th className={TH}>Kind</th>
              <th className={TH}>Schedule</th>
              <th className={`${TH} text-right`}>Next run</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {items.map((i) => (
              <tr key={`${i.kind}:${i.id}`} data-testid="coming-up-row" onClick={() => router.push(i.manageHref, { scroll: false })} className={ROW}>
                <td className={`${TD} text-fg`}>{i.name}</td>
                <td className={`${TD} whitespace-nowrap`}>
                  <WorkItemKindBar item={i} />
                </td>
                <td className={`${TD} text-fg-2`}>{i.scheduleSummary}</td>
                <td className={`${TD} whitespace-nowrap text-right font-mono text-[13px] text-fg-2`}>
                  <RelativeTime iso={i.nextRunAt} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DashboardCard>
  );
}
