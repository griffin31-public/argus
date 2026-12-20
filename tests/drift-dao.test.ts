import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-dao-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "d1".repeat(32);

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { driftPacksDao, driftBaselinesDao, driftItemsDao } = await import("../src/db/dao/drift");

beforeAll(() => {
  runMigrations();
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("drift DAOs", () => {
  test("driftPacksDao upsert toggles enabled and preserves monitorId", () => {
    const created = driftPacksDao.upsert("identity-core", { enabled: true, monitorId: "mon-1" });
    expect(created.enabled).toBe(true);
    expect(created.monitorId).toBe("mon-1");
    expect(driftPacksDao.enabled()).toHaveLength(1);

    const paused = driftPacksDao.upsert("identity-core", { enabled: false });
    expect(paused.enabled).toBe(false);
    expect(paused.monitorId).toBe("mon-1");
    expect(driftPacksDao.enabled()).toHaveLength(0);
  });

  test("driftBaselinesDao auto-increments version per pack", () => {
    const v1 = driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "admin",
      resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "Security Defaults", properties: { IsEnabled: true } }],
    });
    const v2 = driftBaselinesDao.createNext({
      packId: "identity-core",
      approvedBy: "rohi",
      resources: [{ resourceType: "microsoft.entra.securitydefaults", displayName: "Security Defaults", properties: { IsEnabled: false } }],
    });
    expect(v1.version).toBe(1);
    expect(v2.version).toBe(2);
    expect(driftBaselinesDao.latest("identity-core")?.id).toBe(v2.id);
    expect(driftBaselinesDao.listByPack("identity-core")).toHaveLength(2);
  });

  test("driftItemsDao upserts open items idempotently, resolves absent items, and triages", () => {
    const first = driftItemsDao.upsertOpen({
      packId: "identity-core",
      kind: "changed",
      resourceType: "microsoft.entra.conditionalaccesspolicy",
      resourceName: "Partner MFA",
      resourceKey: "ca:1",
      diffs: [{ property: "State", expected: "enabled", current: "disabled" }],
      label: "suspicious",
      context: { actor: "alice@contoso.com" },
    });
    expect(first.created).toBe(true);

    const repeat = driftItemsDao.upsertOpen({
      packId: "identity-core",
      kind: "changed",
      resourceType: "microsoft.entra.conditionalaccesspolicy",
      resourceName: "Partner MFA",
      resourceKey: "ca:1",
      diffs: [{ property: "State", expected: "enabled", current: "enabledForReportingButNotEnforced" }],
      label: "review",
      context: { actor: "bob@contoso.com" },
    });
    expect(repeat.created).toBe(false);
    expect(repeat.item.id).toBe(first.item.id);
    expect(repeat.item.label).toBe("review");
    expect(driftItemsDao.openCount()).toBe(1);

    driftItemsDao.upsertOpen({
      packId: "identity-core",
      kind: "new",
      resourceType: "argus.check.privileged-role-holders",
      resourceName: "Global Administrator",
      resourceKey: "role:ga:u1:active",
      diffs: [{ property: "activeHolder", expected: "Approved", current: "temp@contoso.com" }],
      label: "suspicious",
    });
    expect(driftItemsDao.listOpen().map((i) => i.label)).toEqual(["suspicious", "review"]);

    const resolved = driftItemsDao.resolveAbsentOpen(
      "identity-core",
      (r) => r.resourceType === "argus.check.privileged-role-holders",
      new Set(),
    );
    expect(resolved).toBe(1);

    const triaged = driftItemsDao.triage(first.item.id, "ignored", "admin");
    expect(triaged?.status).toBe("ignored");
    expect(triaged?.resolvedBy).toBe("admin");
    expect(driftItemsDao.openCount()).toBe(0);
  });
});
