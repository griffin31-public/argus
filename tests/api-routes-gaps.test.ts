import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Route handlers no other test calls directly. No test here reaches the network. */
const dir = mkdtempSync(join(tmpdir(), "argus-route-gaps-"));
const saved = { ...process.env };
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "e".repeat(64);
process.env.ARGUS_BACKUP_DIR = join(dir, "backups");

const userRoute = await import("../src/app/api/users/[id]/route");
const userPasswordRoute = await import("../src/app/api/users/[id]/password/route");
const dbBackupsRoute = await import("../src/app/api/db-backups/route");
const remoteRoute = await import("../src/app/api/db-backups/remote/route");
const remoteTestRoute = await import("../src/app/api/db-backups/remote/test/route");
const snoozeRoute = await import("../src/app/api/jobs/[id]/snooze/route");
const testSendRoute = await import("../src/app/api/jobs/[id]/test-send/route");
const executionRoute = await import("../src/app/api/executions/[id]/route");
const incidentsRoute = await import("../src/app/api/alerts/incidents/route");
const setupStateRoute = await import("../src/app/api/onboarding/state/route");
const permissionsRoute = await import("../src/app/api/settings/permissions/route");
const protectedRoute = await import("../src/app/api/settings/protected-accounts/check/route");
const openapiRoute = await import("../src/app/api/v1/openapi.json/route");
const vaultTestRoute = await import("../src/app/api/vault/test/route");
const aiTestRoute = await import("../src/app/api/ai/test/route");
const consentRoute = await import("../src/app/api/integrations/[provider]/consent-url/route");
const deployPollRoute = await import("../src/app/api/integrations/[provider]/deploy/[sessionId]/route");
const grantRoute = await import("../src/app/api/integrations/[provider]/grant/route");
const mailScopeRoute = await import("../src/app/api/integrations/[provider]/mail-scope/route");
const provisionRoute = await import("../src/app/api/automations/provision/route");
const automationRunRoute = await import("../src/app/api/automations/runs/[runId]/route");
const snapshotRoute = await import("../src/app/api/drift/packs/[id]/snapshot/route");
const baselineRoute = await import("../src/app/api/drift/packs/[id]/baseline/route");
const agentRoute = await import("../src/app/api/agents/[id]/route");
const agentRunRoute = await import("../src/app/api/agents/[id]/run/route");
const agentRunDetailRoute = await import("../src/app/api/agents/runs/[runId]/route");
const proposalsRoute = await import("../src/app/api/agents/proposals/route");

const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { usersDao } = await import("../src/db/dao/users");
const { auditDao } = await import("../src/db/dao/audit");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao, logsDao } = await import("../src/db/dao/executions");
const { alertIncidentsDao } = await import("../src/db/dao/alert-incidents");
const { agentsDao, agentRunsDao, agentProposalsDao } = await import("../src/db/dao/agents");
const { automationPoliciesDao, automationRunsDao, automationLogsDao } = await import("../src/db/dao/automations");
const { listAutomations } = await import("../src/services/automations/registry");
const { vaultService } = await import("../src/services/vault/vault");
const { settingsDao } = await import("../src/db/dao/settings");
const { alertsDao } = await import("../src/db/dao/alerts");
const { emptyCovers } = await import("../src/lib/alerts");
const { liveEmailTransport } = await import("../src/services/dispatch/email");
const { USER_HEADER } = await import("../src/lib/auth/access");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["ARGUS_DB_PATH", "ARGUS_MASTER_KEY", "ARGUS_BACKUP_DIR"]) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const req = (method = "GET", body?: unknown, url = "http://localhost/api/x") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", [USER_HEADER]: "boss" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const json = async (res: Response) => (await res.json()) as { success: boolean; data?: any; error?: any; meta?: any };
/** Every refusal uses the shared error envelope. */
async function expectError(res: Response, status: number, message: RegExp) {
  expect(res.status).toBe(status);
  const body = await json(res);
  expect(body.success).toBe(false);
  expect(body.error.message).toMatch(message);
}
const actorOf = (action: string) => (auditDao.findLatest(action)?.detail as { actor?: string } | undefined)?.actor;
const newJob = (name: string) => jobsDao.create({ name, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });

