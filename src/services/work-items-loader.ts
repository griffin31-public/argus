import { jobsDao } from "@/db/dao/jobs";
import { executionsDao } from "@/db/dao/executions";
import { automationPoliciesDao, automationRunsDao } from "@/db/dao/automations";
import { recipientGroupsDao } from "@/db/dao/recipient-groups";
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

function summarizeGroups(groupIds: string[] | null | undefined, emails: string[] | null | undefined, byId: Map<string, string>): string | undefined {
  const names = (groupIds ?? []).map((id) => byId.get(id)).filter((n): n is string => Boolean(n));
  if (names.length === 1) return names[0];
  if (names.length > 1) return `${names[0]} +${names.length - 1}`;
  const list = emails ?? [];
  if (list.length === 1) return list[0];
  if (list.length > 1) return `${list.length} recipients`;
  return undefined;
}

/** Server-only loader for configured work items (Reports, Automations) shared by Dashboard and Jobs. */
export function loadWorkItems(): { items: WorkItem[]; tz: string; jobsCount: number } {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  if (isBuild) return { items: [], tz: "UTC", jobsCount: 0 };

  const jobs = jobsDao.findAll();
  const policies = automationPoliciesDao.findAll();
  const tz = settingsDao.get().timezone;
  const groupNames = new Map(recipientGroupsDao.findAll().map((g) => [g.id, g.name]));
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
        groupsLabel: summarizeGroups(job.recipientGroupIds, job.recipients, groupNames),
      }),
    ),
    ...policies.map((p) =>
      automationWorkItem(
        p,
        runHistories.get(p.id) ?? [],
        schedule(p),
        getAutomation(p.automationType)?.name,
        summarizeGroups(p.recipientGroupIds, [], groupNames),
      ),
    ),
  ];

  return { items, tz, jobsCount: jobs.length };
}
