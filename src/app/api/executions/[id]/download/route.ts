import { executionsDao } from "@/db/dao/executions";
import { fail } from "@/lib/api";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { executionRowsDao, storedPartOfRows } from "@/db/dao/execution-rows";
import { jobsDao } from "@/db/dao/jobs";
import { getDeclarativeEntry } from "@/services/reports/registry";
import { executionToCsv, reportRowsCsv } from "@/lib/export";

export const dynamic = "force-dynamic";

/**
 * GET /api/executions/:id/download?format=html|csv — download the stored report
 * as a rendered HTML file or the rows the run found as CSV (Content-Disposition attachment).
 * A run with no stored rows (nothing found, or older than the retention window) gets the
 * run summary as `key,value` lines instead. When only a run's first rows are kept
 * (`storedPartOfRows`), the file name says so.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const format = new URL(req.url).searchParams.get("format") ?? "html";
    const execution = executionsDao.findById(id);
    if (!execution) throw new NotFoundError(`Execution ${id} not found`);

    const short = id.slice(0, 8);
    if (format === "csv") {
      const rows = executionRowsDao.allForExecution(id);
      // BOM: Excel reads the file as UTF-8 (names with accents, Hebrew) only with it.
      const job = jobsDao.findById(execution.jobId);
      const part = storedPartOfRows(execution, rows.length, job && getDeclarativeEntry(job.reportType)?.spec.query.rowLimit) ? `-first-${rows.length}-rows-only` : "";
      const csv = "\uFEFF" + (rows.length > 0 ? reportRowsCsv(rows) : executionToCsv(execution));
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="argus-execution-${short}${part}.csv"`,
        },
      });
    }
    if (format === "html") {
      return new Response(execution.outputHtml ?? "<p>No output generated.</p>", {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-disposition": `attachment; filename="argus-execution-${short}.html"`,
        },
      });
    }
    throw new ValidationError(`Unsupported format "${format}" (use html or csv).`);
  } catch (err) {
    return fail(err);
  }
}