describe("/api/users/:id", () => {
  beforeEach(() => getRawDb().run("DELETE FROM users"));

  test("PATCH changes the role, hides the password hash and records who did it", async () => {
    usersDao.create("boss", "hash", { role: "admin" });
    const ann = usersDao.create("ann", "hash", { role: "viewer" });
    const body = await json(await userRoute.PATCH(req("PATCH", { role: "admin" }), ctx({ id: ann.id })));
    expect(body.data).toMatchObject({ username: "ann", role: "admin" });
    expect(JSON.stringify(body.data)).not.toMatch(/passwordHash|"hash"/);
    expect(usersDao.findById(ann.id)?.role).toBe("admin");
    expect(actorOf("user.role_change")).toBe("boss");
  });

  test("PATCH refuses an empty change, an unknown role and an unknown user", async () => {
    const ann = usersDao.create("ann", "hash", { role: "viewer" });
    expect((await userRoute.PATCH(req("PATCH", {}), ctx({ id: ann.id }))).status).toBe(400);
    expect((await userRoute.PATCH(req("PATCH", { role: "owner" }), ctx({ id: ann.id }))).status).toBe(400);
    expect((await userRoute.PATCH(req("PATCH", { role: "admin" }), ctx({ id: "nope" }))).status).toBe(404);
    expect(usersDao.findById(ann.id)?.role).toBe("viewer");
  });

  test("DELETE removes a user, but never yourself or the last admin", async () => {
    const boss = usersDao.create("boss", "hash", { role: "admin" });
    const ann = usersDao.create("ann", "hash", { role: "viewer" });
    await expectError(await userRoute.DELETE(req("DELETE"), ctx({ id: boss.id })), 400, /your own account/);
    const other = new Request("http://localhost/api/x", { method: "DELETE", headers: { [USER_HEADER]: "ann" } });
    expect((await userRoute.DELETE(other, ctx({ id: boss.id }))).status).toBe(400);
    expect((await json(await userRoute.DELETE(req("DELETE"), ctx({ id: ann.id })))).data).toEqual({ deleted: true });
    expect(usersDao.findById(ann.id)).toBeUndefined();
    expect(usersDao.findById(boss.id)).toBeDefined();
  });

  test("POST password returns a one-time password and stores only its hash", async () => {
    const ann = usersDao.create("ann", "hash", { role: "viewer" });
    const { data } = await json(await userPasswordRoute.POST(req("POST"), ctx({ id: ann.id })));
    const after = usersDao.findById(ann.id)!;
    expect(after.mustChangePassword).toBe(true);
    expect(after.passwordHash).not.toContain(data.password);
    expect(await Bun.password.verify(data.password, after.passwordHash)).toBe(true);
    expect((await userPasswordRoute.POST(req("POST"), ctx({ id: "nope" }))).status).toBe(404);
  });
});

describe("/api/db-backups", () => {
  test("POST takes a snapshot on disk that GET then lists", async () => {
    const { data } = await json(await dbBackupsRoute.POST(req("POST")));
    expect(data.taken.bytes).toBeGreaterThan(0);
    expect(existsSync(join(dir, "backups", data.taken.name))).toBe(true);
    expect(data).toMatchObject({ upload: null, uploadError: null });
    expect(actorOf("maintenance.backup")).toBe("boss");
    const listed = await json(await dbBackupsRoute.GET());
    expect(listed.data.snapshots.map((s: { name: string }) => s.name)).toContain(data.taken.name);
  });

  test("remote storage: saved keys are never returned, and DELETE removes them", async () => {
    const s3 = { bucket: "argus-backups", accessKeyId: "KEYID-1", secretAccessKey: "SECRET-1" };
    const res = await remoteRoute.PUT(req("PUT", { provider: "s3", enabled: false, s3 }));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json()) + JSON.stringify(await (await dbBackupsRoute.GET()).json());
    expect(text).toContain("argus-backups");
    expect(text).not.toContain("KEYID-1");
    expect(text).not.toContain("SECRET-1");

    expect((await remoteRoute.DELETE(req("DELETE"))).status).toBe(200);
    // With the keys gone, saving without new ones is refused.
    await expectError(await remoteRoute.PUT(req("PUT", { provider: "s3", enabled: true, s3: { bucket: "argus-backups" } })), 400, /access key/);
  });

  test("remote storage: unknown providers are refused, and the test says when nothing is saved", async () => {
    expect((await remoteRoute.PUT(req("PUT", { provider: "ftp", enabled: true }))).status).toBe(400);
    const { data } = await json(await remoteTestRoute.POST());
    expect(data.ok).toBe(false);
    expect(data.error).toMatch(/Save the storage settings/);
  });
});

