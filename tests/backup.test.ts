import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-backup-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { exportBackup, importBackup, previewImport } = await import("../src/services/backup");
const { jobsDao } = await import("../src/db/dao/jobs");
const { maintenanceWindowsDao } = await import("../src/db/dao/maintenance-windows");
const { settingsDao } = await import("../src/db/dao/settings");
const { alertsDao } = await import("../src/db/dao/alerts");
const { auditDao } = await import("../src/db/dao/audit");
const { automationPoliciesDao } = await import("../src/db/dao/automations");
const { runMigrations } = await import("../src/db/migrate");
const { stopScheduler } = await import("../src/services/scheduler");
const { closeDb } = await import("../src/db/client");

beforeAll(() => runMigrations());
afterAll(() => {
  stopScheduler();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("backup (P5)", () => {
  test("export excludes vault secrets", () => {
    const b = exportBackup();
    expect(b.version).toBe(1);
    expect(JSON.stringify(b)).not.toContain("clientSecret");
    expect((b as unknown as Record<string, unknown>).vault).toBeUndefined();
  });

  test("import round-trips a job", () => {
    const job = jobsDao.create({
      name: "BK Job",
      reportType: "sign-in-anomalies",
      scheduleType: "preset",
      schedulePreset: "daily",
    });
    const snapshot = exportBackup();
    jobsDao.delete(job.id);
    expect(jobsDao.findById(job.id)).toBeUndefined();

    const res = importBackup(snapshot);
    expect(res.jobs).toBeGreaterThanOrEqual(1);
    expect(jobsDao.findById(job.id)?.name).toBe("BK Job");
  });

  test("rejects a malformed payload without writing", () => {
    expect(() => importBackup({ version: 2 })).toThrow();
    expect(() => importBackup({ version: 1, jobs: "nope" })).toThrow();
  });

  test("round-trips organizationLogo", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    settingsDao.update({ organizationLogo: png });
    const snapshot = exportBackup();
    expect(snapshot.settings.organizationLogo).toBe(png);

    settingsDao.update({ organizationLogo: null });
    importBackup(snapshot);
    expect(settingsDao.get().organizationLogo).toBe(png);
  });

  test("round-trips maintenance windows and alerting settings", () => {
    settingsDao.update({ alertThreshold: 3 });
    const win = maintenanceWindowsDao.create({
      name: "Weekly Patch",
      kind: "recurring",
      dayOfWeek: 0,
      startMinute: 60,
      endMinute: 120,
      enabled: true,
    });

    const snapshot = exportBackup();
    expect(snapshot.maintenanceWindows?.some((w) => w.id === win.id)).toBe(true);
    expect(snapshot.settings.alertThreshold).toBe(3);
    expect(snapshot.settings).not.toHaveProperty("suppressEmptyReports");

    maintenanceWindowsDao.delete(win.id);
    settingsDao.update({ alertThreshold: 0 });

    const res = importBackup(snapshot);
    expect(res.maintenanceWindows).toBeGreaterThanOrEqual(1);
    expect(maintenanceWindowsDao.findById(win.id)?.name).toBe("Weekly Patch");
    expect(settingsDao.get().alertThreshold).toBe(3);
    expect(settingsDao.get()).not.toHaveProperty("suppressEmptyReports");
  });

  test("rolls back atomically if an imported maintenance window is invalid", () => {
    const beforeJobs = jobsDao.findAll().length;
    expect(() =>
      importBackup({
        version: 1,
        exportedAt: new Date().toISOString(),
        jobs: [
          {
            id: "rollback-job-1",
            name: "Should Roll Back",
            description: "",
            reportType: "sign-in-anomalies",
            params: {},
            scheduleType: "preset",
            schedulePreset: "daily",
            cronExpression: null,
            templateId: null,
            conditionalRules: { mode: "always" },
            tags: [],
            status: "active",
            snoozedUntil: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        templates: [],
        maintenanceWindows: [
          {
            id: "bad-win-1",
            name: "Bad",
            kind: "recurring",
            dayOfWeek: 0,
            startMinute: 400,
            endMinute: 100, // invalid wrap
            startsAt: null,
            endsAt: null,
            enabled: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        settings: exportBackup().settings,
      }),
    ).toThrow();
    expect(jobsDao.findAll().length).toBe(beforeJobs);
    expect(jobsDao.findById("rollback-job-1")).toBeUndefined();
  });
});

describe("backup import safety (H6)", () => {
  const spyDeps = () => {
    const calls = { add: [] as string[], remove: [] as string[], reschedule: 0 };
    return {
      calls,
      deps: {
        addOrReplaceJob: (id: string) => {
          calls.add.push(id);
          return true;
        },
        removeJob: (id: string) => {
          calls.remove.push(id);
        },
        rescheduleAll: () => {
          calls.reschedule++;
        },
      },
    };
  };

  function bundleWithActiveJob(id: string, over: Record<string, unknown> = {}) {
    const base = exportBackup();
    const now = new Date().toISOString();
    return {
      ...base,
      jobs: [
        {
          id,
          name: `Imported ${id}`,
          description: "",
          reportType: "sign-in-anomalies",
          params: {},
          scheduleType: "preset" as const,
          schedulePreset: "daily",
          cronExpression: null,
          conditionalRules: { mode: "always" as const },
          tags: [] as string[],
          status: "active" as "active" | "disabled",
          snoozedUntil: null as string | null,
          createdAt: now,
          updatedAt: now,
          ...over,
        },
      ],
    };
  }

  test("preview writes nothing and reports plan + integration context", () => {
    const bundle = bundleWithActiveJob("h6-preview-job");
    bundle.settings = { ...bundle.settings, timezone: "Asia/Jerusalem" };
    const jobsBefore = jobsDao.findAll().length;
    const settingsBefore = JSON.stringify(settingsDao.get());

    const p = previewImport(bundle);

    expect(jobsDao.findById("h6-preview-job")).toBeUndefined();
    expect(jobsDao.findAll().length).toBe(jobsBefore);
    expect(JSON.stringify(settingsDao.get())).toBe(settingsBefore);

    const item = p.jobs.items.find((j) => j.id === "h6-preview-job");
    expect(item?.action).toBe("create");
    expect(item?.scheduled).toBe(true);
    expect(item?.bundleStatus).toBe("active");
    expect(item?.importedStatus).toBe("disabled");
    expect(p.jobs.scheduled).toBeGreaterThanOrEqual(1);
    expect(p.settingsChanges).toContain("timezone");
    expect(p.integration.provider).toBe("microsoft365");
    expect(p.integration.connected).toBe(false);
    expect(JSON.stringify(p)).not.toContain("clientSecret");
  });

  test("an unknown time zone refuses the bundle before anything changes", () => {
    const bundle = bundleWithActiveJob("h6-bad-tz-job");
    const before = JSON.stringify(settingsDao.get());
    bundle.settings = { ...bundle.settings, timezone: "Mars/Olympus", retentionDays: 11 };
    expect(() => previewImport(bundle)).toThrow(/time zone "Mars\/Olympus" doesn't exist/);
    expect(() => importBackup(bundle)).toThrow(/time zone "Mars\/Olympus" doesn't exist/);
    expect(jobsDao.findById("h6-bad-tz-job")).toBeUndefined();
    expect(JSON.stringify(settingsDao.get())).toBe(before);
  });

  test("a bundle with an empty time zone still imports and keeps the current one", () => {
    const bundle = bundleWithActiveJob("h6-empty-tz-job");
    bundle.settings = { ...bundle.settings, timezone: "" };
    expect(previewImport(bundle).settingsChanges).not.toContain("timezone");
  });

  test("preview rejects a malformed payload", () => {
    expect(() => previewImport({ version: 9 })).toThrow();
  });

  test("import lands every job paused and never registers it with the scheduler", () => {
    const existing = jobsDao.create({
      name: "Existing active",
      reportType: "sign-in-anomalies",
      scheduleType: "preset",
      schedulePreset: "daily",
    });
    const bundle = bundleWithActiveJob("h6-new-job");
    bundle.jobs.push({ ...existing, status: "active" } as (typeof bundle.jobs)[number]);
    const { calls, deps } = spyDeps();

    const res = importBackup(bundle, {}, deps);

    expect(res.jobs).toBe(2);
    expect(res.pausedJobs).toBe(2);
    expect(jobsDao.findById("h6-new-job")?.status).toBe("disabled");
    expect(jobsDao.findById(existing.id)?.status).toBe("disabled");
    expect(calls.add).toEqual([]);
    expect(calls.reschedule).toBe(0);
    // Overwritten jobs drop any live timer.
    expect(calls.remove.sort()).toEqual(["h6-new-job", existing.id].sort());
  });

  test("activate opt-in keeps bundle-active jobs active and schedules them", () => {
    const bundle = bundleWithActiveJob("h6-activate-job");
    const { calls, deps } = spyDeps();
    const res = importBackup(bundle, { activate: true }, deps);
    expect(res.pausedJobs).toBe(0);
    expect(jobsDao.findById("h6-activate-job")?.status).toBe("active");
    expect(calls.add).toEqual(["h6-activate-job"]);
  });

  test("import preserves target settings the bundle does not carry or leaves empty", () => {
    settingsDao.update({
      fromAddress: "reports@target.example",
      replyTo: "ops@target.example",
      retentionDays: 45,
      timezone: "UTC",
    });
    const bundle = bundleWithActiveJob("h6-settings-job");
    bundle.settings = {
      // Only a subset is carried; empty/null values must not clear the target.
      fromAddress: null,
      alertThreshold: 5,
    } as unknown as typeof bundle.settings;
    const { calls, deps } = spyDeps();

    importBackup(bundle, {}, deps);

    const s = settingsDao.get();
    expect(s.fromAddress).toBe("reports@target.example");
    expect(s.replyTo).toBe("ops@target.example");
    expect(s.retentionDays).toBe(45);
    expect(s.timezone).toBe("UTC");
    expect(s.alertThreshold).toBe(5);
    expect(calls.reschedule).toBe(0);
  });

  test("import ignores non-importable settings keys", () => {
    const before = settingsDao.get().masterKeyHash;
    const bundle = bundleWithActiveJob("h6-ignore-job");
    bundle.settings = { ...bundle.settings, masterKeyHash: "evil", permissionStatus: "ok" } as unknown as typeof bundle.settings;
    importBackup(bundle, {}, spyDeps().deps);
    expect(settingsDao.get().masterKeyHash).toBe(before);
  });

  test("legacy backup ignores templates/templateId and migrates templateVariables.logo", () => {
    settingsDao.update({ organizationLogo: null });
    const legacyLogo = "data:image/png;base64,iVBORw0KGgo=";
    const bundle = bundleWithActiveJob("h6-legacy-tpl", { templateId: "old-tpl-id" });
    (bundle as unknown as Record<string, unknown>).templates = [{ id: "old-tpl-id", name: "Old" }];
    (bundle.settings as unknown as Record<string, unknown>).templateVariables = {
      logo: legacyLogo,
      contact_email: "ops@acme.com",
    };
    const res = importBackup(bundle, {}, spyDeps().deps);
    expect(res.jobs).toBe(1);
    expect(jobsDao.findById("h6-legacy-tpl")?.name).toBe("Imported h6-legacy-tpl");
    expect(settingsDao.get().organizationLogo).toBe(legacyLogo);
  });

  test("POST /api/backup?mode=preview returns a preview and writes nothing", async () => {
    const { POST } = await import("../src/app/api/backup/route");
    const bundle = bundleWithActiveJob("h6-route-job");
    const res = await POST(
      new Request("http://localhost/api/backup?mode=preview", { method: "POST", body: JSON.stringify(bundle) }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.preview.jobs.items[0].importedStatus).toBe("disabled");
    expect(jobsDao.findById("h6-route-job")).toBeUndefined();

    const bad = await POST(new Request("http://localhost/api/backup?mode=bogus", { method: "POST", body: "{}" }));
    expect(bad.status).toBe(400);
  });

  test("a bundle job on a removed report moves to its replacement or lands paused", () => {
    const moved = bundleWithActiveJob("removed-moved", { reportType: "dlp-alerts", params: { lookbackDays: 2 } });
    const paused = bundleWithActiveJob("removed-paused", { reportType: "teams-user-activity" });
    const unknown = bundleWithActiveJob("removed-unknown", { reportType: "made-up-report" });
    const bundle = { ...moved, jobs: [...moved.jobs, ...paused.jobs, ...unknown.jobs] };

    const preview = previewImport(bundle, { activate: true }).jobs.items;
    expect(preview.find((j) => j.id === "removed-moved")).toMatchObject({ reportType: "security-alerts-digest", catalog: "moved", bundleReportType: "dlp-alerts", importedStatus: "active" });
    expect(preview.find((j) => j.id === "removed-paused")).toMatchObject({ reportType: "teams-user-activity", catalog: "removed", importedStatus: "disabled" });
    expect(preview.find((j) => j.id === "removed-unknown")).toMatchObject({ catalog: "unknown", importedStatus: "disabled" });

    importBackup(bundle, { activate: true }, spyDeps().deps);
    expect(jobsDao.findById("removed-moved")).toMatchObject({ reportType: "security-alerts-digest", status: "active", params: { lookbackDays: 2, source: "dataLossPrevention", statusMode: "all" } });
    expect(jobsDao.findById("removed-paused")).toMatchObject({ reportType: "teams-user-activity", status: "disabled" });
    expect(jobsDao.findById("removed-unknown")).toMatchObject({ reportType: "made-up-report", status: "disabled" });

    const events = auditDao.list(200).filter((a) => a.action === "catalog.item_removed");
    expect(events.find((e) => e.detail.jobId === "removed-moved")?.detail).toMatchObject({ change: "moved", source: "import" });
    expect(events.find((e) => e.detail.jobId === "removed-paused")?.outcome).toBe("partial");
    expect(events.some((e) => e.detail.jobId === "removed-unknown")).toBe(false);
  });

  test("a bundle policy for the removed automation imports paused, with an Activity event", () => {
    const policy = automationPoliciesDao.create({ name: "Old secrets", automationType: "expired-app-secret-hygiene", mode: "enforce", params: {}, scheduleType: "manual", status: "active" });
    const bundle = exportBackup();
    automationPoliciesDao.delete(policy.id);

    importBackup(bundle, { activate: true }, spyDeps().deps);
    expect(automationPoliciesDao.findById(policy.id)).toMatchObject({ status: "disabled", mode: "audit", automationType: "expired-app-secret-hygiene" });
    const event = auditDao.list(200).find((a) => a.action === "catalog.item_removed" && a.detail.policyId === policy.id);
    expect(event?.detail).toMatchObject({ kind: "automation", change: "paused", source: "import" });
  });
});

describe("backup alerts", () => {
  const noopDeps = { addOrReplaceJob: () => {}, removeJob: () => {}, rescheduleAll: () => {} };
  const covers = (report: string[]) => ({ all: false, kinds: [], ids: { report, automation: [], investigation: [] } });

  test("alerts round-trip through export and import", () => {
    const job = jobsDao.create({ name: "Alerted job", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });
    const alert = alertsDao.create({ name: "Round trip", covers: covers([job.id]), userIds: [], emails: ["rt@contoso.com"], when: "found" });
    const snapshot = exportBackup();
    expect(snapshot.alerts?.some((a) => a.id === alert.id)).toBe(true);

    alertsDao.delete(alert.id);
    importBackup(snapshot, {}, noopDeps as never);
    const back = alertsDao.findById(alert.id);
    expect(back?.emails).toEqual(["rt@contoso.com"]);
    expect(back?.covers.ids.report).toEqual([job.id]);
  });

  test("an old bundle's per-job recipients become an alert covering that job", () => {
    const now = new Date().toISOString();
    const legacy = {
      version: 1,
      exportedAt: now,
      templates: [],
      jobs: [
        {
          id: "legacy-job-1",
          name: "Legacy job",
          description: "",
          reportType: "sign-in-anomalies",
          params: {},
          scheduleType: "preset",
          schedulePreset: "daily",
          cronExpression: null,
          templateId: null,
          recipients: ["Legacy@Contoso.com"],
          recipientGroupIds: [],
          conditionalRules: { mode: "always" },
          tags: [],
          status: "active",
          snoozedUntil: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
    };
    importBackup(legacy as never, {}, noopDeps as never);
    const covering = alertsDao.covering("report", "legacy-job-1");
    expect(covering.length).toBeGreaterThan(0);
    expect(covering.flatMap((a) => a.emails)).toContain("legacy@contoso.com");
  });
});
