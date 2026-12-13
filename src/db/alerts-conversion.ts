import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { emptyCovers, type AlertCovers, type AlertKind, type AlertWhen } from "../lib/alerts";
import { normalizeEmails } from "../lib/email";

/**
 * One-time upgrade to Alerts (migration 0038, owner decision in DESIGN.md → Alerts).
 *
 * 0038 drops every recipient column and the recipient_groups table, so the old setup
 * is read first ({@link readLegacyRecipients}, before migrating) and written back as
 * alerts afterwards ({@link insertConvertedAlerts}). Old backups go through the same
 * {@link convertLegacyRecipients} on import. Nobody stops getting email:
 * - each job, automation and investigation gets its effective recipients (its own
 *   list and groups, or the Settings fallback when it had none), groups expanded to
 *   their members' emails;
 * - items with the same people and the same "when" share one alert;
 * - admin contacts become one "Failures" alert covering every job.
 */

export interface ConvertedAlert {
  id: string;
  name: string;
  covers: AlertCovers;
  userIds: string[];
  pendingEmails: string[];
  emails: string[];
  when: AlertWhen;
}

export interface LegacyItem {
  kind: AlertKind;
  id: string;
  name: string;
  recipients: string[];
  groupIds: string[];
  when: AlertWhen | null;
}

export interface LegacyGroup {
  name: string;
  emails: string[];
}

const json = <T>(value: unknown, fallback: T): T => {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const hasColumn = (db: Database, table: string, column: string) =>
  (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);

export const POLICY_WHEN: Record<string, AlertWhen> = { always: "every_run", changes_only: "found", failures_only: "failed" };
const AGENT_WHEN: Record<string, AlertWhen | null> = { always: "every_run", findings_only: "found", never: null };

/** The pre-0038 recipients, or null when there's nothing to convert (fresh or already converted). */
export function readLegacyRecipients(db: Database): ConvertedAlert[] | null {
  if (!hasColumn(db, "jobs", "recipients")) return null;
  const groups = new Map<string, LegacyGroup>();
  // An install older than a table (groups 0014, automations 0020, investigations 0025) has nothing there to convert.
  const rows = (table: string) => (hasColumn(db, table, "id") ? (db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]) : []);
  for (const g of rows("recipient_groups")) {
    groups.set(String(g.id), legacyGroup(String(g.name), json<string[]>(g.static_members, []), json<{ email?: string }[]>(g.cached_entra_members, [])));
  }
  const settings = (db.query("SELECT * FROM settings LIMIT 1").get() ?? {}) as Record<string, unknown>;
  const fallback = { recipients: json<string[]>(settings.global_recipients, []), groupIds: json<string[]>(settings.global_recipient_group_ids, []) };

  const items: LegacyItem[] = [];
  const read = (table: string, kind: AlertKind, whenOf: (row: Record<string, unknown>) => AlertWhen | null) => {
    if (!hasColumn(db, table, "recipients")) return;
    for (const row of rows(table)) {
      items.push({
        kind,
        id: String(row.id),
        name: String(row.name),
        recipients: json<string[]>(row.recipients, []),
        groupIds: json<string[]>(row.recipient_group_ids, []),
        when: whenOf(row),
      });
    }
  };
  read("jobs", "report", () => "found");
  read("automation_policies", "automation", (r) => POLICY_WHEN[String(r.notify_on)] ?? "found");
  read("agents", "investigation", (r) => (String(r.notify_on) in AGENT_WHEN ? AGENT_WHEN[String(r.notify_on)] : "found"));

  const users = (hasColumn(db, "users", "email") ? rows("users") : []).flatMap((u) => (typeof u.email === "string" && u.email ? [{ id: String(u.id), email: u.email, disabled: Boolean(u.disabled_at) || u.auth_source === "entra" }] : []));
  return convertLegacyRecipients(items, groups, fallback, json<string[]>(settings.admin_contacts, []), users);
}