describe("/api/jobs/:id", () => {
  test("snooze pauses the job for the asked time, and DELETE resumes it", async () => {
    const job = newJob("Snoozed");
    const before = Date.now();
    const { data } = await json(await snoozeRoute.POST(req("POST", { amount: 2, unit: "hours" }), ctx({ id: job.id })));
    const wait = Date.parse(data.snoozedUntil) - before;
    expect(wait).toBeGreaterThanOrEqual(2 * 3_600_000);
    expect(wait).toBeLessThan(2 * 3_600_000 + 60_000);
    expect((await json(await snoozeRoute.DELETE(req("DELETE"), ctx({ id: job.id })))).data.snoozedUntil).toBeNull();
  });

  test("snooze refuses bad input and unknown jobs", async () => {
    const job = newJob("Not snoozed");
    for (const body of [{ amount: 0, unit: "days" }, { amount: 366, unit: "days" }, { amount: 1, unit: "weeks" }, undefined]) {
      expect((await snoozeRoute.POST(req("POST", body), ctx({ id: job.id }))).status).toBe(400);
    }
    expect(jobsDao.findById(job.id)?.snoozedUntil).toBeNull();
    expect((await snoozeRoute.POST(req("POST", { amount: 1, unit: "days" }), ctx({ id: "nope" }))).status).toBe(404);
    expect((await snoozeRoute.DELETE(req("DELETE"), ctx({ id: "nope" }))).status).toBe(404);
  });

  test("test-send refuses an unknown job, no recipients and a missing Mail.Send", async () => {
    const job = newJob("Test send");
    expect((await testSendRoute.POST(req("POST", {}), ctx({ id: "nope" }))).status).toBe(404);
    await expectError(await testSendRoute.POST(req("POST", {}), ctx({ id: job.id })), 400, /No alert covers this job/);
    await expectError(await testSendRoute.POST(req("POST", { to: ["a@contoso.com"] }), ctx({ id: job.id })), 400, /Mail\.Send isn't granted/);
  });

  test("test-send refuses a bad address instead of emailing the alert's people", async () => {
    const job = newJob("Test send address");
    const alert = alertsDao.create({
      name: "Covers test send",
      covers: emptyCovers({ ids: { report: [job.id], automation: [], investigation: [] } }),
      userIds: [],
      emails: ["team@contoso.com"],
      when: "every_run",
    });
    const before = settingsDao.get().permissionStatus;
    settingsDao.update({ permissionStatus: "ok" });
    const send = spyOn(liveEmailTransport, "send").mockResolvedValue(undefined as never);
    const post = (body?: unknown) => testSendRoute.POST(req("POST", body), ctx({ id: job.id }));
    try {
      for (const body of [{ to: ["not-an-address"] }, { to: ["a@contoso.com", "b@"] }, { to: "a@contoso.com" }, { to: [] }]) {
        await expectError(await post(body), 400, /Validation failed/);
      }
      const notJson = new Request("http://localhost/api/x", { method: "POST", body: "{to:" });
      await expectError(await testSendRoute.POST(notJson, ctx({ id: job.id })), 400, /valid JSON/);
      expect(send).not.toHaveBeenCalled();

      expect((await json(await post({ to: ["a@contoso.com"] }))).data.recipients).toEqual(["a@contoso.com"]);
      for (const body of [undefined, {}]) {
        expect((await json(await post(body))).data.recipients).toEqual(["team@contoso.com"]);
      }
      expect(send.mock.calls.map(([m]) => m.to)).toEqual([["a@contoso.com"], ["team@contoso.com"], ["team@contoso.com"]]);
    } finally {
      send.mockRestore();
      settingsDao.update({ permissionStatus: before });
      alertsDao.delete(alert.id);
    }
  });
});

describe("run history", () => {
  test("an execution comes with its own logs", async () => {
    const job = newJob("History");
    const [mine, other] = [1, 2].map(() => executionsDao.create({ jobId: job.id, status: "success", startedAt: new Date().toISOString() }));
    logsDao.append(mine!.id, "info", "mine");
    logsDao.append(other!.id, "info", "other");
    const { data } = await json(await executionRoute.GET(req(), ctx({ id: mine!.id })));
    expect(data.execution.id).toBe(mine!.id);
    expect(data.logs.map((l: { message: string }) => l.message)).toEqual(["mine"]);
    expect((await executionRoute.GET(req(), ctx({ id: "nope" }))).status).toBe(404);
  });

  test("incidents are newest first and limited", async () => {
    const job = newJob("Incidents");
    const exec = executionsDao.create({ jobId: job.id, status: "failed", startedAt: new Date().toISOString() });
    for (const day of ["01", "03", "02"]) {
      alertIncidentsDao.open({ jobId: job.id, failureCount: 1, lastExecutionId: exec.id, openedAt: `2026-01-${day}T00:00:00.000Z` });
    }
    const get = async (q: string) => json(await incidentsRoute.GET(req("GET", undefined, `http://localhost/api/alerts/incidents${q}`)));
    const two = await get("?limit=2");
    expect(two.data.map((i: { openedAt: string }) => i.openedAt.slice(8, 10))).toEqual(["03", "02"]);
    expect(two.meta.total).toBe(2);
    expect((await get("?limit=-5")).data).toHaveLength(1);
    expect((await get("?limit=abc")).data).toHaveLength(3);
  });

  test("an automation run comes with its policy and logs, also after the policy is deleted", async () => {
    const policy = automationPoliciesDao.create({ name: "P", automationType: listAutomations()[0]!.id, mode: "audit", params: {}, scheduleType: "manual" });
    const run = automationRunsDao.create({ policyId: policy.id, mode: "audit", status: "success", startedAt: new Date().toISOString() });
    automationLogsDao.append(run.id, "info", "checked");
    automationPoliciesDao.delete(policy.id);
    const { data } = await json(await automationRunRoute.GET(req(), ctx({ runId: run.id })));
    expect(data).toMatchObject({ run: { id: run.id }, policy: { id: policy.id }, actions: [], logs: [{ message: "checked" }] });
    expect((await automationRunRoute.GET(req(), ctx({ runId: "nope" }))).status).toBe(404);
  });
});

describe("/api/agents", () => {
  test("GET returns the investigation with its runs, PUT edits it and DELETE removes it", async () => {
    const agent = agentsDao.create({ name: "Agent", instructions: "Look for risky users.", createdBy: "boss" });
    const run = agentRunsDao.start({ agentId: agent.id, trigger: "manual", triggeredBy: "boss", provider: "ollama", model: "m" });
    agentProposalsDao.create({ runId: run.id, agentId: agent.id, automationType: listAutomations()[0]!.id, params: {}, reason: "Because" });

    expect((await json(await agentRoute.GET(req(), ctx({ id: agent.id })))).data).toMatchObject({ agent: { id: agent.id }, runs: [{ id: run.id }] });
    const detail = await json(await agentRunDetailRoute.GET(req(), ctx({ runId: run.id })));
    expect(detail.data).toMatchObject({ run: { id: run.id }, agent: { name: "Agent" }, proposals: [{ reason: "Because" }] });

    const list = async (status: string) => json(await proposalsRoute.GET(req("GET", undefined, `http://localhost/api/agents/proposals?status=${status}`)));
    expect((await list("pending")).data).toMatchObject([{ agentName: "Agent", automationName: listAutomations()[0]!.name }]);
    expect((await list("approved")).data).toEqual([]);

    expect((await json(await agentRoute.PUT(req("PUT", { name: "Renamed" }), ctx({ id: agent.id })))).data.name).toBe("Renamed");
    expect((await agentRoute.PUT(req("PUT", { name: "" }), ctx({ id: agent.id }))).status).toBe(400);
    expect((await agentRoute.DELETE(req("DELETE"), ctx({ id: agent.id }))).status).toBe(200);
    expect(agentsDao.findById(agent.id)).toBeUndefined();
  });

  test("a run is refused while AI is off, and unknown ids are 404", async () => {
    const agent = agentsDao.create({ name: "Off", instructions: "x", createdBy: "boss" });
    await expectError(await agentRunRoute.POST(req("POST"), ctx({ id: agent.id })), 400, /turned off/);
    expect(agentRunsDao.forAgent(agent.id, 10)).toEqual([]);
    expect((await agentRunRoute.POST(req("POST"), ctx({ id: "nope" }))).status).toBe(404);
    expect((await agentRoute.GET(req(), ctx({ id: "nope" }))).status).toBe(404);
    expect((await agentRunDetailRoute.GET(req(), ctx({ runId: "nope" }))).status).toBe(404);
  });

  test("testing the AI model needs the notice to be accepted first", async () => {
    await expectError(await aiTestRoute.POST(), 400, /notice/);
  });
});

describe("setup and tenant connection", () => {
  const provider = (name: string) => ctx({ provider: name });

  test("a new install reports nothing connected", async () => {
    expect((await json(await setupStateRoute.GET())).data).toMatchObject({ deployed: false, hasMailSend: false, hasAlert: false });
    expect((await json(await mailScopeRoute.GET(req(), provider("microsoft365")))).data).toEqual({ scope: null, scopeError: null, recent: [] });
  });

  test("the connection test reports missing credentials, and the permission status follows it", async () => {
    const { data } = await json(await vaultTestRoute.POST());
    expect(data.ok).toBe(false);
    const status = await json(await permissionsRoute.GET());
    expect(status.data).toMatchObject({ status: "error", missing: [] });
    expect(status.data.lastCheck).toBeString();
  });

  test("the consent link needs saved IDs and returns to this Argus", async () => {
    const call = (name: string) => consentRoute.GET(req("GET", undefined, "http://argus.local/api/x"), provider(name));
    await expectError(await call("microsoft365"), 400, /Tenant ID and Client ID/);
    await expectError(await call("microsoft365-automation"), 400, /Tenant ID and Client ID/);
    vaultService.set("tenantId", "tenant-1");
    vaultService.set("clientId", "client-1");
    try {
      const url = new URL((await json(await call("microsoft365"))).data.url);
      expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/tenant-1/adminconsent");
      expect(url.searchParams.get("client_id")).toBe("client-1");
      expect(new URL(url.searchParams.get("redirect_uri")!).pathname).toBe("/settings/integrations");
    } finally {
      vaultService.remove("tenantId");
      vaultService.remove("clientId");
    }
  });

  test("unknown providers and deploy sessions are refused", async () => {
    expect((await consentRoute.GET(req(), provider("slack"))).status).toBe(400);
    expect((await grantRoute.POST(req("POST"), provider("slack"))).status).toBe(400);
    expect((await mailScopeRoute.GET(req(), provider("slack"))).status).toBe(400);
    expect((await deployPollRoute.GET(req(), ctx({ provider: "slack", sessionId: "s" }))).status).toBe(400);
    expect((await deployPollRoute.GET(req(), ctx({ provider: "microsoft365", sessionId: "nope" }))).status).toBe(404);
    expect((await deployPollRoute.GET(req(), ctx({ provider: "microsoft365-automation", sessionId: "nope" }))).status).toBe(404);
  });

  test("the protected accounts check validates its list before calling the tenant", async () => {
    const check = (entries: unknown) => protectedRoute.POST(req("POST", { entries }));
    expect((await check([{ kind: "user", value: "not-an-address" }])).status).toBe(400);
    const twice = { kind: "user", value: "a@contoso.com" };
    expect((await check([twice, twice])).status).toBe(400);
    expect((await json(await check([]))).data).toEqual({ results: [] });
  });

  test("provisioning refuses a parameter that has nothing to create", async () => {
    expect((await provisionRoute.POST(req("POST", {}))).status).toBe(400);
    await expectError(await provisionRoute.POST(req("POST", { automationType: "nope", paramKey: "x" })), 400, /Nothing to provision/);
  });
});

test("a drift baseline can't be approved without a snapshot, and unknown packs are 404", async () => {
  expect((await json(await snapshotRoute.GET(req(), ctx({ id: "identity-core" })))).data).toBeNull();
  await expectError(await baselineRoute.POST(req("POST"), ctx({ id: "identity-core" })), 400, /Take a snapshot first/);
  for (const res of [
    await snapshotRoute.GET(req(), ctx({ id: "nope" })),
    await snapshotRoute.POST(req("POST"), ctx({ id: "nope" })),
    await baselineRoute.POST(req("POST"), ctx({ id: "nope" })),
  ]) {
    expect(res.status).toBe(404);
  }
});

test("GET /api/v1/openapi.json describes this server", async () => {
  const spec = await (await openapiRoute.GET(req("GET", undefined, "http://argus.local/api/v1/openapi.json"))).json();
  expect(spec.openapi).toStartWith("3.1");
  expect(spec.servers[0].url).toStartWith("http://argus.local");
  expect(Object.keys(spec.paths).length).toBeGreaterThan(0);
});
