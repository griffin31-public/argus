import { asc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "../client";
import { ALERT_KINDS, EMPTY_COVERS, coversItem, emptyCovers } from "../../lib/alerts";
import { alerts, type Alert, type AlertCovers, type AlertKind, type AlertWhen } from "../schema";

export { ALERT_KINDS, EMPTY_COVERS, coversItem, emptyCovers };

const nowIso = () => new Date().toISOString();

export interface AlertInput {
  name: string;
  covers: AlertCovers;
  userIds: string[];
  pendingEmails?: string[];
  emails: string[];
  when: AlertWhen;
}

export const alertsDao = {
  list(): Alert[] {
    return getDb().select().from(alerts).orderBy(asc(alerts.name)).all();
  },
  findById(id: string): Alert | undefined {
    return getDb().select().from(alerts).where(eq(alerts.id, id)).get();
  },
  findByName(name: string): Alert | undefined {
    const target = name.trim().toLowerCase();
    return getDb().select().from(alerts).where(sql`lower(${alerts.name}) = ${target}`).limit(1).get();
  },
  create(input: AlertInput & { id?: string }): Alert {
    return getDb().insert(alerts).values({ id: randomUUID(), ...input, name: input.name.trim() }).returning().get();
  },
  update(id: string, patch: Partial<AlertInput>): Alert | undefined {
    const values = patch.name === undefined ? patch : { ...patch, name: patch.name.trim() };
    return getDb().update(alerts).set({ ...values, updatedAt: nowIso() }).where(eq(alerts.id, id)).returning().get();
  },
  delete(id: string): boolean {
    return getDb().delete(alerts).where(eq(alerts.id, id)).returning({ id: alerts.id }).all().length > 0;
  },
  /** Alerts that cover this job, automation or investigation. */
  covering(kind: AlertKind, id: string): Alert[] {
    return this.list().filter((a) => coversItem(a.covers, kind, id));
  },
  /** Attach an item to the specified alerts. */
  addItem(kind: AlertKind, itemId: string, alertIds: readonly string[]): void {
    const uniqueAlertIds = [...new Set(alertIds)];
    if (uniqueAlertIds.length === 0) return;
    const db = getDb();
    const now = nowIso();
    const rows = db.select().from(alerts).where(inArray(alerts.id, uniqueAlertIds)).all();
    for (const a of rows) {
      if (coversItem(a.covers, kind, itemId)) continue;
      const nextIds = [...(a.covers.ids[kind] ?? []), itemId];
      db.update(alerts)
        .set({ covers: { ...a.covers, ids: { ...a.covers.ids, [kind]: nextIds } }, updatedAt: now })
        .where(eq(alerts.id, a.id))
        .run();
    }
  },
  /** Drop a deleted item from every alert that picked it. */
  forget(kind: AlertKind, id: string): void {
    for (const a of this.list()) {
      if (!a.covers.ids[kind]?.includes(id)) continue;
      this.update(a.id, { covers: { ...a.covers, ids: { ...a.covers.ids, [kind]: a.covers.ids[kind].filter((x) => x !== id) } } });
    }
  },
  /** Drop a deleted user from every alert. */
  forgetUser(userId: string): void {
    for (const a of this.list()) if (a.userIds.includes(userId)) this.update(a.id, { userIds: a.userIds.filter((u) => u !== userId) });
  },
};
