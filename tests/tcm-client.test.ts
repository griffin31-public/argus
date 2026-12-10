import { describe, test, expect } from "bun:test";
import {
  createMonitor,
  createSnapshot,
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
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const writer: TcmWriter = {
    async post(path, body) {
      calls.push({ method: "POST", path, body });
      return response;
    },
    async patch(path, body) {
      calls.push({ method: "PATCH", path, body });
      return undefined;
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
        return { id: "j 1", status: "succeeded", resourceLocation: "https://graph.microsoft.com/x" };
      },
    });
    expect(job.status).toBe("succeeded");
    expect(paths[0]).toStartWith("/admin/configurationManagement/configurationSnapshotJobs/j%201?$select=");
  });
});

describe("TCM writes (fakes only)", () => {
  const baseline = {
    displayName: "Identity core",
    resources: [{ displayName: "Security defaults", resourceType: "microsoft.entra.securitydefaults", properties: { IsEnabled: true } }],
  };

  test("create monitor posts the baseline", async () => {
    const f = fakeWriter({ id: "m1", displayName: "Argus identity core", mode: "monitorOnly", status: "active" });
    const m = await createMonitor({ displayName: "Argus identity core", baseline }, f.writer);
    expect(m.id).toBe("m1");
    expect(f.calls[0]).toMatchObject({ method: "POST", path: "/admin/configurationManagement/configurationMonitors" });
  });

  test("create monitor refuses an empty baseline before calling Graph", async () => {
    const f = fakeWriter({});
    await expect(createMonitor({ displayName: "Argus identity core", baseline: { ...baseline, resources: [] } }, f.writer)).rejects.toThrow();
    expect(f.calls).toEqual([]);
  });

  test("update monitor patches by id", async () => {
    const f = fakeWriter(undefined);
    await updateMonitor("m/1", { description: "new" }, f.writer);
    expect(f.calls[0]).toEqual({ method: "PATCH", path: "/admin/configurationManagement/configurationMonitors/m%2F1", body: { description: "new" } });
  });

  test("create snapshot checks resource types", async () => {
    const f = fakeWriter({ id: "j1", status: "notStarted" });
    const job = await createSnapshot({ displayName: "Argus baseline", resources: ["microsoft.entra.securitydefaults"] }, f.writer);
    expect(job.status).toBe("notStarted");
    expect(f.calls[0].path).toBe("/admin/configurationManagement/configurationSnapshots/createSnapshot");
    await expect(createSnapshot({ displayName: "x", resources: ["SecurityDefaults"] }, f.writer)).rejects.toThrow();
  });
});
