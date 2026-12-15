import { getDb } from "@/db/client";
import { alertsDao } from "@/db/dao/alerts";
import { jobsDao } from "@/db/dao/jobs";
import { executionsDao } from "@/db/dao/executions";
import { addOrReplaceJob } from "@/services/scheduler";
import { assertReportOfferable } from "@/services/reports/registry";
import { ok, fail } from "@/lib/api";
import { parseBody, jobInputSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** GET /api/jobs — list jobs with their latest execution summary. */
export async function GET() {
  try {
    const all = jobsDao.findAll();
    const latest = executionsDao.latestByJobIds(all.map((j) => j.id));
    const jobs = all.map((job) => ({
      ...job,
      lastExecution: latest.get(job.id) ?? null,
    }));
    return ok(jobs, { total: jobs.length });
  } catch (err) {
    return fail(err);
  }
}

/** POST /api/jobs — create a job. */
export async function POST(req: Request) {
  try {
    const { alertIds, ...input } = await parseBody(req, jobInputSchema);
    assertReportOfferable(input.reportType);
    const created = getDb().transaction(() => {
      const job = jobsDao.create(input);
      if (alertIds?.length) alertsDao.addItem("report", job.id, alertIds);
      return job;
    });
    addOrReplaceJob(created.id); // pick up the new job without a restart (AC-S2)
    return ok(created);
  } catch (err) {
    return fail(err);
  }
}
