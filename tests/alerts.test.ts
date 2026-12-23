import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  consecutiveFailures,
  shouldAlertOnFailures,
  buildFailureAlertEmail,
  buildTestSendEmail,
} from "../src/services/dispatch/alerts";

describe("consecutiveFailures", () => {
  test("counts the leading failed streak (newest-first)", () => {
    expect(consecutiveFailures(["failed", "failed", "success"])).toBe(2);
  });
  test("zero when the newest run did not fail", () => {
    expect(consecutiveFailures(["success", "failed", "failed"])).toBe(0);
  });
  test("empty list is zero", () => {
    expect(consecutiveFailures([])).toBe(0);
  });
  test("all-failed counts every entry", () => {
    expect(consecutiveFailures(["failed", "failed", "failed"])).toBe(3);
  });
});

describe("shouldAlertOnFailures", () => {
  test("fires exactly when the streak reaches the threshold", () => {
    expect(shouldAlertOnFailures(["failed", "failed", "failed"], 3)).toBe(true);
  });
  test("does not fire below the threshold", () => {
    expect(shouldAlertOnFailures(["failed", "failed"], 3)).toBe(false);
  });
  test("does not re-fire past the threshold (one alert per breach)", () => {
    expect(shouldAlertOnFailures(["failed", "failed", "failed", "failed"], 3)).toBe(false);
  });
  test("threshold 0 disables alerting", () => {
    expect(shouldAlertOnFailures(["failed", "failed", "failed"], 0)).toBe(false);
  });
});

