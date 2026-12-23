import { eq, and, count, ne, desc, sql } from "drizzle-orm";
import { getDb, getRawDb } from "../client";
import { executionRows, executions, type NewExecutionRow } from "../schema";

/** Key in a run's metrics snapshot: the run could not check everything, so it is never a diff baseline. */
export const INCOMPLETE_RUN_MARK = "_rowsIncomplete";

/**
 * Key in a run's metrics snapshot: how many rows the run found and stored. Runs from before
 * v0.9.2 don't have it: they stored only the rows the table showed, up to 50.
 */
export const ROWS_FOUND_MARK = "_rowsFound";
/** Rows kept of every run: what the run page shows. Also all that runs before v0.9.2 stored. */
const FIRST_ROWS = 50;
/** Each job's latest runs keep every row they found; older runs keep their first ones (database size). */
export const RUNS_WITH_ALL_ROWS = 10;

/** Rows per INSERT: SQLite refuses a statement with more than 32,766 values. */
const INSERT_CHUNK = 500;

/**
 * Whether only part of what a run found is stored: it is no longer one of the job's latest runs,
 * or it is from before v0.9.2 (no mark) and filled its table (`tableRows`). A main number above
 * the stored rows proves nothing by itself: it can be a score, or count sign-ins grouped into rows.
 */
export function storedPartOfRows(
  run: { recordsProcessed: number; metricsSnapshot: Record<string, number> | null },
  stored: number,
  tableRows = FIRST_ROWS,
): boolean {
  if (stored === 0) return false;
  const found = run.metricsSnapshot?.[ROWS_FOUND_MARK];
  if (found !== undefined) return found > stored;
  return stored === tableRows && run.recordsProcessed !== stored;
}

/** SQL test: this run checked everything (no incomplete mark), so it may serve as a comparison. */
export function completeRunOnly() {
  return sql`coalesce(json_extract(${executions.metricsSnapshot}, ${"$." + INCOMPLETE_RUN_MARK}), 0) = 0`;
}

export const executionRowsDao = {
  /** Insert a run's keyed snapshot, a batch per statement (AC-DB3 discipline). Pass `tx` to join a transaction. */
  insertMany(rows: NewExecutionRow[], tx: Pick<ReturnType<typeof getDb>, "insert"> = getDb()): void {
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      tx.insert(executionRows).values(rows.slice(i, i + INSERT_CHUNK)).run();
    }
  },

  /** The rows one run found (run page "Result"), capped at `limit`. */
  forExecution(executionId: string, limit = 50): Array<Record<string, string | number>> {
    return getDb()
      .select({ rowData: executionRows.rowData })
      .from(executionRows)
      .where(eq(executionRows.executionId, executionId))
      .orderBy(sql`rowid`)
      .limit(limit)
      .all()
      .map((r) => r.rowData);
  },

  /** How many rows are stored for one run. */
  countForExecution(executionId: string): number {
    return getDb().select({ n: count() }).from(executionRows).where(eq(executionRows.executionId, executionId)).get()?.n ?? 0;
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
   * diff to compute added/removed identities. `partial`: that run is from before
   * v0.9.2 and kept only the `stored` rows its table had room for (`tableRows`).
   */
  latestPriorSnapshot(jobId: string, excludeExecutionId: string, tableRows?: number): { keys: Set<string>; stored: number; partial: boolean } {
    const db = getDb();
    const latest = db
      .select({
        executionId: executionRows.executionId,
        recordsProcessed: executions.recordsProcessed,
        metricsSnapshot: executions.metricsSnapshot,
      })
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
    if (!latest) return { keys: new Set(), stored: 0, partial: false };
    const keys = db
      .select({ k: executionRows.rowKey })
      .from(executionRows)
      .where(eq(executionRows.executionId, latest.executionId))
      .all();
    return { keys: new Set(keys.map((r) => r.k)), stored: keys.length, partial: storedPartOfRows(latest, keys.length, tableRows) };
  },

  /** Cut the runs just past the job's latest RUNS_WITH_ALL_ROWS to their first rows. Called as each run ends. */
  trimOlderRuns(jobId: string): void {
    const db = getRawDb();
    // One run passes the limit each time; a few more covers any that were missed.
    const older = db
      .query("SELECT id FROM executions WHERE job_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT 5 OFFSET ?2")
      .all(jobId, RUNS_WITH_ALL_ROWS) as { id: string }[];
    for (const { id } of older) {
      db.query(
        `DELETE FROM execution_rows WHERE execution_id = ?1
           AND rowid > (SELECT rowid FROM execution_rows WHERE execution_id = ?1 ORDER BY rowid LIMIT 1 OFFSET ?2)`,
      ).run(id, FIRST_ROWS - 1);
    }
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