/** A recipient group's people: its typed addresses plus its cached Entra members. */
export function legacyGroup(name: string, staticMembers: string[], cachedMembers: { email?: string }[]): LegacyGroup {
  return { name, emails: [...staticMembers, ...cachedMembers.map((m) => m.email ?? "")] };
}

const clean = (emails: string[]) => normalizeEmails(emails).sort();

/** Pure: old recipients, groups, Settings fallback and admin contacts → alerts. `takenNames` are names already in use. */
export function convertLegacyRecipients(
  items: LegacyItem[],
  groups: Map<string, LegacyGroup>,
  fallback: { recipients: string[]; groupIds: string[] },
  adminContacts: string[],
  users: { id: string; email: string; disabled?: boolean }[],
  takenNames: string[] = [],
): ConvertedAlert[] {
  const byKey = new Map<string, { emails: string[]; when: AlertWhen; members: LegacyItem[]; groupNames: Set<string> }>();
  for (const item of items) {
    if (!item.when) continue;
    // The resolver used the Settings fallback only when both of the item's own lists were empty.
    const own = item.recipients.length > 0 || item.groupIds.length > 0;
    const source = own ? item : fallback;
    const emails = clean([...source.recipients, ...source.groupIds.flatMap((id) => groups.get(id)?.emails ?? [])]);
    if (emails.length === 0) continue;
    const key = `${item.when}|${emails.join(",")}`;
    const entry = byKey.get(key) ?? { emails, when: item.when, members: [], groupNames: new Set<string>() };
    entry.members.push(item);
    if (source.recipients.length === 0 && source.groupIds.length === 1) entry.groupNames.add(groups.get(source.groupIds[0])?.name ?? "");
    else entry.groupNames.add("");
    byKey.set(key, entry);
  }

  const taken = new Set(takenNames.map((n) => n.toLowerCase()));
  const unique = (name: string) => {
    let n = name.slice(0, 120) || "Alert";
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name.slice(0, 115)} (${i})`;
    taken.add(n.toLowerCase());
    return n;
  };
  const byEmail = new Map(users.map((u) => [u.email.trim().toLowerCase(), u.id]));
  const held = new Set(users.filter((u) => u.disabled).map((u) => u.email.trim().toLowerCase()));
  const people = (emails: string[]) => ({
    pendingEmails: emails.filter((e) => held.has(e)),
    userIds: emails.flatMap((e) => (!held.has(e) && byEmail.has(e) ? [byEmail.get(e)!] : [])),
    emails: emails.filter((e) => !byEmail.has(e)),
  });

  const out: ConvertedAlert[] = [];
  for (const { emails, when, members, groupNames } of byKey.values()) {
    const covers = emptyCovers();
    for (const m of members) covers.ids[m.kind].push(m.id);
    // Named after the one group they all used ("Security team"), else after the items.
    const group = groupNames.size === 1 ? [...groupNames][0] : "";
    const name = group || (members.length === 1 ? members[0].name : `${members[0].name} and ${members.length - 1} more`);
    out.push({ id: randomUUID(), name: unique(name), covers, ...people(emails), when });
  }
  const admins = clean(adminContacts);
  if (admins.length > 0) {
    out.push({ id: randomUUID(), name: unique("Failures"), covers: emptyCovers({ all: true }), ...people(admins), when: "failed" });
  }
  return out;
}

/** Write the alerts {@link readLegacyRecipients} produced, once 0038 has created the table. */
export function insertConvertedAlerts(db: Database, alerts: ConvertedAlert[]): void {
  const insert = db.query("INSERT INTO alerts (id, name, covers, user_ids, emails, pending_emails, \"when\") VALUES (?, ?, ?, ?, ?, ?, ?)");
  db.transaction(() => {
    for (const a of alerts) insert.run(a.id, a.name, JSON.stringify(a.covers), JSON.stringify(a.userIds), JSON.stringify(a.emails), JSON.stringify(a.pendingEmails), a.when);
  })();
}