describe("buildFailureAlertEmail", () => {
  test("subject + body name the job and streak; includes error and recipients", () => {
    const m = buildFailureAlertEmail({
      jobName: "Daily Sign-ins",
      consecutiveFailures: 3,
      errorMessage: "403 Forbidden",
      recipients: ["admin@x.com"],
      from: "shared@x.com",
      replyTo: "noreply@x.com",
    });
    expect(m.subject).toContain("Daily Sign-ins");
    expect(m.subject).toContain("3×");
    expect(m.html).toContain("403 Forbidden");
    expect(m.to).toEqual(["admin@x.com"]);
    expect(m.from).toBe("shared@x.com");
    expect(m.replyTo).toBe("noreply@x.com");
  });
  test("omits the error line when none given", () => {
    const m = buildFailureAlertEmail({ jobName: "J", consecutiveFailures: 2, recipients: ["a@x"], from: "s@x" });
    expect(m.html).not.toContain("Latest error");
  });
  test("escapes HTML/script injection in jobName and errorMessage", () => {
    const m = buildFailureAlertEmail({
      jobName: '<img src=x onerror=alert(1)>',
      consecutiveFailures: 2,
      errorMessage: '<script>evil()</script>',
      recipients: ["a@x"],
      from: "s@x",
    });
    expect(m.html).not.toContain("<script>");
    expect(m.html).not.toContain("<img ");
    expect(m.html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
  });
});

describe("buildTestSendEmail", () => {
  test("prefixes [TEST] when absent", () => {
    expect(buildTestSendEmail({ subject: "Report", html: "<p>x</p>", recipients: ["a@x"], from: "s@x" }).subject).toBe("[TEST] Report");
  });
  test("does not double-prefix", () => {
    expect(buildTestSendEmail({ subject: "[TEST] Report", html: "<p>x</p>", recipients: ["a@x"], from: "s@x" }).subject).toBe("[TEST] Report");
  });
});

// ---- Alerts: who gets email (DESIGN.md → Alerts) ----

const dir = mkdtempSync(join(tmpdir(), "argus-alerts-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "b".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { alertsDao, EMPTY_COVERS } = await import("../src/db/dao/alerts");
const { usersDao } = await import("../src/db/dao/users");
const { jobsDao } = await import("../src/db/dao/jobs");
const { agentsDao } = await import("../src/db/dao/agents");
const { automationPoliciesDao } = await import("../src/db/dao/automations");
const { alertFires, alertRecipients, failureRecipients, anyAlertRecipients } = await import("../src/services/alerts/recipients");
const { ensureEverythingAlert, createEverythingAlertFor, EVERYTHING_ALERT_NAME } = await import("../src/services/alerts/everything");
const alertsRoute = await import("../src/app/api/alerts/route");
const alertRoute = await import("../src/app/api/alerts/[id]/route");
import type { AlertCovers, AlertWhen } from "../src/db/schema";

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ids = (over: Partial<AlertCovers["ids"]> = {}): AlertCovers => ({ ...EMPTY_COVERS, ids: { ...EMPTY_COVERS.ids, ...over } });
const mkAlert = (name: string, covers: AlertCovers, when: AlertWhen, emails: string[] = [], userIds: string[] = []) =>
  alertsDao.create({ name, covers, userIds, emails, when });
const clearAlerts = () => {
  for (const a of alertsDao.list()) alertsDao.delete(a.id);
};
const mkJob = (name: string) => jobsDao.create({ name, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });

describe("alertFires", () => {
  const outcomes = {
    nothing: { found: false, failed: false },
    found: { found: true, failed: false },
    failed: { found: false, failed: true },
    both: { found: true, failed: true },
  };
  const matrix: [AlertWhen, keyof typeof outcomes, boolean][] = [
    ["every_run", "nothing", true],
    ["every_run", "found", true],
    ["every_run", "failed", true],
    ["every_run", "both", true],
    ["found", "nothing", false],
    ["found", "found", true],
    ["found", "failed", false],
    ["found", "both", true],
    ["failed", "nothing", false],
    ["failed", "found", false],
    ["failed", "failed", true],
    ["failed", "both", true],
  ];
  for (const [when, outcome, expected] of matrix) {
    test(`${when} × ${outcome} → ${expected}`, () => {
      expect(alertFires({ when }, outcomes[outcome])).toBe(expected);
    });
  }
});

describe("alertRecipients", () => {
  test("unions every covering alert (all / kinds / ids), lowercased and deduplicated", () => {
    clearAlerts();
    const job = mkJob("Union job");
    mkAlert("All", { ...EMPTY_COVERS, all: true }, "found", ["Ops@Contoso.com"]);
    mkAlert("Reports", { ...EMPTY_COVERS, kinds: ["report"] }, "every_run", ["ops@contoso.com", " SOC@contoso.com "]);
    mkAlert("This job", ids({ report: [job.id] }), "found", ["owner@contoso.com"]);
    mkAlert("Other job", ids({ report: ["someone-else"] }), "every_run", ["nope@contoso.com"]);
    mkAlert("Automations", { ...EMPTY_COVERS, kinds: ["automation"] }, "every_run", ["auto@contoso.com"]);

    const found = alertRecipients({ kind: "report", id: job.id, found: true, failed: false });
    expect(found.sort()).toEqual(["ops@contoso.com", "owner@contoso.com", "soc@contoso.com"]);

    // Nothing found: only the every-run alert fires.
    expect(alertRecipients({ kind: "report", id: job.id, found: false, failed: false }).sort()).toEqual(["ops@contoso.com", "soc@contoso.com"]);
    // An automation: the "all" alert and the automation-kind one.
    expect(alertRecipients({ kind: "automation", id: "p1", found: true, failed: false }).sort()).toEqual(["auto@contoso.com", "ops@contoso.com"]);
    // anyAlertRecipients ignores "when" (test sends).
    expect(anyAlertRecipients("report", job.id).sort()).toEqual(["ops@contoso.com", "owner@contoso.com", "soc@contoso.com"]);
  });

  test("users are emailed by their account email; disabled users and users without one are skipped", () => {
    clearAlerts();
    const withEmail = usersDao.create("alice", "hash", { email: "Alice@Contoso.com" });
    const disabled = usersDao.create("bob", "hash", { email: "bob@contoso.com" });
    usersDao.update(disabled.id, { disabledAt: new Date().toISOString() });
    const noEmail = usersDao.create("carol", "hash");
    mkAlert("People", { ...EMPTY_COVERS, all: true }, "every_run", ["alice@contoso.com"], [withEmail.id, disabled.id, noEmail.id, "gone-user"]);
    expect(alertRecipients({ kind: "report", id: "j", found: false, failed: false })).toEqual(["alice@contoso.com"]);
  });

  test("failureRecipients only uses on-failure alerts", () => {
    clearAlerts();
    mkAlert("Every", { ...EMPTY_COVERS, all: true }, "every_run", ["every@contoso.com"]);
    mkAlert("Found", { ...EMPTY_COVERS, all: true }, "found", ["found@contoso.com"]);
    mkAlert("Failed", { ...EMPTY_COVERS, kinds: ["report"] }, "failed", ["failed@contoso.com"]);
    mkAlert("Failed elsewhere", ids({ report: ["other"] }), "failed", ["other@contoso.com"]);
    expect(failureRecipients("report", "j1")).toEqual(["failed@contoso.com"]);
    expect(failureRecipients("automation", "p1")).toEqual([]);
  });
});

describe("deleting what an alert names", () => {
  test("a deleted job, policy or investigation leaves the alert's ids; a deleted user leaves userIds", () => {
    clearAlerts();
    const job = mkJob("Doomed job");
    const keep = mkJob("Kept job");
    const policy = automationPoliciesDao.create({ name: "Doomed policy", automationType: "leaver-offboarding", scheduleType: "manual" });
    const agent = agentsDao.create({ name: "Doomed agent", instructions: "x" });
    const user = usersDao.create("dave", "hash", { email: "dave@contoso.com" });
    const a = mkAlert(
      "Named",
      ids({ report: [job.id, keep.id], automation: [policy.id], investigation: [agent.id] }),
      "found",
      [],
      [user.id],
    );

    jobsDao.delete(job.id);
    automationPoliciesDao.delete(policy.id);
    agentsDao.delete(agent.id);
    usersDao.delete(user.id);

    const after = alertsDao.findById(a.id)!;
    expect(after.covers.ids).toEqual({ report: [keep.id], automation: [], investigation: [] });
    expect(after.userIds).toEqual([]);
  });
});

describe("the Everything alert", () => {
  test("createEverythingAlertFor makes one alert for the first admin and is idempotent", () => {
    clearAlerts();
    const admin = usersDao.create("firstadmin", "hash", { role: "admin" });
    createEverythingAlertFor(admin.id);
    createEverythingAlertFor("someone-else");
    const all = alertsDao.list();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: EVERYTHING_ALERT_NAME, userIds: [admin.id], emails: [], when: "found" });
    expect(all[0].covers.all).toBe(true);
  });

  test("ensureEverythingAlert adds a user once, or an address once, and never duplicates the alert", () => {
    clearAlerts();
    const user = usersDao.create("erin", "hash", { email: "erin@contoso.com" });
    const created = ensureEverythingAlert("Erin@Contoso.com");
    expect(created).toMatchObject({ userIds: [user.id], emails: [] });
    ensureEverythingAlert("erin@contoso.com");
    ensureEverythingAlert(" Ext@Fabrikam.example ");
    ensureEverythingAlert("ext@fabrikam.example");
    const all = alertsDao.list();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ userIds: [user.id], emails: ["ext@fabrikam.example"] });
  });
});

