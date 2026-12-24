import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-api-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d4".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { driftBaselinesDao, driftItemsDao, driftPacksDao } = await import("../src/db/dao/drift");
const { USER_HEADER } = await import("../src/lib/auth/access");
const { requiredRole } = await import("../src/lib/auth/roles");
const driftRoute = await import("../src/app/api/drift/route");
const itemRoute = await import("../src/app/api/drift/items/[id]/route");
const toggleRoute = await import("../src/app/api/drift/packs/[id]/toggle/route");
const enableRoute = await import("../src/app/api/drift/packs/[id]/enable/route");

beforeAll(() => {
  runMigrations();
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("/api/drift routes and RBAC", () => {
  test("RBAC enforces viewer for GET and admin for mutations", () => {
    expect(requiredRole("GET", "/api/drift")).toBe("viewer");
    expect(requiredRole("POST", "/api/drift/check")).toBe("admin");
    expect(requiredRole("PATCH", "/api/drift/items/123")).toBe("admin");
    expect(requiredRole("POST", "/api/drift/packs/identity-core/baseline")).toBe("admin");
    expect(requiredRole("POST", "/api/drift/packs/identity-core/enable")).toBe("admin");
  });

  test("GET /api/drift returns packs and humanized items; PATCH /api/drift/items/:id triages items", async () => {
    driftPacksDao.upsert("identity-core", { enabled: true });
    const created = driftItemsDao.upsertOpen({
      packId: "identity-core",
      kind: "changed",
      resourceType: "microsoft.entra.securitydefaults",
      resourceName: "AADSecurityDefaults",
      resourceKey: "sd:1",
      diffs: [{ property: "IsEnabled", expected: true, current: false }],
      label: "suspicious",
      context: { actor: "alice@contoso.com" },
    });

    const getRes = await driftRoute.GET(new Request("http://localhost/api/drift"));
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.success).toBe(true);
    expect(getBody.data.counts.open).toBe(1);
    expect(getBody.data.items[0].headline).toBe("Security Defaults was turned off");
    expect(getBody.data.packs[0].id).toBe("identity-core");

    const patchRes = await itemRoute.PATCH(
      new Request(`http://localhost/api/drift/items/${created.item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", [USER_HEADER]: "rohi" },
        body: JSON.stringify({ status: "ignored" }),
      }),
      { params: Promise.resolve({ id: created.item.id }) },
    );
    expect(patchRes.status).toBe(200);
    const patchBody = await patchRes.json();
    expect(patchBody.data.item.status).toBe("ignored");
    expect(patchBody.data.item.resolvedBy).toBe("rohi");
  });

  test("POST /api/drift/packs/:id/toggle toggles pack enabled state and rejects unknown packs", async () => {
    const res = await toggleRoute.POST(
      new Request("http://localhost/api/drift/packs/identity-core/toggle", {
        method: "POST",
        headers: { "content-type": "application/json", [USER_HEADER]: "admin" },
        body: JSON.stringify({ enabled: false }),
      }),
      { params: Promise.resolve({ id: "identity-core" }) },
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.enabled).toBe(false);

    const missing = await toggleRoute.POST(
      new Request("http://localhost/api/drift/packs/nope/toggle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(missing.status).toBe(404);
  });

  test("POST /api/drift/packs/:id/enable activates an already-baselined pack and rejects unknown packs", async () => {
    driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "admin",
      // Checks that Argus runs itself need no Microsoft monitor, so nothing calls Graph here.
      resources: [{ resourceType: "argus.check.privileged-role-holders", displayName: "Global Administrator", properties: { holders: [] } }],
    });
    driftPacksDao.upsert("identity-core", { enabled: false });

    const res = await enableRoute.POST(
      new Request("http://localhost/api/drift/packs/identity-core/enable", {
        method: "POST",
        headers: { [USER_HEADER]: "rohi" },
      }),
      { params: Promise.resolve({ id: "identity-core" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe("active");
    expect(body.data.baselineVersion).toBe(1);
    expect(driftPacksDao.findById("identity-core")?.enabled).toBe(true);

    // Without a connection Microsoft can't monitor it: the route says so, and the pack stays paused.
    driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "admin",
      resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "SD", properties: { IsEnabled: true } }],
    });
    driftPacksDao.upsert("identity-core", { enabled: false });
    const refused = await enableRoute.POST(
      new Request("http://localhost/api/drift/packs/identity-core/enable", { method: "POST" }),
      { params: Promise.resolve({ id: "identity-core" }) },
    );
    expect(refused.status).toBe(502);
    expect(driftPacksDao.findById("identity-core")?.enabled).toBe(false);

    const unknown = await enableRoute.POST(
      new Request("http://localhost/api/drift/packs/nope/enable", { method: "POST" }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    expect(unknown.status).toBe(404);
  });
});
