import { jobsDao } from "@/db/dao/jobs";
import { addOrReplaceJob, removeJob } from "@/services/scheduler";
import { assertReportOfferable, assertReportRunnable, getReport } from "@/services/reports/registry";
import { missingReportMessage } from "@/lib/removed-catalog";
import { ok, fail } from "@/lib/api";
import { assertValidSchedule, parseBody, jobUpdateSchema } from "@/lib/validation";
import { NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

// Next 16: route params are async.
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const job = jobsDao.findById(id);
    if (!job) throw new NotFoundError(`Job ${id} not found`);
    // Why the job can't run, when its report is no longer in the catalog (the panel shows it).
    return ok({ ...job, catalogMessage: getReport(job.reportType) ? null : missingReportMessage(job.reportType) });
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const patch = await parseBody(req, jobUpdateSchema);
    const current = jobsDao.findById(id);
    if (patch.reportType !== undefined) assertReportOfferable(patch.reportType, current?.reportType);
    if (current && patch.status === "active") assertReportRunnable(patch.reportType ?? current.reportType);
    if (current) assertValidSchedule(current, patch);
    const updated = jobsDao.update(id, patch);
    if (!updated) throw new NotFoundError(`Job ${id} not found`);
    addOrReplaceJob(id); // re-schedule with new params/schedule/status (AC-S2)
    return ok(updated);
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    if (!jobsDao.findById(id)) throw new NotFoundError(`Job ${id} not found`);
    jobsDao.delete(id); // cascades executions/logs/baselines
    removeJob(id); // stop firing the deleted job (AC-S2)
    return ok({ deleted: id });
  } catch (err) {
    return fail(err);
  }
}
