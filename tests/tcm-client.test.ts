import { describe, test, expect } from "bun:test";
import {
  createMonitor,
  createSnapshot,
  deleteMonitor,
  deleteSnapshotJob,
  ensureMonitor,
  fetchSnapshotBaseline,
  getSnapshotJob,
  listDrifts,
  listMonitoringResults,
  listMonitors,
  updateMonitor,
  type TcmWriter,
} from "../src/services/graph/tcm";

function fakeTransport(value: unknown[]) {
  const paths: string[] = [];
  return {
    paths,
    transport: {
      async get<T>(path: string) {
        paths.push(path);
        return { value: value as T[], latencyMs: 0 };
      },
    },
  };
}

function fakeWriter(response: unknown) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const writer: TcmWriter = {
    async post(path, body) {
      calls.push({ method: "POST", path, body });
      return response;
    },
    async patch(path, body) {
      calls.push({ method: "PATCH", path, body });
      return undefined;
    },
    async delete(path) {
      calls.push({ method: "DELETE", path });
    },
  };
  return { calls, writer };
}

describe("TCM reads", () => {
  test("lists monitors", async () => {
    const f = fakeTransport([{ id: "m1", displayName: "Identity core", mode: "monitorOnly", status: "active", monitorRunFrequencyInHours: 6 }]);
    const monitors = await listMonitors(f);
    expect(monitors[0].id).toBe("m1");
    expect(f.paths).toEqual(["/admin/configurationManagement/configurationMonitors"]);
  });

  test("filters results by monitor and escapes the id", async () => {
    const f = fakeTransport([{ id: "r1", monitorId: "m'1", runStatus: "successful", driftsCount: 2 }]);
    await listMonitoringResults({ monitorId: "m'1" }, f);
    expect(f.paths[0]).toBe("/admin/configurationManagement/configurationMonitoringResults?$filter=monitorId eq 'm''1'");
  });

  test("selects drifted properties and parses them", async () => {
    const f = fakeTransport([
      {
        id: "d1",
        monitorId: "m1",
        resourceType: "microsoft.entra.securitydefaults",
        baselineResourceDisplayName: "Security defaults",
        status: "active",
        resourceInstanceIdentifier: { Id: "00000000-0000-0000-0000-000000000000" },
        driftedProperties: [{ propertyName: "IsEnabled", currentValue: false, desiredValue: true }],
      },
    ]);
    const [d] = await listDrifts({}, f);
    expect(f.paths[0]).toContain("$select=");
    expect(f.paths[0]).toContain("driftedProperties");
    expect(f.paths[0]).toContain("resourceInstanceIdentifier");
    expect(d.driftedProperties?.[0]).toMatchObject({ propertyName: "IsEnabled", currentValue: false, desiredValue: true });
  });

  test("rejects an unexpected shape instead of passing it on", async () => {
    await expect(listDrifts({}, fakeTransport([{ id: "d1" }]))).rejects.toThrow("Unexpected drift");
  });

  test("gets one snapshot job", async () => {
    const paths: string[] = [];
    const job = await getSnapshotJob("j 1", {
      getOne: async (p) => {
        paths.push(p);
        return { id: "j 1", status: "succeeded", resourceLocation: "https://graph.microsoft.com/v1.0/admin/configurationManagement/configurationSnapshots('s1')" };
      },
    });
    expect(job.status).toBe("succeeded");
    expect(paths[0]).toStartWith("/admin/configurationManagement/configurationSnapshotJobs/j%201?$select=");
  });

  test("fetches a snapshot baseline only from graph.microsoft.com", async () => {
    const paths: string[] = [];
    const snap = await fetchSnapshotBaseline(
      "https://graph.microsoft.com/v1.0/admin/configurationManagement/configurationSnapshots('s1')",
      {
        getOne: async (p) => {
          paths.push(p);
          return {
            id: "s1",
            displayName: "Argus baseline",
            resources: [{ displayName: "Security defaults", resourceType: "microsoft.entra.securitydefaults", properties: { IsEnabled: true } }],
          };
        },
      },
    );
    expect(paths).toEqual(["/admin/configurationManagement/configurationSnapshots('s1')"]);
    expect(snap.resources).toHaveLength(1);

    await expect(
      fetchSnapshotBaseline("https://evil.example.com/v1.0/admin/configurationManagement/configurationSnapshots('s1')", {
        getOne: async () => ({}),
      }),
    ).rejects.toThrow("https://graph.microsoft.com/");
  });
});

