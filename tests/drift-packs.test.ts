import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-drift-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "c3".repeat(32);

const { loadDriftPacks, driftPackSchema } = await import("../src/plugins/yaml-drift-packs");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getDb } = await import("../src/db/client");
const { driftPacks, driftBaselines, driftItems } = await import("../src/db/schema");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const minimal = {
  id: "tiny-pack",
  name: "Tiny pack",
  description: "A pack used by the tests.",
  severity: "low",
  watch: [{ tcm: "microsoft.entra.securitydefaults" }],
};

describe("drift pack schema", () => {
  test("fills defaults", () => {
    const p = driftPackSchema.parse(minimal);
    expect(p.requires).toEqual([]);
    expect(p.ignore).toEqual([]);
    expect(p.watch[0]).toEqual({ tcm: "microsoft.entra.securitydefaults", newItems: false });
  });

  test("rejects unknown checks, bad resource types, extra keys and duplicates", () => {
    const bad = (watch: unknown[]) => driftPackSchema.safeParse({ ...minimal, watch }).success;
    expect(bad([{ check: "made-up-check" }])).toBe(false);
    expect(bad([{ tcm: "ConditionalAccessPolicy" }])).toBe(false);
    expect(bad([{ tcm: "microsoft.entra.securitydefaults", extra: 1 }])).toBe(false);
    expect(bad([{ tcm: "microsoft.entra.securitydefaults" }, { tcm: "microsoft.entra.securitydefaults" }])).toBe(false);
    expect(bad([{ check: "privileged-role-holders", roles: [] }])).toBe(false);
    expect(bad([{ check: "break-glass-excluded-from-ca", roles: ["x"] }])).toBe(false);
  });
});

describe("loadDriftPacks", () => {
  test("loads the shipped packs with no quarantine", () => {
    const { entries, quarantined } = loadDriftPacks();
    expect(quarantined).toEqual([]);
    const ids = entries.map((e) => e.pack.id).sort();
    expect(ids).toEqual([
      "defender-purview-compliance",
      "exchange-mail-security",
      "identity-core",
      "intune-endpoint-security",
      "purview-retention",
      "teams-governance",
    ]);
    // Only the retention pack needs a role beyond the read-only ones, and only an admin grants it.
    expect(entries.filter((e) => e.pack.utcmRole).map((e) => [e.pack.id, e.pack.utcmRole])).toEqual([
      ["purview-retention", "Compliance Administrator"],
    ]);
    const core = entries.find((e) => e.pack.id === "identity-core")?.pack;
    expect(core?.workload).toBe("entra");
    expect(core?.severity).toBe("high");
    expect(core?.watch.some((w) => "check" in w && w.check === "privileged-role-holders")).toBe(true);
    expect(core?.watch.find((w) => "tcm" in w && w.tcm === "microsoft.entra.conditionalaccesspolicy")).toMatchObject({ newItems: true });
    expect(entries.find((e) => e.pack.id === "intune-endpoint-security")?.pack.workload).toBe("intune");
    expect(entries.find((e) => e.pack.id === "exchange-mail-security")?.pack.workload).toBe("exchange");
    expect(entries.find((e) => e.pack.id === "teams-governance")?.pack.workload).toBe("teams");
    expect(entries.find((e) => e.pack.id === "defender-purview-compliance")?.pack.workload).toBe("purview");
  });

  test("quarantines a bad pack and a file whose name doesn't match its id", () => {
    const packs = mkdtempSync(join(dir, "packs-"));
    writeFileSync(join(packs, "tiny-pack.yaml"), `id: tiny-pack\nname: Tiny pack\ndescription: A pack used by the tests.\nseverity: low\nwatch:\n  - tcm: microsoft.entra.securitydefaults\n`);
    writeFileSync(join(packs, "broken.yaml"), `id: broken\nname: Broken\ndescription: Severity is wrong here.\nseverity: urgent\nwatch:\n  - tcm: microsoft.entra.securitydefaults\n`);
    writeFileSync(join(packs, "renamed.yaml"), `id: other-name\nname: Renamed\ndescription: File name is not the id.\nseverity: low\nwatch:\n  - tcm: microsoft.entra.securitydefaults\n`);
    const { entries, quarantined } = loadDriftPacks(packs);
    expect(entries.map((e) => e.pack.id)).toEqual(["tiny-pack"]);
    expect(quarantined.map((q) => q.id).sort()).toEqual(["broken", "renamed"]);
    expect(quarantined.find((q) => q.id === "broken")?.errors[0]).toContain("severity");
  });
});

describe("drift tables", () => {
  test("keep one open item per resource and kind, cascade on pack delete", () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.insert(driftPacks).values({ id: "identity-core", enabled: true }).run();
    db.insert(driftBaselines)
      .values({ id: crypto.randomUUID(), packId: "identity-core", version: 1, resources: [], approvedBy: "admin", approvedAt: now })
      .run();
    const item = { packId: "identity-core", kind: "changed" as const, resourceType: "microsoft.entra.securitydefaults", resourceName: "Security defaults", resourceKey: "sd", firstSeenAt: now, lastSeenAt: now };
    db.insert(driftItems).values({ id: crypto.randomUUID(), ...item }).run();
    expect(() => db.insert(driftItems).values({ id: crypto.randomUUID(), ...item }).run()).toThrow();
    // A resolved item doesn't block a new open one.
    db.insert(driftItems).values({ id: crypto.randomUUID(), ...item, kind: "new", status: "accepted" }).run();
    db.insert(driftItems).values({ id: crypto.randomUUID(), ...item, kind: "new" }).run();
    expect(() =>
      db.insert(driftBaselines).values({ id: crypto.randomUUID(), packId: "identity-core", version: 1, resources: [], approvedBy: "admin", approvedAt: now }).run(),
    ).toThrow();

    db.delete(driftPacks).run();
    expect(db.select().from(driftItems).all()).toEqual([]);
    expect(db.select().from(driftBaselines).all()).toEqual([]);
  });
});
