import { asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { getDb } from "../client";
import { alerts, users, type Alert, type AlertCovers, type AlertKind, type AlertWhen } from "../schema";

const nowIso = () => new Date().toISOString();

export const EMPTY_COVERS: AlertCovers = { all: false, kinds: [], ids: { report: [], automation: [], investigation: [] } };

export interface AlertInput {
  name: string;
  covers: AlertCovers;
  userIds: string[];
  emails: string[];
  when: AlertWhen;
}

/** True when `alert` covers this job, automation or investigation. */
export function coversItem(covers: AlertCovers, kind: AlertKind, id: string): boolean {
  return covers.all || covers.kinds.includes(kind) || (covers.ids[kind] ?? []).includes(id);
}

export const alertsDao = {
  list(): Alert[] {
    return getDb().select().from(alerts).orderBy(asc(alerts.name)).all();
  },
  findById(id: string): Alert | undefined {
    return getDb().select().from(alerts).where(eq(alerts.id, id)).get();
  },
  findByName(name: string): Alert | undefined {
    return this.list().find((a) => a.name.toLowerCase() === name.trim().toLowerCase());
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
  /** Email of each enabled user with one, by id. */
  userEmails(): Map<string, string> {
    const rows = getDb().select({ id: users.id, email: users.email, disabledAt: users.disabledAt }).from(users).all();
    return new Map(rows.flatMap((u) => (u.email && !u.disabledAt ? [[u.id, u.email] as [string, string]] : [])));
  },
};