describe("TCM writes (fakes only)", () => {
  const baseline = {
    displayName: "Identity core",
    resources: [{ displayName: "Security defaults", resourceType: "microsoft.entra.securitydefaults", properties: { IsEnabled: true } }],
  };

  test("create monitor posts the baseline and enforces TCM displayName rules", async () => {
    const f = fakeWriter({ id: "m1", displayName: "Argus identity core", mode: "monitorOnly", status: "active" });
    const m = await createMonitor({ displayName: "Argus identity core", baseline }, f.writer);
    expect(m.id).toBe("m1");
    expect(f.calls[0]).toMatchObject({ method: "POST", path: "/admin/configurationManagement/configurationMonitors" });

    // Hyphens / punctuation or < 8 chars are rejected before hitting Graph.
    await expect(createMonitor({ displayName: "bad-name!", baseline }, f.writer)).rejects.toThrow("displayName");
    await expect(createMonitor({ displayName: "short", baseline }, f.writer)).rejects.toThrow("displayName");
  });

  test("create monitor refuses an empty baseline before calling Graph", async () => {
    const f = fakeWriter({});
    await expect(createMonitor({ displayName: "Argus identity core", baseline: { ...baseline, resources: [] } }, f.writer)).rejects.toThrow();
    expect(f.calls).toEqual([]);
  });

  test("update monitor patches description or status, and delete removes monitors and snapshot jobs", async () => {
    const f = fakeWriter(undefined);
    await updateMonitor("m/1", { description: "new", status: "inactive" }, f.writer);
    await deleteMonitor("m/1", f.writer);
    await deleteSnapshotJob("j/1", f.writer);
    expect(f.calls).toEqual([
      { method: "PATCH", path: "/admin/configurationManagement/configurationMonitors/m%2F1", body: { description: "new", status: "inactive" } },
      { method: "DELETE", path: "/admin/configurationManagement/configurationMonitors/m%2F1" },
      { method: "DELETE", path: "/admin/configurationManagement/configurationSnapshotJobs/j%2F1" },
    ]);
  });

  test("ensureMonitor updates an existing monitor by id or displayName instead of creating a duplicate", async () => {
    const existing = fakeTransport([{ id: "m-existing", displayName: "Argus identity core", mode: "monitorOnly", status: "inactive" }]);
    const w1 = fakeWriter({});
    const reused = await ensureMonitor({ displayName: "Argus identity core", baseline }, { writer: w1.writer, deps: existing });
    expect(reused).toEqual({ id: "m-existing", created: false });
    expect(w1.calls[0]).toMatchObject({ method: "PATCH", path: "/admin/configurationManagement/configurationMonitors/m-existing" });

    const empty = fakeTransport([]);
    const w2 = fakeWriter({ id: "m-new", displayName: "Argus identity core", mode: "monitorOnly", status: "active" });
    const created = await ensureMonitor({ displayName: "Argus identity core", baseline }, { writer: w2.writer, deps: empty });
    expect(created).toEqual({ id: "m-new", created: true });
    expect(w2.calls[0]).toMatchObject({ method: "POST", path: "/admin/configurationManagement/configurationMonitors" });
  });

  test("create snapshot checks displayName and resource types", async () => {
    const f = fakeWriter({ id: "j1", status: "notStarted" });
    const job = await createSnapshot({ displayName: "Argus baseline", resources: ["microsoft.entra.securitydefaults"] }, f.writer);
    expect(job.status).toBe("notStarted");
    expect(f.calls[0].path).toBe("/admin/configurationManagement/configurationSnapshots/createSnapshot");
    await expect(createSnapshot({ displayName: "Argus baseline", resources: ["SecurityDefaults"] }, f.writer)).rejects.toThrow();
    await expect(createSnapshot({ displayName: "x", resources: ["microsoft.entra.securitydefaults"] }, f.writer)).rejects.toThrow("displayName");
  });
});
