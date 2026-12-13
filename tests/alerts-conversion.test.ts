import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Upgrade to Alerts (0038): every old recipient, group, fallback and admin contact becomes an alert.
const dir = mkdtempSync(join(tmpdir(), "argus-alerts-conv-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { migrate } = await import("drizzle-orm/bun-sqlite/migrator");
const { getDb, getRawDb, closeDb } = await import("../src/db/client");
const { runMigrations } = await import("../src/db/migrate");

const ALERTS_MIGRATION_IDX = 38;

function preAlertsMigrations(): string {
  const out = join(dir, "drizzle-pre");
  cpSync("./drizzle", out, { recursive: true });
  const journalPath = join(out, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ idx: number }> };
  journal.entries = journal.entries.filter((e) => e.idx < ALERTS_MIGRATION_IDX);
  writeFileSync(journalPath, JSON.stringify(journal), "utf8");
  return out;
}

interface Row {
  name: string;
  covers: string;
  user_ids: string;
  emails: string;
  when: string;
}

let alerts: Map<string, { covers: { all: boolean; ids: Record<string, string[]> }; userIds: string[]; emails: string[]; when: string }>;

beforeAll(() => {
  migrate(getDb(), { migrationsFolder: preAlertsMigrations() });
  const db = getRawDb();
  const j = JSON.stringify;
  db.run("INSERT INTO settings (id, global_recipients, global_recipient_group_ids, admin_contacts) VALUES ('singleton', ?, '[]', ?)", [j(["Fallback@Contoso.com"]), j(["ops@contoso.com", "OPS@contoso.com"])]);
  db.run("INSERT INTO users (id, username, password_hash, email) VALUES ('u1', 'ada', 'x', 'ada@contoso.com')");
  db.run("INSERT INTO recipient_groups (id, name, static_members, cached_entra_members) VALUES ('g1', 'Security team', ?, ?)", [j(["ada@contoso.com"]), j([{ displayName: "Bo", email: "bo@contoso.com", source: "entra" }])]);
  const job = (id: string, name: string, recipients: string[], groups: string[]) =>
    db.run("INSERT INTO jobs (id, name, report_type, schedule_type, recipients, recipient_group_ids) VALUES (?, ?, 'x', 'preset', ?, ?)", [id, name, j(recipients), j(groups)]);
  db.run("INSERT INTO users (id, username, password_hash, email, disabled_at) VALUES ('off', 'old', 'x', 'off@example.org', '2026-01-01')");
  job("held", "Review", ["off@example.org", "ok@example.org"], []);
  job("j1", "Risky users", [], ["g1"]);
  job("j2", "MFA registration", [], ["g1"]);
  job("j3", "Guests", ["lead@contoso.com"], []);
  job("j4", "No list of its own", [], []);
  db.run("INSERT INTO automation_policies (id, name, automation_type, recipients, recipient_group_ids, notify_on) VALUES ('p1', 'Inactive users', 'x', '[]', ?, 'failures_only')", [j(["g1"])]);
  db.run("INSERT INTO agents (id, name, instructions, recipients, recipient_group_ids, notify_on) VALUES ('a1', 'Quiet one', 'x', ?, '[]', 'never')", [j(["x@contoso.com"])]);

  runMigrations();
  alerts = new Map(
    (getRawDb().query('SELECT name, covers, user_ids, emails, "when" FROM alerts').all() as Row[]).map((r) => [
      r.name,
      { covers: JSON.parse(r.covers), userIds: JSON.parse(r.user_ids), emails: JSON.parse(r.emails), when: r.when },
    ]),
  );
});

afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("upgrade to Alerts", () => {
  test("disabled matches stay held until reviewed, even after account reactivation", async () => {
    const { alertsDao } = await import("../src/db/dao/alerts");
    const { anyAlertRecipients } = await import("../src/services/alerts/recipients");
    const a = alertsDao.findByName("Review")!;
    expect(a.pendingEmails).toEqual(["off@example.org"]);
    expect(a.userIds).toEqual([]);
    getRawDb().run("UPDATE users SET disabled_at=NULL WHERE id='off'");
    expect(anyAlertRecipients("report", "held").sort()).toEqual(["ok@example.org", "ops@contoso.com"]);
    const { GET: list } = await import("../src/app/api/alerts/route");
    const viewer = new Request("http://localhost/api/alerts", {headers:{"x-argus-role":"viewer"}});
    expect(await (await list(viewer)).text()).not.toContain("off@example.org");
    const { PUT } = await import("../src/app/api/alerts/[id]/route");
    const update = (body: object) => PUT(new Request("http://localhost/api/alerts/" + a.id, { method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body) }), {params:Promise.resolve({id:a.id})});
    expect((await update({name:"Still held"})).ok).toBe(true);
    expect(alertsDao.findById(a.id)?.pendingEmails).toEqual(["off@example.org"]);
    expect((await update({reviewedEmails:["off@example.org"], emails:["ok@example.org","off@example.org"]})).ok).toBe(true);
    expect(alertsDao.findById(a.id)?.pendingEmails).toEqual([]);
    expect(anyAlertRecipients("report", "held")).toContain("off@example.org");
  });
  test("jobs sharing one group share one alert named after it; members are expanded and matched to users", () => {
    const a = alerts.get("Security team")!;
    expect(a.when).toBe("found");
    expect(a.covers.ids.report.sort()).toEqual(["j1", "j2"]);
    expect(a.userIds).toEqual(["u1"]);
    expect(a.emails).toEqual(["bo@contoso.com"]);
  });

  test("own recipients make their own alert; an empty job gets the Settings fallback", () => {
    expect(alerts.get("Guests")!.emails).toEqual(["lead@contoso.com"]);
    expect(alerts.get("No list of its own")!.emails).toEqual(["fallback@contoso.com"]);
  });

  test("automation notify_on maps to when; same people but a different when is a separate alert", () => {
    const a = [...alerts.values()].find((x) => x.covers.ids.automation.includes("p1"))!;
    expect(a.when).toBe("failed");
    expect(a.covers.ids.report).toEqual([]);
  });

  test("an investigation set to never email gets no alert", () => {
    expect([...alerts.values()].some((x) => x.covers.ids.investigation.includes("a1"))).toBe(false);
  });

  test("admin contacts become one Failures alert covering every job", () => {
    expect(alerts.get("Failures")).toMatchObject({ when: "failed", covers: { all: true }, emails: ["ops@contoso.com"] });
  });

  test("the old columns and the groups table are gone, and a second migrate converts nothing again", () => {
    const db = getRawDb();
    expect(db.query("SELECT 1 FROM sqlite_master WHERE name = 'recipient_groups'").get()).toBeNull();
    const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    expect(cols("jobs")).not.toContain("recipients");
    expect(cols("settings")).not.toContain("admin_contacts");
    const before = alerts.size;
    runMigrations();
    expect((db.query("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n).toBe(before);
  });
});
