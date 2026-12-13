import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-caps-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { settingsDao } = await import("../src/db/dao/settings");
const { integrationsDao } = await import("../src/db/dao/integrations");
const caps = await import("../src/services/graph/capabilities");
const { requiredScopes, testConnection } = await import("../src/services/graph/connection-test");
const { deployScopes } = await import("../src/services/graph/provisioner");
const capsRoute = await import("../src/app/api/integrations/[provider]/capabilities/route");
const permsRoute = await import("../src/app/api/integrations/[provider]/required-permissions/route");
const mailboxesRoute = await import("../src/app/api/integrations/[provider]/mailboxes/route");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ provider: "microsoft365" }) };

describe("scopes per capability", () => {
  test("Argus never asks for Group.ReadWrite.All; read and deliver split the scopes", () => {
    const all = caps.scopesFor();
    expect(all).toContain("Mail.Send");
    expect(all).not.toContain("Group.ReadWrite.All");
    expect(requiredScopes()).not.toContain("Group.ReadWrite.All");
    expect(deployScopes()).not.toContain("Group.ReadWrite.All");
    expect(caps.readScopes()).not.toContain("Mail.Send");
    expect(caps.readScopes().length).toBeGreaterThan(5);
    expect(Object.keys(caps.scopeGroups()).sort()).toEqual(["deliver", "read"]);
  });
});

describe("effectiveSender", () => {
  test("Settings From address wins over the vault mailbox", () => {
    expect(caps.effectiveSender({ fromAddress: "from@x.com" }, "vault@x.com")).toEqual({
      address: "from@x.com",
      source: "settings",
    });
    expect(caps.effectiveSender({ fromAddress: " " }, "vault@x.com")).toEqual({ address: "vault@x.com", source: "vault" });
    expect(caps.effectiveSender({ fromAddress: null }, null)).toEqual({ address: null, source: "none" });
  });
});

describe("evaluateCapabilities", () => {
  const sender = { address: "a@x.com", source: "vault" as const };

  test("read and deliver are judged independently", () => {
    const all = caps.scopesFor();
    const r = caps.evaluateCapabilities({ granted: all.filter((s) => s !== "Mail.Send"), sender });
    expect(r.read.ok).toBe(true);
    expect(r.deliver.ok).toBe(false);
    expect(r.deliver.missing).toEqual(["Mail.Send"]);
  });

  test("no sender means delivery is not ready even with Mail.Send", () => {
    const r = caps.evaluateCapabilities({
      granted: caps.scopesFor(),
      sender: { address: null, source: "none" },
    });
    expect(r.read.ok).toBe(true);
    expect(r.deliver.ok).toBe(false);
  });

  test("unreadable grants mean unknown, never ready", () => {
    const r = caps.evaluateCapabilities({ granted: null, sender });
    expect(r.readable).toBe(false);
    expect(r.read.ok).toBe(false);
    expect(r.deliver.ok).toBe(false);
  });
});

describe("capability routes", () => {
  test("GET and required-permissions list only read and deliver scopes", async () => {
    const get = await (await capsRoute.GET(new Request("http://x"), ctx)).json();
    expect(Object.keys(get.data.groups).sort()).toEqual(["deliver", "read"]);
    const perms = await (await permsRoute.GET(new Request("http://x"), ctx)).json();
    expect(perms.data.scopes).not.toContain("Group.ReadWrite.All");
    expect(perms.data.scopes).toContain("Mail.Send");
  });
});

describe("connection test verifies the delivery sender", () => {
  test("reports the Settings From address as the effective sender", async () => {
    settingsDao.update({ fromAddress: "reports@contoso.com" });
    const granted = caps.scopesFor();
    const roles = granted.map((n, i) => ({ id: `r${i}`, value: n }));
    const client = {
      api: (path: string) => ({
        filter: () => ({ select: () => ({ get: async () => ({ value: [{ id: "sp", displayName: "Argus" }] }) }) }),
        select: () => ({
          get: async () => {
            if (path.endsWith("/appRoleAssignments")) return { value: roles.map((r) => ({ appRoleId: r.id, resourceId: "res" })) };
            if (path.startsWith("/servicePrincipals/res")) return { appRoles: roles };
            return { value: [] };
          },
        }),
      }),
    };
    const r = await testConnection({ acquireToken: async () => ({}), client: client as never, clientId: "c", mailbox: "vault@contoso.com" });
    expect(r.steps.mailbox.address).toBe("reports@contoso.com");
    expect(r.steps.mailbox.source).toBe("settings");
    expect(r.capabilities?.read.ok).toBe(true);
    expect(r.capabilities?.deliver.ok).toBe(true);
    expect(r.ok).toBe(true);
    settingsDao.update({ fromAddress: null });
  });
});

describe("Mail.Send gate", () => {
  test("assertMailSendGranted passes only with Mail.Send granted or permissions ok", () => {
    const missing = { ...settingsDao.get(), permissionStatus: "missing" as const };
    expect(() => caps.assertMailSendGranted(missing, { grantedScopes: ["User.Read.All"] })).toThrow(/Mail\.Send isn't granted/);
    expect(() => caps.assertMailSendGranted(missing, { grantedScopes: ["Mail.Send"] })).not.toThrow();
    expect(() => caps.assertMailSendGranted({ ...missing, permissionStatus: "ok" }, {})).not.toThrow();
  });

  test("the setup card's test-send refuses without Mail.Send, before any Graph call", async () => {
    settingsDao.update({ permissionStatus: "missing" });
    const m365 = integrationsDao.findByProvider("microsoft365");
    integrationsDao.upsert("microsoft365", {
      name: "Microsoft 365",
      status: "connected",
      config: { ...(m365?.config ?? {}), grantedScopes: ["User.Read.All"] },
    });
    const res = await mailboxesRoute.POST(
      new Request("http://x", {
        method: "POST",
        body: JSON.stringify({ action: "test-send", from: "argus@contoso.com", to: "admin@contoso.com" }),
      }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/Mail\.Send isn't granted/);
  });
});
