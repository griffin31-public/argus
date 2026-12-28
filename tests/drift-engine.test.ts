import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-engine-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d2".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { driftBaselinesDao, driftItemsDao, driftPacksDao } = await import("../src/db/dao/drift");
const { auditDao } = await import("../src/db/dao/audit");
const { integrationsDao } = await import("../src/db/dao/integrations");
const {
  acceptDriftIntoBaseline,
  approvePackBaseline,
  bootstrapPackBaseline,
  startFirstBaseline,
  clearSnapshotCacheForTests,
  getPackSnapshotStatus,
  monitorName,
  startPackSnapshot,
  stripIgnoredProperties,
  tcmSafeName,
  toggleDriftPack,
} = await import("../src/services/drift/baseline");
const { vaultService } = await import("../src/services/vault/vault");
const { appVaultKeys, DRIFT_APP } = await import("../src/services/graph/entra-apps");
const { syncPackTcmDrifts } = await import("../src/services/drift/sync");
const { getDriftOverview } = await import("../src/services/drift/overview");
const { isPackWatching, toJobsDriftState } = await import("../src/lib/drift-human");
const { GraphApiError } = await import("../src/lib/errors");

beforeAll(() => {
  runMigrations();
});
beforeEach(() => {
  clearSnapshotCacheForTests();
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("drift baseline & sync engine", () => {
  test("stripIgnoredProperties removes noisy timestamps case-insensitively", () => {
    const cleaned = stripIgnoredProperties(
      [
        {
          resourceType: "microsoft.entra.conditionalaccesspolicy",
          displayName: "CA1",
          properties: { State: "enabled", ModifiedDateTime: "2026-12-15", createdDateTime: "2026-01-01" },
        },
      ],
      [{ property: "ModifiedDateTime" }, { property: "CreatedDateTime" }],
    );
    expect(cleaned[0].properties).toEqual({ State: "enabled" });
  });

  test("snapshot start -> poll -> approve creates baseline v1, syncs TCM monitor, and deletes temp snapshot job", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const writer = {
      post: async (path: string, body: unknown) => {
        calls.push({ method: "POST", path, body });
        if (path.includes("createSnapshot")) return { id: "snap-1", status: "notStarted" };
        return { id: "mon-1", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" };
      },
      patch: async (path: string, body: unknown) => {
        calls.push({ method: "PATCH", path, body });
        return {};
      },
      delete: async (path: string) => {
        calls.push({ method: "DELETE", path });
      },
    };

    const started = await startPackSnapshot("identity-core", { writer });
    expect(started.jobId).toBe("snap-1");
    expect(started.status).toBe("notStarted");

    const polled = await getPackSnapshotStatus("identity-core", {
      tcm: {
        getOne: async (path) => {
          if (path.includes("configurationSnapshotJobs/snap-1")) {
            return {
              id: "snap-1",
              status: "succeeded",
              resourceLocation: "https://graph.microsoft.com/beta/admin/configurationManagement/configurationSnapshots('s1')",
            };
          }
          return {
            id: "s1",
            displayName: "Argus Identity core Snap",
            resources: [
              {
                displayName: "AADSecurityDefaults",
                resourceType: "microsoft.entra.securitydefaults",
                properties: { IsEnabled: true, ModifiedDateTime: "2026-12-15" },
              },
            ],
          };
        },
      },
    });
    expect(polled?.status).toBe("succeeded");
    expect(polled?.resourceCount).toBe(1);
    expect(polled?.groups).toHaveLength(1);

    const approved = await approvePackBaseline("identity-core", "admin", {
      deps: {
        writer,
        tcm: { transport: { get: async () => ({ value: [], latencyMs: 1 }) } },
      },
    });
    expect(approved.baseline.version).toBe(1);
    expect(approved.baseline.resources[0].properties).toEqual({ IsEnabled: true });
    expect(approved.monitorId).toBe("mon-1");
    expect(driftPacksDao.findById("identity-core")?.enabled).toBe(true);
    expect(calls.some((c) => c.method === "DELETE" && c.path.includes("configurationSnapshotJobs/snap-1"))).toBe(true);
    expect(auditDao.findLatest("drift.baseline_approved")).toBeTruthy();
  });

  test("syncPackTcmDrifts ingests TCM drifts with audit attribution and acceptDriftIntoBaseline creates v2 + patches monitor", async () => {
    const sync = (
      id: string,
      current: boolean,
      reportedAt: string | null = "2026-12-15T11:00:00Z",
      order?: "first" | "last",
    ) => syncPackTcmDrifts("identity-core", {
      transport: {
        get: async <T>() => ({
          value: [
            {
              id,
              monitorId: "mon-1",
              resourceType: "microsoft.entra.securitydefaults",
              baselineResourceDisplayName: "AADSecurityDefaults",
              firstReportedDateTime: reportedAt,
              status: "active",
              resourceInstanceIdentifier: { IsSingleInstance: "Yes" },
              driftedProperties: [
                ...(order === "first" ? [{ propertyName: "Description", desiredValue: "before", currentValue: "after" }] : []),
                { propertyName: "IsEnabled", desiredValue: !current, currentValue: current },
                ...(order === "last" ? [{ propertyName: "Description", desiredValue: "before", currentValue: "after" }] : []),
                { propertyName: "ModifiedDateTime", desiredValue: "a", currentValue: "b" },
              ],
            },
          ] as T[],
          latencyMs: 5,
        }),
        getOne: async <T>() => ({
          data: {
            value: [
              {
                id: "aud-1",
                activityDisplayName: "Update security defaults",
                activityDateTime: "2026-12-15T10:59:00Z",
                initiatedBy: { user: { userPrincipalName: "alice@contoso.com", ipAddress: "10.0.0.5" } },
                targetResources: [{ displayName: "Security Defaults" }],
              },
            ],
          } as T,
          latencyMs: 3,
        }),
      },
    });
    const syncRes = await sync("td-1", false);
    expect(syncRes.synced).toBe(1);
    await sync("td-1", false);
    await sync("td-1", false);

    const open = driftItemsDao.listOpen();
    expect(open).toHaveLength(1);
    expect(open[0].diffs).toEqual([{ property: "IsEnabled", expected: true, current: false }]);
    expect(open[0].label).toBe("suspicious");

    let patchedMonitor = false;
    const accepted = await acceptDriftIntoBaseline(open[0].id, "admin", {
      writer: {
        post: async () => ({}),
        patch: async () => {
          patchedMonitor = true;
          return {};
        },
        delete: async () => {},
      },
      tcm: {
        transport: {
          get: async <T>() => ({
            value: [{ id: "mon-1", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" }] as T[],
            latencyMs: 1,
          }),
        },
      },
    });
    expect(accepted.item.status).toBe("accepted");
    expect(accepted.baselineVersion).toBe(2);
    expect(patchedMonitor).toBe(true);
    expect(driftBaselinesDao.latest("identity-core")?.resources[0].properties).toEqual({ IsEnabled: false });

    // TCM can still return the accepted event while the monitor updates.
    await sync("td-1", false);
    expect(driftItemsDao.listOpen()).toHaveLength(0);
    await sync("td-1", false);
    expect(driftItemsDao.listOpen()).toHaveLength(0);
    await sync("td-1", true);
    expect(driftItemsDao.listOpen()[0]?.diffs).toEqual([{ property: "IsEnabled", expected: false, current: true }]);
    await sync("td-1", false);
    expect(driftItemsDao.listOpen()).toHaveLength(0);
    await sync("td-1", false, "2026-12-16T11:00:00Z");
    expect(driftItemsDao.listOpen()).toHaveLength(1);
    await sync("td-1", false);
    await sync("td-null", true, null, "first");
    driftItemsDao.triage(driftItemsDao.listOpen()[0].id, "accepted", "admin");
    await sync("td-null", true, null, "first");
    expect(driftItemsDao.listOpen()).toHaveLength(0);
    await sync("td-null", true, null, "last");
    expect(driftItemsDao.listOpen()).toHaveLength(0);
    await sync("td-2", true);
    const reopened = driftItemsDao.listOpen();
    expect(reopened).toHaveLength(1);
    expect(reopened[0].id).not.toBe(open[0].id);
    expect(reopened[0].diffs).toEqual([{ property: "IsEnabled", expected: false, current: true }]);
  });

  test("tcmSafeName keeps suffix intact within 32 chars and startPackSnapshot uses distinct names", async () => {
    const longName = tcmSafeName({ id: "long", name: "Very Long Workload Security Pack Name" }, "a1b2c3");
    expect(longName.length).toBeLessThanOrEqual(32);
    expect(longName.endsWith(" a1b2c3")).toBe(true);
    expect(longName).toMatch(/^[A-Za-z0-9 ]{8,32}$/);
    expect(tcmSafeName({ id: "identity-core", name: "Identity core" })).toBe("Argus Identity core");
    expect(tcmSafeName({ id: "identity-core", name: "Identity core" }, "Base")).toBe("Argus Identity core Base");

    const seenNames: string[] = [];
    const writer = {
      post: async (_path: string, body: unknown) => {
        const payload = body as { displayName: string };
        seenNames.push(payload.displayName);
        return { id: `snap-${seenNames.length}`, status: "notStarted" };
      },
      patch: async () => ({}),
      delete: async () => {},
    };

    await startPackSnapshot("identity-core", { writer });
    await startPackSnapshot("identity-core", { writer });
    expect(seenNames).toHaveLength(2);
    expect(seenNames[0]).toMatch(/^[A-Za-z0-9 ]{8,32}$/);
    expect(seenNames[1]).toMatch(/^[A-Za-z0-9 ]{8,32}$/);
    expect(seenNames[0]).not.toBe(seenNames[1]);
  });

  test("bootstrapPackBaseline starts auto-approve snapshot when empty and resumes without rescan when baselined", async () => {
    // 1. Existing baseline -> immediately active without starting a new snapshot
    let postCalls = 0;
    const activeRes = await bootstrapPackBaseline("identity-core", "admin", {
      writer: {
        post: async () => {
          postCalls++;
          return {};
        },
        patch: async () => ({}),
        delete: async () => {},
      },
    });
    expect(activeRes.status).toBe("active");
    expect(activeRes.baselineVersion).toBe(2);
    expect(postCalls).toBe(0);

    // 2. Fresh pack with no baseline -> starts snapshot with autoApprove and auto-approves on completion
    getRawDb().run("DELETE FROM drift_baselines WHERE pack_id = 'identity-core'");
    getRawDb().run("DELETE FROM drift_packs WHERE id = 'identity-core'");
    const writer = {
      post: async (path: string) => {
        if (path.includes("createSnapshot")) return { id: "snap-auto", status: "notStarted" };
        return { id: "mon-auto", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" };
      },
      patch: async () => ({}),
      delete: async () => {},
    };
    const tcm = {
      transport: {
        get: async <T>() => ({ value: [] as T[], latencyMs: 1 }),
      },
      getOne: async (path: string) => {
        if (path.includes("snap-auto") && !path.includes("$value")) {
          return {
            id: "snap-auto",
            status: "succeeded",
            resourceLocation: "https://graph.microsoft.com/v1.0/admin/configurationManagement/configurationSnapshotJobs('snap-auto')/$value",
          };
        }
        return {
          displayName: "Argus Identity core Snap",
          resources: [
            {
              resourceType: "microsoft.entra.securitydefaults",
              displayName: "AADSecurityDefaults",
              properties: { IsEnabled: true },
            },
          ],
        };
      },
    };

    const boot = await bootstrapPackBaseline("identity-core", "initial-setup", { writer, tcm });
    expect(boot.status).toBe("bootstrapping");
    expect(boot.snapshot?.autoApprove).toBe(true);
    expect(driftPacksDao.findById("identity-core")?.enabled).toBe(true);

    const status = await getPackSnapshotStatus("identity-core", {
      writer,
      tcm,
      captureCheckResources: async () => [],
    });
    expect(status?.status).toBe("approved");
    expect(driftBaselinesDao.latest("identity-core")?.version).toBe(1);
    expect(driftPacksDao.findById("identity-core")?.monitorId).toBe("mon-auto");
  });

  test("an app update leaves a paused identity pack paused", async () => {
    expect(driftBaselinesDao.latest("identity-core")).toBeTruthy();
    getRawDb().run("UPDATE drift_packs SET enabled = 0 WHERE id = 'identity-core'");
    await startFirstBaseline();
    expect(driftPacksDao.findById("identity-core")?.enabled).toBe(false);
    getRawDb().run("UPDATE drift_packs SET enabled = 1 WHERE id = 'identity-core'");
  });

  test("a pack that needs Compliance Administrator won't turn on until an admin grants it", async () => {
    getRawDb().run("DELETE FROM audit WHERE action IN ('drift_one_click_deploy', 'drift_cert_upgrade')");
    const view = (await getDriftOverview()).packs.find((p) => p.id === "purview-retention");
    expect(view?.utcmRole).toEqual({ name: "Compliance Administrator", granted: false, grantedAt: null });
    await expect(bootstrapPackBaseline("purview-retention", "admin")).rejects.toThrow("Compliance Administrator");
    expect(driftPacksDao.findById("purview-retention")?.enabled ?? false).toBe(false);

    auditDao.record({
      action: "drift_cert_upgrade",
      provider: "microsoft365-drift",
      outcome: "success",
      detail: { companionSp: { rolesAssigned: ["Exchange.ManageAsApp", "Global Reader", "Security Reader", "Compliance Administrator"] } },
    });
    expect((await getDriftOverview()).packs.find((p) => p.id === "purview-retention")?.utcmRole?.granted).toBe(true);
  });

  test("bootstrapPackBaseline keeps enabled false on createSnapshot failure and async snapshot failures revert cleanly", async () => {
    getRawDb().run("DELETE FROM drift_baselines WHERE pack_id = 'defender-purview-compliance'");
    getRawDb().run("DELETE FROM drift_packs WHERE id = 'defender-purview-compliance'");
    getRawDb().run("DELETE FROM drift_baselines WHERE pack_id = 'teams-governance'");
    getRawDb().run("DELETE FROM drift_packs WHERE id = 'teams-governance'");
    getRawDb().run("DELETE FROM audit WHERE action = 'drift.snapshot_failed'");

    const failingWriter = {
      post: async () => {
        throw new Error("Tenant does not have a valid Purview compliance license");
      },
      patch: async () => ({}),
      delete: async () => {},
    };

    let caught = "";
    try {
      await bootstrapPackBaseline("defender-purview-compliance", "admin", { writer: failingWriter });
    } catch (e) {
      caught = e instanceof Error ? e.message : String(e);
    }
    expect(caught).toContain("license");
    expect(driftPacksDao.findById("defender-purview-compliance")?.enabled).toBe(false);
    // A license failure is not a permission problem: the integration status stays as it was.
    expect(integrationsDao.findByProvider("microsoft365-drift")?.status).not.toBe("error");

    const overviewAfterSyncFail = await getDriftOverview();
    const purviewView = overviewAfterSyncFail.packs.find((p) => p.id === "defender-purview-compliance");
    expect(purviewView?.enabled).toBe(false);
    expect(purviewView?.lastError?.reason).toBe("license");

    // Async failure path: snapshot starts ok (enabled temporarily while learning), then fails with Access Denied
    const teamsWriter = {
      post: async () => ({ id: "snap-teams-fail", status: "notStarted" }),
      patch: async () => ({}),
      delete: async () => {},
    };
    const bootTeams = await bootstrapPackBaseline("teams-governance", "admin", { writer: teamsWriter });
    expect(bootTeams.status).toBe("bootstrapping");
    expect(driftPacksDao.findById("teams-governance")?.enabled).toBe(true);

    const polled = await getPackSnapshotStatus("teams-governance", {
      tcm: {
        getOne: async () => ({
          id: "snap-teams-fail",
          status: "failed",
          completedDateTime: "2026-12-15T15:00:00Z",
          errorDetails: ['microsoft.teams.meetingpolicy: {"code":"Forbidden","message":"Access Denied."}'],
        }),
      },
    });
    expect(polled?.status).toBe("failed");
    expect(polled?.failure?.reason).toBe("role");
    expect(driftPacksDao.findById("teams-governance")?.enabled).toBe(false);
    // A permission/role failure must not leave the Drift integration looking healthy.
    const driftRow = integrationsDao.findByProvider("microsoft365-drift");
    expect(driftRow?.status).toBe("error");
    expect(driftRow?.errorMessage).toContain("Teams");

    const overviewAfterAsyncFail = await getDriftOverview();
    const teamsView = overviewAfterAsyncFail.packs.find((p) => p.id === "teams-governance");
    expect(teamsView?.lastError?.badge).toBe("Needs tenant role");
    expect(teamsView?.lastError?.action).toContain("Teams Reader");

    // Approving a baseline later clears lastError from overview
    await approvePackBaseline("teams-governance", "admin", {
      resources: [
        {
          resourceType: "microsoft.teams.meetingpolicy",
          displayName: "Global",
          properties: { AllowAnonymousUsersToJoinMeeting: false },
        },
      ],
      deps: {
        writer: {
          post: async () => ({ id: "mon-teams", displayName: "Argus Teams governance", mode: "monitorOnly", status: "active" }),
          patch: async () => ({}),
          delete: async () => {},
        },
        tcm: { transport: { get: async <T>() => ({ value: [] as T[], latencyMs: 1 }) } },
      },
    });
    const overviewAfterSuccess = await getDriftOverview();
    expect(overviewAfterSuccess.packs.find((p) => p.id === "teams-governance")?.lastError).toBeNull();
  });
});

describe("two Argus installs in one tenant", () => {
  const PACK = "identity-core";
  const driftClientId = appVaultKeys(DRIFT_APP).clientId;
  const resources = [
    { resourceType: "microsoft.entra.securitydefaults", displayName: "AADSecurityDefaults", properties: { IsEnabled: true } },
  ];
  type Monitor = { id: string; displayName: string; mode: string; status: string };
  let tenant: Monitor[] = [];
  let writes: string[] = [];
  const deps = {
    tcm: { transport: { get: async <T>() => ({ value: tenant as T[], latencyMs: 1 }) } },
    writer: {
      post: async (_path: string, body: unknown) => {
        const m = { id: `mon-${tenant.length + 1}`, displayName: (body as Monitor).displayName, mode: "monitorOnly", status: "active" };
        tenant.push(m);
        writes.push(`create ${m.id}`);
        return m;
      },
      patch: async (path: string, body: unknown) => {
        const id = path.split("/").pop()!;
        Object.assign(tenant.find((m) => m.id === id)!, { displayName: (body as Monitor).displayName });
        writes.push(`update ${id}`);
        return {};
      },
      delete: async () => {},
    },
  };
  const approve = async () => (await approvePackBaseline(PACK, "admin", { resources, deps })).monitorId;
  /** The state of an install that never turned this pack on. */
  const forget = () => {
    getRawDb().run("DELETE FROM drift_baselines WHERE pack_id = 'identity-core'");
    getRawDb().run("DELETE FROM drift_packs WHERE id = 'identity-core'");
  };

  beforeEach(() => {
    forget();
    tenant = [];
    writes = [];
    vaultService.set(driftClientId, "11111111-1111-4111-8111-111111111111");
  });
  afterAll(() => vaultService.remove(driftClientId));

  test("a second install creates its own monitor and leaves the others alone", async () => {
    // One from v0.9.2 or older (no suffix), one from this version.
    tenant = [{ id: "mon-old", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" }];
    const first = await approve();
    forget();
    vaultService.set(driftClientId, "22222222-2222-4222-8222-222222222222");
    const second = await approve();
    expect(new Set(["mon-old", first, second]).size).toBe(3);
    expect(writes).toEqual([`create ${first}`, `create ${second}`]);
  });

  test("an updated or restored install keeps the monitor it saved, whatever its name", async () => {
    tenant = [{ id: "mon-old", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" }];
    driftPacksDao.upsert(PACK, { enabled: true, monitorId: "mon-old" });
    expect(await approve()).toBe("mon-old");
    expect(await approve()).toBe("mon-old");
    expect(writes).toEqual(["update mon-old", "update mon-old"]);
  });

  test("a create that reached Microsoft but was not saved is picked up again", async () => {
    const id = await approve();
    forget();
    expect(await approve()).toBe(id);
    expect(tenant).toHaveLength(1);
  });

  test("when a shared monitor is deleted, each install gets its own", async () => {
    driftPacksDao.upsert(PACK, { enabled: true, monitorId: "mon-shared" });
    const first = await approve();
    forget();
    vaultService.set(driftClientId, "22222222-2222-4222-8222-222222222222");
    driftPacksDao.upsert(PACK, { enabled: true, monitorId: "mon-shared" });
    expect(await approve()).not.toBe(first);
    expect(tenant).toHaveLength(2);
  });

  test("the name fits Microsoft's rules for every shipped pack", async () => {
    const { loadDriftPacks } = await import("../src/plugins/yaml-drift-packs");
    const names = loadDriftPacks().entries.map((e) => monitorName(e.pack));
    for (const n of names) expect(n).toMatch(/^[A-Za-z0-9 ]{8,32}$/);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("a monitor Microsoft refuses, and two checks at once", () => {
  const PACK = "identity-core";
  const LIMIT =
    "Bad request (400) on /admin/configurationManagement/configurationMonitors. Daily resource limit of 800 would be exceeded. " +
    "Current usage: 784.00, Requested additional: 640.00. It may need advanced query parameters or isn't supported on your tenant.";
  type Monitor = { id: string; displayName: string; mode: string; status: string };
  let tenant: Monitor[] = [];
  let calls: string[] = [];
  let refuse: InstanceType<typeof GraphApiError> | null = null;
  const pause = () => new Promise((r) => setTimeout(r, 5));
  const deps = {
    captureCheckResources: async () => [],
    tcm: {
      transport: {
        get: async <T>() => {
          await pause();
          return { value: tenant.map((m) => ({ ...m })) as T[], latencyMs: 1 };
        },
      },
      getOne: async (path: string) => {
        await pause();
        return path.includes("snap-x") && !path.includes("$value")
          ? { id: "snap-x", status: "succeeded", resourceLocation: "https://graph.microsoft.com/v1.0/admin/configurationManagement/configurationSnapshotJobs('snap-x')/$value" }
          : {
              displayName: "Argus Identity core Snap",
              resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "SD", properties: { IsEnabled: true } }],
            };
      },
    },
    writer: {
      post: async (path: string, body: unknown) => {
        await pause();
        if (path.includes("createSnapshot")) return { id: "snap-x", status: "notStarted" };
        if (refuse) throw refuse;
        const m = { id: `mon-${tenant.length + 1}`, displayName: (body as Monitor).displayName, mode: "monitorOnly", status: "active" };
        tenant.push(m);
        calls.push(`create ${m.id}`);
        return m;
      },
      patch: async (path: string, body: unknown) => {
        await pause();
        if (refuse) throw refuse;
        const m = tenant.find((x) => x.id === path.split("/").pop());
        if (!m) throw new GraphApiError("Not found", { graphStatus: 404 });
        Object.assign(m, { status: (body as Monitor).status });
        calls.push(`${(body as Monitor).status} ${m.id}`);
        return {};
      },
      delete: async () => {},
    },
  };
  const view = async () => (await getDriftOverview("all")).packs.find((p) => p.id === PACK)!;
  const row = () => driftPacksDao.findById(PACK);

  beforeEach(() => {
    getRawDb().run("DELETE FROM drift_baselines WHERE pack_id = 'identity-core'");
    getRawDb().run("DELETE FROM drift_packs WHERE id = 'identity-core'");
    getRawDb().run("DELETE FROM audit WHERE action LIKE 'drift.%'");
    tenant = [];
    calls = [];
    refuse = null;
  });

  test("two status checks at the same moment make one baseline and one monitor", async () => {
    await bootstrapPackBaseline(PACK, "admin", deps);
    const both = await Promise.all([getPackSnapshotStatus(PACK, deps), getPackSnapshotStatus(PACK, deps)]);
    expect(both.map((s) => s?.status)).toEqual(["approved", "approved"]);
    expect(tenant).toHaveLength(1);
    expect(driftBaselinesDao.listByPack(PACK)).toHaveLength(1);
    expect(row()?.monitorId).toBe("mon-1");
  });

  test("the overview that finishes a first snapshot already shows the pack as active", async () => {
    await bootstrapPackBaseline(PACK, "admin", deps);
    // The overview joins this check, which approves the starting settings.
    const check = getPackSnapshotStatus(PACK, deps);
    const pack = await view();
    expect((await check)?.status).toBe("approved");
    expect(pack.snapshot?.status).toBe("approved");
    expect(pack.baseline?.version).toBe(1);
    expect(pack.monitorId).toBe("mon-1");
    expect(isPackWatching(pack)).toBe(true);
    expect(pack.lastError).toBeNull();
  });

  test("starting settings that another process saved first aren't saved again", async () => {
    await bootstrapPackBaseline(PACK, "admin", deps);
    driftBaselinesDao.createNext({ packId: PACK, approvedBy: "worker", resources: [] });
    expect((await getPackSnapshotStatus(PACK, deps))?.status).toBe("approved");
    expect(driftBaselinesDao.listByPack(PACK)).toHaveLength(1);
    expect(tenant).toHaveLength(0);
  });

  test("a refused first monitor is shown as not monitored, and trying again creates it from the same baseline", async () => {
    refuse = new GraphApiError(LIMIT, { graphStatus: 400 });
    await bootstrapPackBaseline(PACK, "admin", deps);
    await getPackSnapshotStatus(PACK, deps);

    let pack = await view();
    expect(pack.enabled).toBe(true);
    expect(pack.baseline?.version).toBe(1);
    expect(pack.missingMonitor).toBe(true);
    expect(isPackWatching(pack)).toBe(false);
    expect(pack.lastError?.reason).toBe("limit");
    expect(pack.lastError?.action).toContain("up to 800 settings a day in this tenant. 784 are in use, and this pack needs 640 more.");

    // Still after a restart, when only the database is left.
    clearSnapshotCacheForTests();
    pack = await view();
    expect(pack.missingMonitor).toBe(true);
    expect(pack.lastError?.reason).toBe("limit");

    await expect(bootstrapPackBaseline(PACK, "admin", deps)).rejects.toThrow("daily limit");
    expect((await view()).missingMonitor).toBe(true);

    refuse = null;
    await pause();
    await Promise.all([toggleDriftPack(PACK, true, "admin", deps), toggleDriftPack(PACK, true, "admin", deps)]);
    expect(calls).toEqual(["create mon-1"]);
    pack = await view();
    expect(isPackWatching(pack)).toBe(true);
    expect(pack.lastError).toBeNull();
    expect(driftBaselinesDao.listByPack(PACK)).toHaveLength(1);
  });

  test("a refused resume leaves the pack paused, and a deleted monitor is created again", async () => {
    await approvePackBaseline(PACK, "admin", {
      resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "SD", properties: { IsEnabled: true } }],
      deps,
    });
    await toggleDriftPack(PACK, false, "admin", deps);
    refuse = new GraphApiError(LIMIT, { graphStatus: 400 });
    await expect(toggleDriftPack(PACK, true, "admin", deps)).rejects.toThrow("daily limit");
    expect(row()?.enabled).toBe(false);
    expect(row()?.monitorId).toBe("mon-1");

    refuse = null;
    await toggleDriftPack(PACK, true, "admin", deps);
    expect(calls).toEqual(["create mon-1", "inactive mon-1", "active mon-1"]);

    tenant = [{ id: "mon-other", displayName: "Argus Identity core", mode: "monitorOnly", status: "active" }];
    await toggleDriftPack(PACK, true, "admin", deps);
    expect(row()?.monitorId).toBe("mon-2");
  });

  test("a refusal saved by an older version gets today's text", async () => {
    driftBaselinesDao.createNext({
      packId: PACK,
      approvedBy: "admin",
      approvedAt: "2026-12-17T09:09:49.022Z",
      resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "SD", properties: { IsEnabled: true } }],
    });
    driftPacksDao.upsert(PACK, { enabled: true });
    auditDao.record({
      action: "drift.snapshot_failed",
      provider: "microsoft365-drift",
      outcome: "error",
      detail: { packId: PACK, reason: "error", badge: "Setup failed", summary: "Could not read Entra ID settings from Microsoft.", action: LIMIT, technical: LIMIT },
    });
    const pack = await view();
    expect(pack.lastError?.badge).toBe("Daily limit reached");
    expect(toJobsDriftState(await getDriftOverview("all")).packs.filter(isPackWatching)).not.toContainEqual(pack);
  });

  test("a pack with only Argus's own checks needs no Microsoft monitor", async () => {
    driftBaselinesDao.createNext({
      packId: PACK,
      approvedBy: "admin",
      resources: [{ resourceType: "argus.check.privileged-role-holders", displayName: "Global Administrator", properties: { holders: [] } }],
    });
    await toggleDriftPack(PACK, true, "admin", deps);
    expect(isPackWatching(await view())).toBe(true);
    expect(calls).toEqual([]);
  });
});
