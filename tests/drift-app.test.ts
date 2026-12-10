import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-app-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d4".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { driftApp, driftScopesFor, requiredDriftScopes } = await import("../src/services/graph/drift-client");
const { dedicatedApp, DEDICATED_APPS } = await import("../src/services/graph/dedicated-apps");
const { appVaultKeys, DRIFT_APP } = await import("../src/services/graph/entra-apps");
const { dedicatedConsentPath, M365_INTEGRATIONS } = await import("../src/lib/integration-settings");
const tcm = await import("../src/services/graph/tcm");

beforeAll(() => runMigrations());
afterAll(() => {
  driftApp.setGraphClientForTests(null);
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("drift app profile", () => {
  test("is its own dedicated app with drift_ vault keys", () => {
    expect(dedicatedApp("microsoft365-drift")).toBe(driftApp);
    expect(DEDICATED_APPS).toContain(driftApp);
    expect(appVaultKeys(DRIFT_APP).clientId).toBe("drift_clientId");
    expect(M365_INTEGRATIONS.find((i) => i.provider === "microsoft365-drift")?.href).toBe("/settings/integrations/drift");
    expect(dedicatedConsentPath("microsoft365-drift")).toBe("/settings/integrations/drift");
    expect(dedicatedConsentPath("toString")).toBeNull();
  });
});

describe("drift permissions", () => {
  test("come from the watches, with one write scope only", () => {
    expect(driftScopesFor([{ watch: [{ tcm: "microsoft.entra.securitydefaults", newItems: false }] }])).toEqual([
      "AuditLog.Read.All",
      "ConfigurationMonitoring.ReadWrite.All",
    ]);
    expect(driftScopesFor([{ watch: [{ check: "privileged-role-holders", roles: ["Global Administrator"], include: ["active"] }] }])).toEqual([
      "AuditLog.Read.All",
      "RoleManagement.Read.Directory",
    ]);
  });

  test("the shipped packs need exactly these", async () => {
    const scopes = await requiredDriftScopes();
    expect(scopes).toEqual([
      "AuditLog.Read.All",
      "ConfigurationMonitoring.ReadWrite.All",
      "GroupMember.Read.All",
      "Policy.Read.All",
      "RoleManagement.Read.Directory",
    ]);
    expect(scopes.filter((s) => /\.(ReadWrite|Manage|Send)(\.|$)/u.test(s))).toEqual(["ConfigurationMonitoring.ReadWrite.All"]);
  });
});

describe("TCM calls use the drift app", () => {
  test("reads and writes go through the drift app's Graph client", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const api = (path: string) => {
      const req = {
        version: () => req,
        middlewareOptions: () => req,
        get: async () => {
          calls.push({ method: "GET", path });
          return path.includes("configurationMonitors")
            ? { value: [{ id: "m1", displayName: "Argus identity core", mode: "monitorOnly", status: "active" }] }
            : { id: "j1", status: "running" };
        },
        post: async () => {
          calls.push({ method: "POST", path });
          return { id: "j2", status: "notStarted" };
        },
      };
      return req;
    };
    driftApp.setGraphClientForTests({ api });

    expect((await tcm.listMonitors())[0].id).toBe("m1");
    expect((await tcm.getSnapshotJob("j1")).status).toBe("running");
    expect((await tcm.createSnapshot({ displayName: "Argus identity core", resources: ["microsoft.entra.securitydefaults"] })).id).toBe("j2");
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "POST"]);
    expect(calls[2].path).toBe("/admin/configurationManagement/configurationSnapshots/createSnapshot");
  });
});
