import { eq, and, ne, desc, sql } from "drizzle-orm";
import { getDb, getRawDb } from "../client";
import { executionRows, executions, type NewExecutionRow } from "../schema";

/** Key in a run's metrics snapshot: the run could not check everything, so it is never a diff baseline. */
export const INCOMPLETE_RUN_MARK = "_rowsIncomplete";

/** SQL test: this run checked everything (no incomplete mark), so it may serve as a comparison. */
export function completeRunOnly() {
  return sql`coalesce(json_extract(${executions.metricsSnapshot}, ${"$." + INCOMPLETE_RUN_MARK}), 0) = 0`;
}

export const executionRowsDao = {
  /** Insert a run's keyed snapshot in one statement (batched, AC-DB3 discipline). */
  insertMany(rows: NewExecutionRow[]): void {
    if (rows.length) getDb().insert(executionRows).values(rows).run();
  },

  /** The rows one run found (run page "Result"), capped at `limit`. */
  forExecution(executionId: string, limit = 50): Array<Record<string, string | number>> {
    return getDb()
      .select({ rowData: executionRows.rowData })
      .from(executionRows)
      .where(eq(executionRows.executionId, executionId))
      .limit(limit)
      .all()
      .map((r) => r.rowData);
  },

  /** Every row one run found, in the order the report produced them (CSV download). */
  allForExecution(executionId: string): Array<Record<string, string | number>> {
    return getDb()
      .select({ rowData: executionRows.rowData })
      .from(executionRows)
      .where(eq(executionRows.executionId, executionId))
      .orderBy(sql`rowid`)
      .all()
      .map((r) => r.rowData);
  },

  /**
   * Row keys from the most recent PRIOR execution that produced a snapshot for
   * this job, excluding the current run. Empty set on first run. Used by the
   * diff to compute added/removed identities.
   */
  keysForLatestPriorSnapshot(jobId: string, excludeExecutionId: string): Set<string> {
    const db = getDb();
    const latest = db
      .select({ executionId: executionRows.executionId })
      .from(executionRows)
      .innerJoin(executions, eq(executions.id, executionRows.executionId))
      .where(
        and(
          eq(executionRows.jobId, jobId),
          ne(executionRows.executionId, excludeExecutionId),
          // Runs that could not check everything are skipped: compare with the last complete one.
          completeRunOnly(),
        ),
      )
      .orderBy(desc(executionRows.createdAt))
      .limit(1)
      .get();
    if (!latest) return new Set();
    const keys = db
      .select({ k: executionRows.rowKey })
      .from(executionRows)
      .where(eq(executionRows.executionId, latest.executionId))
      .all();
    return new Set(keys.map((r) => r.k));
  },

  /**
   * Delete snapshot rows older than `olderThanDays` (default 90) to bound DB
   * growth. Mirrors baselinesDao.prune. Returns rows removed.
   */
  prune(olderThanDays = 90): number {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
    return getRawDb().query("DELETE FROM execution_rows WHERE created_at < ?").run(cutoff).changes;
  },
};
