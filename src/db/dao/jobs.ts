import { and, eq, desc, lt, or, sql } from "drizzle-orm";
import { getDb } from "../client";
import { alertsDao } from "./alerts";
import { jobs, type Job, type NewJob } from "../schema";

const nowIso = () => new Date().toISOString();

export const jobsDao = {
  findAll(): Job[] {
    return getDb().select().from(jobs).orderBy(desc(jobs.createdAt), desc(jobs.id)).all();
  },

  /** One page of jobs, newest first, after the job `after` (keyset: createdAt, id). */
  page(limit: number, after: { createdAt: string; id: string } | null): Job[] {
    return getDb()
      .select()
      .from(jobs)
      .where(
        after
          ? or(lt(jobs.createdAt, after.createdAt), and(eq(jobs.createdAt, after.createdAt), lt(jobs.id, after.id)))
          : undefined,
      )
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit)
      .all();
  },

  count(): number {
    return getDb().select({ n: sql<number>`count(*)` }).from(jobs).get()?.n ?? 0;
  },

  findById(id: string): Job | undefined {
    return getDb().select().from(jobs).where(eq(jobs.id, id)).get();
  },

  create(input: Omit<NewJob, "id" | "createdAt" | "updatedAt"> & { id?: string }): Job {
    const row: NewJob = {
      ...input,
      id: input.id ?? crypto.randomUUID(),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    return getDb().insert(jobs).values(row).returning().get();
  },

  update(id: string, patch: Partial<Omit<NewJob, "id" | "createdAt">>): Job | undefined {
    return getDb()
      .update(jobs)
      .set({ ...patch, updatedAt: nowIso() })
      .where(eq(jobs.id, id))
      .returning()
      .get();
  },

  delete(id: string): void {
    // Cascades to executions → logs and baselines via FK ON DELETE CASCADE.
    getDb().delete(jobs).where(eq(jobs.id, id)).run();
    alertsDao.forget("report", id);
  },

  active(): Job[] {
    return getDb().select().from(jobs).where(eq(jobs.status, "active")).all();
  },

  /** Snooze a job until an ISO instant (scheduler skips fires until then). */
  snooze(id: string, untilIso: string): Job | undefined {
    return this.update(id, { snoozedUntil: untilIso });
  },

  /** Clear any snooze so the job resumes scheduled runs immediately. */
  unsnooze(id: string): Job | undefined {
    return this.update(id, { snoozedUntil: null });
  },
};
