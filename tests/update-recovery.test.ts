import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "argus-recovery-"));
  const file = join(dir, "argus.db"),
    key = randomBytes(32),
    keyFile = join(dir, "key");
  writeFileSync(keyFile, key.toString("hex"), { mode: 0o600 });
  const db = new Database(file);
  db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE run_queue(status); CREATE TABLE agent_runs(status);
    CREATE TABLE executions(ended_at); CREATE TABLE automation_runs(ended_at); CREATE TABLE vault(key,value,iv,tag); CREATE TABLE webhooks(secret);
    CREATE TABLE __drizzle_migrations(created_at,hash); INSERT INTO __drizzle_migrations VALUES(1,'test');`);
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const value = Buffer.concat([cipher.update("synthetic vault row"), cipher.final()]);
  db.run("INSERT INTO vault VALUES('clientSecret',?,?,?)", [
    value.toString("base64"),
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
  ]);
  function inspect(path = file) {
    const result = Bun.spawnSync([process.execPath, "scripts/updater/check-db.ts", path, keyFile]);
    for (const output of [result.stdout, result.stderr]) {
      expect(output.toString()).not.toContain(key.toString("hex"));
      expect(output.toString()).not.toContain("synthetic vault row");
    }
    return result.exitCode;
  }
  return { dir, db, file, keyFile, inspect };
}

describe("database safety", () => {
  test("missing database cannot become a new one", () => {
    const { dir, db, inspect } = fixture();
    db.close();
    const path = join(dir, "absent");
    expect(inspect(path)).toBe(2);
    expect(existsSync(path)).toBe(false);
    writeFileSync(path, "");
    expect(inspect(path)).toBe(2);
  });
  test("a running task, wrong key or tampered second row blocks cutover", () => {
    const { db, keyFile, inspect } = fixture();
    expect(inspect()).toBe(0);
    db.exec("INSERT INTO agent_runs VALUES('running')");
    expect(inspect()).toBe(2);
    db.exec("DELETE FROM agent_runs; INSERT INTO vault SELECT key,value,iv,'invalid' FROM vault");
    expect(inspect()).toBe(2);
    db.exec("DELETE FROM vault WHERE tag='invalid'");
    db.close();
    writeFileSync(keyFile, randomBytes(32).toString("hex"));
    expect(inspect()).toBe(2);
  });
});

describe("nothing saved in the vault yet", () => {
  /** An install as it is before Microsoft 365 is connected, with what Argus itself encrypted. */
  async function fresh(certificate = true) {
    const made = fixture();
    made.db.exec("DELETE FROM vault");
    const { encrypt } = await import("../src/services/vault/crypto");
    const { ensureTlsCertificate } = await import("../src/services/tls/certificate");
    const seal = (keyHex: string, work: () => void) => {
      const before = process.env.ARGUS_MASTER_KEY;
      process.env.ARGUS_MASTER_KEY = keyHex;
      try {
        work();
      } finally {
        if (before === undefined) delete process.env.ARGUS_MASTER_KEY;
        else process.env.ARGUS_MASTER_KEY = before;
      }
    };
    const webhook = (keyHex: string) =>
      seal(keyHex, () => {
        const { iv, tag, value } = encrypt("made-up webhook secret");
        made.db.run("INSERT INTO webhooks VALUES(?)", [`enc:v1:${iv}:${tag}:${value}`]);
      });
    const key = readFileSync(made.keyFile, "utf8");
    if (certificate) seal(key, () => ensureTlsCertificate({ dataDir: made.dir }));
    return { ...made, key, webhook };
  }
  const otherKey = () => randomBytes(32).toString("hex");

  test("the HTTPS certificate proves the key, through a snapshot and a restore", async () => {
    const { dir, db, file, keyFile, inspect } = await fresh();
    const { snapshot, restore, verifyCopy } = await import("../scripts/updater/storage");
    expect(inspect()).toBe(0);
    const receipt = snapshot(file, keyFile, join(dir, "private"));
    expect(receipt.vaultRows).toBe(0);
    verifyCopy(receipt, keyFile);
    db.close();
    restore(file, keyFile, receipt);
    expect(inspect()).toBe(0);
    writeFileSync(keyFile, otherKey());
    expect(() => verifyCopy(receipt, keyFile)).toThrow("Changed key");
  });

  test("a wrong key, or a certificate key that was changed, is refused", async () => {
    const { dir, keyFile, key, inspect } = await fresh();
    writeFileSync(keyFile, otherKey());
    expect(inspect()).toBe(2);
    writeFileSync(keyFile, key);
    expect(inspect()).toBe(0);
    writeFileSync(join(dir, "tls/key.enc.json"), "{}");
    expect(inspect()).toBe(2);
  });

  test("a webhook secret from another key is refused, also when the certificate was made again", async () => {
    const { webhook, key, inspect } = await fresh();
    webhook(key);
    expect(inspect()).toBe(0);
    webhook(otherKey());
    expect(inspect()).toBe(2);
  });

  test("without a certificate, a webhook secret proves the key", async () => {
    const { webhook, key, keyFile, inspect } = await fresh(false);
    webhook(key);
    expect(inspect()).toBe(0);
    writeFileSync(keyFile, otherKey());
    expect(inspect()).toBe(2);
  });

  test("with nothing to check the key with, the update says what to do first", async () => {
    const { file, keyFile } = await fresh(false);
    const { inspectDb } = await import("../scripts/updater/check-db");
    const { because } = await import("../scripts/updater/host");
    const { stepReason } = await import("../scripts/updater/apply");
    let refusal: unknown;
    try {
      because("The database isn't ready.", () => inspectDb(file, keyFile));
    } catch (e) {
      refusal = e;
    }
    expect(stepReason("preflight", refusal)).toBe(
      "Argus has nothing saved yet to check the master key with. Connect Microsoft 365 in Settings → Integrations, then try again.",
    );
  });
});

test("snapshot includes committed WAL, preserves failed state and checks the receipt before restore", async () => {
  const { dir, file, db, keyFile } = fixture();
  expect(existsSync("scripts/updater/storage.ts")).toBe(true);
  const { snapshot, restore } = await import("../scripts/updater/storage");
  const dest = join(dir, "private");
  db.exec("CREATE TABLE marker(v); INSERT INTO marker VALUES(1)");
  expect(statSync(file + "-wal").size).toBeGreaterThan(0);
  const receipt = snapshot(file, keyFile, dest);
  expect(statSync(receipt.path).mode & 0o777).toBe(0o600);
  expect(() => snapshot(file, keyFile, dest)).toThrow();
  db.exec("INSERT INTO marker VALUES(2)");
  db.close();
  const read = (path: string) => {
    const d = new Database(path, { readonly: true });
    try {
      return d.query("SELECT v FROM marker").values();
    } finally {
      d.close();
    }
  };
  expect(read(receipt.path)).toEqual([[1]]);
  expect(() => restore(file, keyFile, { ...receipt, sha: "invalid" })).toThrow();
  expect(read(file)).toEqual([[1], [2]]);
  const old = restore(file, keyFile, receipt);
  expect(read(file)).toEqual([[1]]);
  expect(read(old)).toEqual([[1], [2]]);
  symlinkSync(file, join(dir, "unsafe"));
  expect(() => snapshot(join(dir, "unsafe"), keyFile, join(dir, "out"))).toThrow();
});

test("restore refuses a busy WAL without replacing the live database", async () => {
  const { dir, db, file, keyFile } = fixture();
  const { snapshot, restore } = await import("../scripts/updater/storage");
  const receipt = snapshot(file, keyFile, join(dir, "private"));
  const before = statSync(file).ino;
  db.exec("BEGIN IMMEDIATE");
  try {
    expect(() => restore(file, keyFile, receipt)).toThrow();
    expect(statSync(file).ino).toBe(before);
  } finally {
    db.exec("ROLLBACK");
    db.close();
  }
});

test("restore refuses a dangling sidecar even when its target is missing", async () => {
  const { dir, db, file, keyFile } = fixture();
  const { snapshot, restore } = await import("../scripts/updater/storage");
  db.close();
  const receipt = snapshot(file, keyFile, join(dir, "private"));
  const before = statSync(file).ino;
  const missing = join(dir, "missing");
  symlinkSync(missing, file + "-journal");
  expect(() => restore(file, keyFile, receipt)).toThrow();
  expect(statSync(file).ino).toBe(before);
  expect(existsSync(missing)).toBe(false);
});

// Kill only disposable children. The original SQLite connection is gone, but its committed
// WAL is deliberately left on disk, just as it can be after a failed migration.
for (const boundary of ["before", "after"]) {
  test(`restore survives interruption ${boundary} the atomic replacement with committed WAL`, async () => {
    const { dir, db, file, keyFile } = fixture();
    const { snapshot, restore } = await import("../scripts/updater/storage");
    db.exec("CREATE TABLE marker(v); INSERT INTO marker VALUES(1)");
    db.close();
    const receipt = snapshot(file, keyFile, join(dir, "private"));
    const child = (code: string) => {
      const p = Bun.spawnSync([process.execPath, "--no-env-file", "-e", code], {
        env: { FILE: file, KEY_FILE: keyFile, BOUNDARY: boundary, RECEIPT: JSON.stringify(receipt) },
      });
      expect(p.signalCode, p.stderr.toString()).toBe("SIGKILL");
    };
    child(`
      import { Database } from "bun:sqlite";
      const db = new Database(process.env.FILE, { create: false, readwrite: true });
      db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; INSERT INTO marker VALUES(2)");
      process.kill(process.pid, "SIGKILL");
    `);
    const wal = readFileSync(file + "-wal");
    expect(wal.length).toBeGreaterThan(0);
    child(`
      import { mock } from "bun:test";
      import * as fs from "node:fs";
      const { FILE, KEY_FILE, RECEIPT, BOUNDARY } = process.env;
      const rename = fs.renameSync;
      mock.module("node:fs", () => ({ ...fs, renameSync(from, to) {
        if (to === FILE && BOUNDARY === "before") process.kill(process.pid, "SIGKILL");
        rename(from, to);
        if (to === FILE && BOUNDARY === "after") process.kill(process.pid, "SIGKILL");
      }}));
      const { restore } = await import("./scripts/updater/storage.ts");
      restore(FILE, KEY_FILE, JSON.parse(RECEIPT));
    `);
    const dirs = readdirSync(dir).filter((path) => path.startsWith(".recovery-"));
    expect(dirs).toHaveLength(1);
    const failed = join(dir, dirs[0]);
    const prior = join(failed, "argus.db");
    expect(JSON.parse(readFileSync(join(failed, "swap.json"), "utf8"))).toMatchObject({ file, sha: receipt.sha });
    expect(readFileSync(prior + "-wal").equals(wal)).toBe(true);
    expect(existsSync(file)).toBe(true);
    const markers = (path: string) => {
      const connection = new Database(path, { readonly: true, create: false });
      try {
        expect(connection.query("PRAGMA integrity_check").values()).toEqual([["ok"]]);
        return connection.query("SELECT v FROM marker ORDER BY v").values();
      } finally {
        connection.close();
      }
    };
    expect(markers(file)).toEqual(boundary === "before" ? [[1], [2]] : [[1]]);
    expect(markers(prior)).toEqual([[1], [2]]);
    restore(file, keyFile, receipt);
    expect(markers(file)).toEqual([[1]]);
    expect(markers(prior)).toEqual([[1], [2]]);
  });
}
