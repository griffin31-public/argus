import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drafts-api-"));
const drafts = join(dir, "community-drafts");
mkdirSync(drafts);
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);
process.env.ARGUS_COMMUNITY_DRAFTS_DIR = drafts;

const listRoute = await import("../src/app/api/catalog/drafts/route");
const checkRoute = await import("../src/app/api/catalog/drafts/[id]/check/route");
const sendRoute = await import("../src/app/api/catalog/drafts/[id]/send/route");
const draftRoute = await import("../src/app/api/catalog/drafts/[id]/route");
const { requiredRole } = await import("../src/lib/auth/roles");
const { auditDao } = await import("../src/db/dao/audit");
const { listReports } = await import("../src/services/reports/registry");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");

beforeAll(() => {
  runMigrations();
  const src = join(process.cwd(), "community-reports");
  // A proposed change to a report already in the catalog, and a new one with no .md yet.
  copyFileSync(join(src, "users-without-manager.yaml"), join(drafts, "users-without-manager.yaml"));
  copyFileSync(join(src, "users-without-manager.md"), join(drafts, "users-without-manager.md"));
  writeFileSync(join(drafts, "half-done.yaml"), "id: half-done\ntitle: Half done\n");
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const check = (id: string) => checkRoute.POST(new Request(`http://t/api/catalog/drafts/${id}/check`, { method: "POST" }), { params: Promise.resolve({ id }) });

const send = (id: string, body: unknown) =>
  sendRoute.POST(new Request(`http://t/api/catalog/drafts/${id}/send`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

describe("report drafts API", () => {
  test("lists every draft with its state, and never adds drafts to the catalog", async () => {
    const res = await listRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta.total).toBe(2);
    const byId = Object.fromEntries(body.data.drafts.map((d: { id: string }) => [d.id, d]));
    expect(byId["half-done"].ready).toBe(false);
    expect(byId["half-done"].problems.length).toBeGreaterThan(0);
    expect(byId["users-without-manager"]).toMatchObject({ ready: true, inCatalog: true, title: "Users without a manager", icon: "entra" });
    expect(listReports().some((r) => r.id === "half-done")).toBe(false);
  });

  test("checking needs a draft that exists, passes its checks, and a connected tenant", async () => {
    expect((await check("nope")).status).toBe(404);
    const broken = await check("half-done");
    expect(broken.status).toBe(400);
    expect((await broken.json()).error.message).toContain("Fix the draft first");
    const noTenant = await check("users-without-manager");
    expect(noTenant.status).toBe(400);
    expect((await noTenant.json()).error.message).toContain("Connect Microsoft 365");
  });

  test("sending needs one address, a ready draft and a connected tenant", async () => {
    expect((await send("users-without-manager", { to: "not-an-address" })).status).toBe(400);
    expect((await send("nope", { to: "a@contoso.example" })).status).toBe(404);
    expect((await (await send("half-done", { to: "a@contoso.example" })).json()).error.message).toContain("Fix the draft first");
    const noTenant = await send("users-without-manager", { to: "a@contoso.example" });
    expect(noTenant.status).toBe(400);
    expect((await noTenant.json()).error.message).toContain("Connect Microsoft 365");
  });

  test("deleting removes the draft's files, and only from the drafts folder", async () => {
    const del = (id: string) =>
      draftRoute.DELETE(new Request(`http://t/api/catalog/drafts/${id}`, { method: "DELETE", headers: { "x-argus-user": "ada" } }), { params: Promise.resolve({ id }) });
    writeFileSync(join(drafts, "to-delete.yaml"), "id: to-delete\n");
    writeFileSync(join(drafts, "to-delete.md"), "# To delete\n");
    const res = await del("to-delete");
    expect(res.status).toBe(200);
    expect((await res.json()).data.files).toEqual(["to-delete.yaml", "to-delete.md"]);
    expect(existsSync(join(drafts, "to-delete.yaml"))).toBe(false);
    expect(auditDao.findLatest("community.draft_delete")?.detail).toEqual({ actor: "ada", report: "to-delete", files: ["to-delete.yaml", "to-delete.md"] });
    expect((await del("to-delete")).status).toBe(404);
    expect((await del("../community-drafts/half-done")).status).toBe(404);
    expect(existsSync(join(drafts, "half-done.yaml"))).toBe(true);
    // Viewers can list drafts but not delete them.
    expect(requiredRole("GET", "/api/catalog/drafts")).toBe("viewer");
    expect(requiredRole("DELETE", "/api/catalog/drafts/x")).toBe("admin");
  });
});
