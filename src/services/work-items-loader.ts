import { jobsDao } from "@/db/dao/jobs";
import { executionsDao } from "@/db/dao/executions";
import { automationPoliciesDao, automationRunsDao } from "@/db/dao/automations";
import { alertsDao, coversItem } from "@/db/dao/alerts";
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

function nextRunInfo(item: Job | Policy, tz: string): { label: string; iso: string | null } {
  if (item.status === "disabled") return { label: "—", iso: null };
  if (item.scheduleType === "manual") return { label: "Manual", iso: null };
  const expr = resolveCron(item);
  if (!expr) return { label: "Invalid schedule", iso: null };
  const [next] = nextRuns(expr, 1, new Date(), tz);
  return next ? { label: formatInZone(next, tz), iso: next.toISOString() } : { label: "—", iso: null };
}

/** Who an item emails, by the names of the alerts covering it (DESIGN.md → Alerts). */
function alertsLabel(alerts: Alert[], kind: AlertKind, id: string): string {
  const names = alerts.filter((a) => coversItem(a.covers, kind, id)).map((a) => a.name);
  return names.length > 0 ? `emails ${names.join(", ")}` : "No alert";
}

/** Server-only loader for configured work items (Reports, Automations) shared by Dashboard and Jobs. */
export function loadWorkItems(): { items: WorkItem[]; tz: string; jobsCount: number } {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  if (isBuild) return { items: [], tz: "UTC", jobsCount: 0 };

  const jobs = jobsDao.findAll();
  const policies = automationPoliciesDao.findAll();
  const tz = settingsDao.get().timezone;
  const alerts = alertsDao.list();
  const histories = executionsDao.recentStatusesByJobIds(jobs.map((j) => j.id), 20);
  const runHistories = automationRunsDao.recentStatusesByPolicyIds(policies.map((p) => p.id), 20);

  const schedule = (item: Job | Policy) => {
    const next = nextRunInfo(item, tz);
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
        alertsLabel: alertsLabel(alerts, "report", job.id),
      }),
    ),
    ...policies.map((p) =>
      automationWorkItem(
        p,
        runHistories.get(p.id) ?? [],
        schedule(p),
        getAutomation(p.automationType)?.name,
        alertsLabel(alerts, "automation", p.id),
      ),
    ),
  ];

  return { items, tz, jobsCount: jobs.length };
}