describe("alerts API", () => {
  const headers = { "content-type": "application/json", "x-argus-user": "admin", "x-argus-role": "admin" };
  const req = (method: string, body?: unknown) =>
    new Request("http://localhost/api/alerts", { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const valid = { name: "SOC", covers: { all: false, kinds: ["report"] }, emails: ["SOC@Contoso.com", "soc@contoso.com"], when: "found" };

  test("POST creates, GET lists", async () => {
    clearAlerts();
    const res = await alertsRoute.POST(req("POST", valid));
    expect(res.status).toBe(200);
    const created = (await res.json()).data;
    expect(created).toMatchObject({ name: "SOC", emails: ["soc@contoso.com"], userIds: [], when: "found" });
    expect(created.covers).toEqual({ all: false, kinds: ["report"], ids: { report: [], automation: [], investigation: [] } });

    const list = await (await alertsRoute.GET(new Request("http://localhost/api/alerts", { headers: { "x-argus-role": "admin" } }))).json();
    expect(list.data.map((a: { name: string }) => a.name)).toEqual(["SOC"]);
    expect(list.meta.total).toBe(1);
  });

  test("POST rejects bad input with 400 and a duplicate name (any case) with 409", async () => {
    for (const bad of [
      { ...valid, name: "" },
      { ...valid, when: "sometimes" },
      { ...valid, emails: ["not-an-email"] },
      { ...valid, covers: { kinds: ["mailbox"] } },
      { name: "No when", covers: {} },
    ]) {
      expect((await alertsRoute.POST(req("POST", bad))).status).toBe(400);
    }
    const dup = await alertsRoute.POST(req("POST", { ...valid, name: "soc" }));
    expect(dup.status).toBe(409);
  });

  test("PUT changes fields and keeps the rest; renaming onto another alert is 409; unknown id is 404", async () => {
    const soc = alertsDao.findByName("SOC")!;
    const other = alertsDao.create({ name: "Other", covers: EMPTY_COVERS, userIds: [], emails: [], when: "failed" });
    const res = await alertRoute.PUT(req("PUT", { when: "every_run" }), ctx(soc.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ name: "SOC", when: "every_run", emails: ["soc@contoso.com"] });
    expect((await alertRoute.PUT(req("PUT", { name: "OTHER" }), ctx(soc.id))).status).toBe(409);
    expect((await alertRoute.PUT(req("PUT", { name: "Other" }), ctx(other.id))).status).toBe(200);
    expect((await alertRoute.PUT(req("PUT", { when: "found" }), ctx("missing"))).status).toBe(404);
    expect((await alertRoute.PUT(req("PUT", { when: "never" }), ctx(soc.id))).status).toBe(400);
  });

  test("DELETE removes the alert; a second DELETE is 404", async () => {
    const soc = alertsDao.findByName("SOC")!;
    const res = await alertRoute.DELETE(req("DELETE"), ctx(soc.id));
    expect(res.status).toBe(200);
    expect(alertsDao.findById(soc.id)).toBeUndefined();
    expect((await alertRoute.DELETE(req("DELETE"), ctx(soc.id))).status).toBe(404);
  });
});

describe("alerts access", () => {
  test("viewers can read alerts; only admins change them", async () => {
    const { requiredRole } = await import("../src/lib/auth/roles");
    expect(requiredRole("GET", "/api/alerts")).toBe("viewer");
    for (const [m, p] of [["POST", "/api/alerts"], ["PUT", "/api/alerts/x"], ["DELETE", "/api/alerts/x"]]) {
      expect(requiredRole(m, p)).toBe("admin");
    }
  });
});

describe("alertsDao.addItem & atomic job attachment", () => {
  test("addItem appends once, skips wildcard-covering alerts, and ignores unknown ids", async () => {
    clearAlerts();
    const picked = mkAlert("Picked", EMPTY_COVERS, "found", ["a@contoso.com"]);
    const allAlert = mkAlert("All", { ...EMPTY_COVERS, all: true }, "found", ["b@contoso.com"]);

    alertsDao.addItem("report", "job-1", [picked.id, picked.id, allAlert.id, "missing"]);
    alertsDao.addItem("report", "job-1", [picked.id]);

    expect(alertsDao.findById(picked.id)!.covers.ids.report).toEqual(["job-1"]);
    expect(alertsDao.findById(allAlert.id)!.covers.ids.report).toEqual([]);

    const jobsRoute = await import("../src/app/api/jobs/route");
    const res = await jobsRoute.POST(
      new Request("http://localhost/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json", "x-argus-user": "admin", "x-argus-role": "admin" },
        body: JSON.stringify({
          name: "Attached job",
          reportType: "sign-in-anomalies",
          scheduleType: "preset",
          schedulePreset: "daily",
          alertIds: [picked.id],
        }),
      }),
    );
    expect(res.status).toBe(200);
    const created = (await res.json()).data as { id: string };
    expect(alertsDao.findById(picked.id)!.covers.ids.report).toEqual(["job-1", created.id]);
  });
});
