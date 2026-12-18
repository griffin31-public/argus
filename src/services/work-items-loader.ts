import { jobsDao } from "@/db/dao/jobs";
import { executionsDao } from "@/db/dao/executions";
import { automationPoliciesDao, automationRunsDao } from "@/db/dao/automations";
import { ALERT_KINDS, alertsDao } from "@/db/dao/alerts";
import type { Alert, AlertKind } from "@/db/schema";
import { settingsDao } from "@/db/dao/settings";
import { getReport } from "@/services/reports/registry";
import { getAutomation } from "@/services/automations/registry";
import { resolveCron } from "@/services/scheduler";
import { nextRuns, formatInZone } from "@/lib/cron";
import { describeSchedule } from "@/lib/schedule";
import { reportWorkItem, automationWorkItem, type WorkItem } from "@/lib/work-items";

type Job = ReturnType<typeof jobsDao.findAll>[number];
type Policy = ReturnType<typeof automationPoliciesDao.findAll>[number];

type NextRun = { label: string; iso: string | null };

/**
 * Next run of each item. Most items share a handful of schedules (daily, weekly…), so each
 * cron expression is worked out once per page load, not once per item.
 */
function nextRunLookup(tz: string, now: Date): (item: Job | Policy) => NextRun {
  const byExpr = new Map<string, NextRun>();
  return (item) => {
    if (item.status === "disabled") return { label: "—", iso: null };
    if (item.scheduleType === "manual") return { label: "Manual", iso: null };
    const expr = resolveCron(item);
    if (!expr) return { label: "Invalid schedule", iso: null };
    let info = byExpr.get(expr);
    if (!info) {
      const [next] = nextRuns(expr, 1, now, tz);
      info = next ? { label: formatInZone(next, tz), iso: next.toISOString() } : { label: "—", iso: null };
      byExpr.set(expr, info);
    }
    return info;
  };
}

/** Pre-index alerts once so resolving "who an item emails" is O(1) per row (DESIGN.md → Alerts). */
function buildAlertsLookup(alerts: Alert[]): (kind: AlertKind, id: string) => string {
  const allNames: string[] = [];
  const kindNames: Record<AlertKind, string[]> = { report: [], automation: [], investigation: [] };
  const itemNames: Record<AlertKind, Map<string, string[]>> = {
    report: new Map(),
    automation: new Map(),
    investigation: new Map(),
  };

  for (const a of alerts) {
    if (a.covers.all) {
      allNames.push(a.name);
      continue;
    }
    const kindSet = new Set(a.covers.kinds);
    for (const k of ALERT_KINDS) {
      if (kindSet.has(k)) {
        kindNames[k].push(a.name);
        continue;
      }
      for (const id of a.covers.ids[k] ?? []) {
        const list = itemNames[k].get(id);
        if (list) list.push(a.name);
        else itemNames[k].set(id, [a.name]);
      }
    }
  }

  return (kind, id) => {
    const names = [...allNames, ...kindNames[kind], ...(itemNames[kind].get(id) ?? [])];
    return names.length > 0 ? `emails ${names.join(", ")}` : "No alert";
  };
}

/** Server-only loader for configured work items (Reports, Automations) shared by Dashboard and Jobs. */
export function loadWorkItems(): { items: WorkItem[]; tz: string; jobsCount: number } {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  if (isBuild) return { items: [], tz: "UTC", jobsCount: 0 };

  const jobs = jobsDao.findAll();
  const policies = automationPoliciesDao.findAll();
  const tz = settingsDao.get().timezone;
  const alertsLabel = buildAlertsLookup(alertsDao.list());
  const histories = executionsDao.recentStatusesByJobIds(jobs.map((j) => j.id), 20);
  const runHistories = automationRunsDao.recentStatusesByPolicyIds(policies.map((p) => p.id), 20);

  const nextRunInfo = nextRunLookup(tz, new Date());
  const schedule = (item: Job | Policy) => {
    const next = nextRunInfo(item);
    return {
      scheduleSummary:
        item.scheduleType === "manual"
          ? "Manual"
          : describeSchedule(item.scheduleType, item.schedulePreset, item.cronExpression),
      nextRun: next.label,
      nextRunAt: next.iso,
    };
  };

  const items: WorkItem[] = [
    ...jobs.map((job) =>
      reportWorkItem(job, histories.get(job.id) ?? [], schedule(job), {
        typeLabel: getReport(job.reportType)?.name ?? job.reportType,
        alertsLabel: alertsLabel("report", job.id),
      }),
    ),
    ...policies.map((p) =>
      automationWorkItem(
        p,
        runHistories.get(p.id) ?? [],
        schedule(p),
        getAutomation(p.automationType)?.name,
        alertsLabel("automation", p.id),
      ),
    ),
  ];

  return { items, tz, jobsCount: jobs.length };
}
