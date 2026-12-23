import { Database } from "bun:sqlite";
import { describe, test, expect, beforeAll, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-vault-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
// 32-byte key as 64 hex chars.
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const { encrypt, decrypt } = await import("../src/services/vault/crypto");
const { vaultService } = await import("../src/services/vault/vault");
const { VaultError } = await import("../src/lib/errors");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");
const { runMaintenance } = await import("../src/services/maintenance");
const { inspectDb } = await import("../scripts/updater/check-db");

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("crypto (AES-256-GCM)", () => {
  test("encrypt → decrypt roundtrip (AC-3)", () => {
    const plaintext = "roundtrip-fixture-value-123";
    const enc = encrypt(plaintext);
    expect(enc.value).not.toContain(plaintext);
    expect(decrypt(enc)).toBe(plaintext);
  });

  test("unique IV per encryption", () => {
    // A 1-byte plaintext gives a 1-byte ciphertext, so two encryptions of "x"
    // collide 1 time in 256 even with distinct IVs. Use 32 bytes so equal
    // ciphertexts would really mean a reused IV.
    const plaintext = "argus-vault-iv-uniqueness-check!";
    const a = encrypt(plaintext);
    const b = encrypt(plaintext);
    expect(a.iv).not.toBe(b.iv);
    expect(a.value).not.toBe(b.value);
  });

  test("tampered ciphertext throws VaultError", () => {
    const enc = encrypt("hello");
    const flipped = Buffer.from(enc.value, "base64");
    flipped[0] ^= 0xff;
    expect(() => decrypt({ ...enc, value: flipped.toString("base64") })).toThrow(VaultError);
  });

  test("tampered auth tag throws VaultError", () => {
    const enc = encrypt("hello");
    const tag = Buffer.from(enc.tag, "base64");
    tag[0] ^= 0xff;
    expect(() => decrypt({ ...enc, tag: tag.toString("base64") })).toThrow(VaultError);
  });
});

describe("vaultService", () => {
  test("set/get/has/remove roundtrip", () => {
    vaultService.set("tenantId", "contoso-tenant-id");
    expect(vaultService.has("tenantId")).toBe(true);
    expect(vaultService.get("tenantId")).toBe("contoso-tenant-id");

    vaultService.set("tenantId", "updated-tenant"); // upsert
    expect(vaultService.get("tenantId")).toBe("updated-tenant");

    vaultService.remove("tenantId");
    expect(vaultService.has("tenantId")).toBe(false);
    expect(vaultService.get("tenantId")).toBeUndefined();
  });

  test("list masks secret values", () => {
    vaultService.set("clientSecret", "the-actual-secret-value");
    vaultService.set("clientId", "abc123def456");
    const entries = vaultService.list();
    const secret = entries.find((e) => e.key === "clientSecret");
    const id = entries.find((e) => e.key === "clientId");
    expect(secret?.masked).toBe("••••••••");
    expect(secret?.masked).not.toContain("actual");
    expect(id?.masked).not.toBe("abc123def456"); // partially masked
  });

  test("isConfigured requires all four core keys", () => {
    vaultService.set("tenantId", "t");
    vaultService.set("clientId", "c");
    vaultService.set("clientSecret", "s");
    expect(vaultService.isConfigured()).toBe(false); // mailbox missing
    vaultService.set("mailbox", "alerts@contoso.com");
    expect(vaultService.isConfigured()).toBe(true);
  });
});

type Row = { key: string; value: string; iv: string; tag: string };
const rows = () => getRawDb().query("SELECT key,value,iv,tag FROM vault ORDER BY key").all() as Row[];
const rowOf = (key: string) => rows().find((r) => r.key === key)!;
/** Put a stored value in a row, as someone who can edit the database file could. */
function plant(key: string, r: Omit<Row, "key">): void {
  getRawDb().run(
    "INSERT INTO vault (id,key,value,iv,tag) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(key) DO UPDATE SET value=?3, iv=?4, tag=?5",
    [crypto.randomUUID(), key, r.value, r.iv, r.tag],
  );
}

describe("values are bound to their key name", () => {
  beforeEach(() => getRawDb().run("DELETE FROM vault"));

  test("a value moved to another row doesn't open, with or without its mark", () => {
    vaultService.set("clientSecret", "made-up-secret-value");
    const secret = rowOf("clientSecret");
    expect(secret.value.startsWith("v2:")).toBe(true);
    plant("tenantId", secret);
    expect(() => vaultService.get("tenantId")).toThrow(VaultError);
    expect(() => vaultService.list()).toThrow(VaultError);
    // Without the mark it is read as an old value, which must fail too, even in its own row.
    for (const key of ["tenantId", "clientSecret"]) {
      plant(key, { ...secret, value: secret.value.slice(3) });
      expect(() => vaultService.get(key)).toThrow(VaultError);
    }
  });

  test("a changed value, a short tag and a wrong master key are refused", () => {
    vaultService.set("clientSecret", "made-up-secret-value");
    const secret = rowOf("clientSecret");
    const bytes = Buffer.from(secret.value.slice(3), "base64");
    bytes[0] ^= 1;
    plant("clientSecret", { ...secret, value: `v2:${bytes.toString("base64")}` });
    expect(() => vaultService.get("clientSecret")).toThrow(VaultError);
    plant("clientSecret", { ...secret, tag: Buffer.from(secret.tag, "base64").subarray(0, 4).toString("base64") });
    expect(() => vaultService.get("clientSecret")).toThrow(VaultError);
    plant("clientSecret", secret);
    process.env.ARGUS_MASTER_KEY = "1".repeat(64);
    try {
      expect(() => vaultService.get("clientSecret")).toThrow(VaultError);
    } finally {
      process.env.ARGUS_MASTER_KEY = "0".repeat(64);
    }
    expect(vaultService.get("clientSecret")).toBe("made-up-secret-value");
  });
});

describe("values saved by older versions", () => {
  // Written by the released v0.9.1 and v0.9.2 code with the test key above.
  const LEGACY: Record<string, Row[]> = {
    "v0.9.1": [
      { key: "clientId", value: "/h95hB6iSfrUmFXCXe3Srf85GIE=", iv: "W0aVUFLWiVPVDvWb", tag: "jITMsImxtQrE9cOOvY+2TQ==" },
      { key: "clientSecret", value: "sRPQTTY9VKWoM/rAYPZfbX6ij+bj", iv: "hsaMmYRbV0im2obD", tag: "jPDr9bZRQb7xItqTTmbiLw==" },
    ],
    "v0.9.2": [
      { key: "clientId", value: "aJtXie4EnZBgOJsCXZWQwBrOSJ8=", iv: "iJROnNFGwvXOBSNu", tag: "1/gOZxmkzUvJQ+qJ28P+2Q==" },
      { key: "clientSecret", value: "mKtk2iFl75LNigraK804oaYjfQ0h", iv: "V19FRoT87RvAWTiN", tag: "imjulQ8rYVqVuMlmVcVcjg==" },
    ],
  };
  const plantAll = (version: string) => LEGACY[version].forEach((r) => plant(r.key, r));
  const expectReadable = (version: string) => {
    expect(vaultService.get("clientId")).toBe(`legacy-client-${version}`);
    expect(vaultService.get("clientSecret")).toBe(`made-up-secret-${version}`);
  };
  const keyFile = join(dir, "key");
  const updaterAccepts = () => {
    getRawDb().exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return inspectDb(join(dir, "test.db"), keyFile).vaultRows;
  };

  beforeAll(() => writeFileSync(keyFile, "0".repeat(64), { mode: 0o600 }));
  beforeEach(() => getRawDb().run("DELETE FROM vault"));

  for (const version of Object.keys(LEGACY)) {
    test(`${version}: read as they are, then bound once`, () => {
      plantAll(version);
      expectReadable(version);
      expect(updaterAccepts()).toBe(2);

      expect(vaultService.bindLegacy()).toBe(2);
      expect(rows().every((r) => r.value.startsWith("v2:"))).toBe(true);
      expectReadable(version);
      expect(updaterAccepts()).toBe(2);
      expect(vaultService.bindLegacy()).toBe(0);
    });
  }

  test("an old secret copied to a visible row shows nothing", () => {
    const [, secret] = LEGACY["v0.9.2"];
    plant("tenantId", secret);
    expect(vaultService.list()[0].masked).toBe("••••••••");
  });

  test("one unreadable value stops the rewrite and changes nothing", () => {
    plantAll("v0.9.2");
    plant("zz_broken", { ...LEGACY["v0.9.2"][0], tag: Buffer.alloc(16).toString("base64") });
    const before = rows();
    expect(() => vaultService.bindLegacy()).toThrow(/"zz_broken"/);
    expect(rows()).toEqual(before);
    expectReadable("v0.9.2");
  });

  test("a rewrite that fails halfway changes nothing and can run again", () => {
    plantAll("v0.9.2");
    const before = rows();
    getRawDb().exec(
      "CREATE TRIGGER halfway BEFORE UPDATE ON vault WHEN (SELECT count(*) FROM vault WHERE value LIKE 'v2:%') = 1 BEGIN SELECT RAISE(FAIL, 'disk full'); END",
    );
    try {
      expect(() => vaultService.bindLegacy()).toThrow();
    } finally {
      getRawDb().exec("DROP TRIGGER halfway");
    }
    expect(rows()).toEqual(before);
    expect(vaultService.bindLegacy()).toBe(2);
    expectReadable("v0.9.2");
  });

  test("starting a new version leaves them alone; only maintenance with a good backup rewrites them", async () => {
    plantAll("v0.9.2");
    const before = rows();
    runMigrations();
    expect(rows()).toEqual(before);

    // A file where the backup folder should be makes the snapshot fail.
    process.env.ARGUS_BACKUP_DIR = keyFile;
    try {
      expect((await runMaintenance()).backupError).not.toBeNull();
      expect(rows()).toEqual(before);
    } finally {
      delete process.env.ARGUS_BACKUP_DIR;
    }

    const { backup } = await runMaintenance();
    expect(rows().every((r) => r.value.startsWith("v2:"))).toBe(true);
    // The snapshot taken just before still holds the old values.
    const snap = new Database(backup!.path, { readonly: true });
    expect(snap.query("SELECT key,value,iv,tag FROM vault ORDER BY key").all() as Row[]).toEqual(before);
    snap.close();
  });

  test("the updater refuses a bound value moved to another row", () => {
    vaultService.set("clientSecret", "made-up-secret-value");
    expect(updaterAccepts()).toBe(1);
    plant("tenantId", rowOf("clientSecret"));
    expect(updaterAccepts).toThrow();
  });
});
