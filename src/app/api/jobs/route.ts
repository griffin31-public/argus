import { getDb } from "@/db/client";
import { alertsDao } from "@/db/dao/alerts";
import { jobsDao } from "@/db/dao/jobs";
import { executionsDao } from "@/db/dao/executions";
import { addOrReplaceJob } from "@/services/scheduler";
import { assertReportOfferable } from "@/services/reports/registry";
import { ok, fail } from "@/lib/api";
import { parseBody, jobInputSchema } from "@/lib/validation";
import { decodeKeyCursor, pageOf, readListPage } from "@/lib/list-page";

export const dynamic = "force-dynamic";

/**
 * GET /api/jobs — list jobs (newest first) with their latest execution summary.
 * Every job by default; `?limit=&cursor=` returns one page and `meta.nextCursor`.
 */
export async function GET(req: Request) {
  try {
    const paging = readListPage(req);
    let rows: ReturnType<typeof jobsDao.findAll>;
    let meta: Record<string, unknown>;
    if (paging) {
      const after = paging.cursor ? decodeKeyCursor(paging.cursor, 2) : null;
      const page = pageOf(
        jobsDao.page(paging.limit + 1, after ? { createdAt: after[0], id: after[1] } : null),
        paging.limit,
        (j) => [j.createdAt, j.id],
      );
      rows = page.items;
      meta = { total: jobsDao.count(), ...page.meta };
    } else {
      rows = jobsDao.findAll();
      meta = { total: rows.length };
    }
    const latest = executionsDao.latestByJobIds(rows.map((j) => j.id));
    const jobs = rows.map((job) => ({
      ...job,
      lastExecution: latest.get(job.id) ?? null,
    }));
    return ok(jobs, meta);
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
