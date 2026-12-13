/**
 * Dashboard data: KPI trends from report metric snapshots, and what runs next.
 * Server-only; reads data Argus already stores.
 */
import { executionsDao } from "@/db/dao/executions";
import { getReport } from "@/services/reports/registry";
import type { ReportKpi } from "@/services/reports/types";
import type { WorkItem } from "@/lib/work-items";

const DAY_MS = 86_400_000;
export const TREND_DAYS = 90;

export interface KpiTrend extends ReportKpi {
  reportType: string;
  jobId: string;
  jobName: string;
  /** The latest run of that job. */
  href: string;
  /** Oldest first. */
  points: Array<{ at: string; value: number }>;
}

/** One trend per report type that declares a `kpi`, taken from its most recently run job. */
export function kpiTrends(items: WorkItem[], now = new Date()): KpiTrend[] {
  const since = new Date(now.getTime() - TREND_DAYS * DAY_MS).toISOString();
  const byType = new Map<string, WorkItem>();
  for (const item of items) {
    if (item.kind !== "report" || !item.lastRun) continue;
    const prev = byType.get(item.reportType);
    if (!prev || (prev.lastRun && prev.lastRun.startedAt < item.lastRun.startedAt)) byType.set(item.reportType, item);
  }
  const out: KpiTrend[] = [];
  for (const [type, item] of byType) {
    const kpi = getReport(type)?.kpi;
    if (!kpi) continue;
    const points = executionsDao
      .metricHistory(item.id, since)
      .flatMap((r) => (r.metricsSnapshot && kpi.metric in r.metricsSnapshot ? [{ at: r.startedAt, value: r.metricsSnapshot[kpi.metric] }] : []));
    if (points.length) out.push({ ...kpi, reportType: type, jobId: item.id, jobName: item.name, href: item.lastRunHref ?? item.manageHref, points });
  }
  return out;
}

import { lastOutcome, type LastOutcome } from "@/lib/job-filter";

/** Active items with a next scheduled run, soonest first. Pure. */
export function comingUp(items: WorkItem[], limit = 6): WorkItem[] {
  return items
    .filter((i) => i.status === "active" && i.nextRunAt)
    .sort((a, b) => (a.nextRunAt! < b.nextRunAt! ? -1 : 1))
    .slice(0, limit);
}

const ATTENTION_RANK: Partial<Record<LastOutcome, number>> = {
  failed: 3,
  halted: 3,
  interrupted: 2,
  drift: 1,
  warning: 1,
};

/** Enabled items whose latest run failed, halted, drifted or warned — worst first. Pure. */
export function needsAttention(items: WorkItem[]): WorkItem[] {
  return items
    .filter((i) => i.status === "active" && ATTENTION_RANK[lastOutcome(i)] !== undefined)
    .sort((a, b) => {
      const ra = ATTENTION_RANK[lastOutcome(a)] ?? 0;
      const rb = ATTENTION_RANK[lastOutcome(b)] ?? 0;
      if (ra !== rb) return rb - ra;
      return (b.lastRun?.startedAt ?? "").localeCompare(a.lastRun?.startedAt ?? "");
    });
}
