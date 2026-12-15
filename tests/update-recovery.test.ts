import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
    CREATE TABLE executions(ended_at); CREATE TABLE automation_runs(ended_at); CREATE TABLE vault(value,iv,tag);
    CREATE TABLE __drizzle_migrations(created_at,hash); INSERT INTO __drizzle_migrations VALUES(1,'test');`);
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const value = Buffer.concat([cipher.update("synthetic vault row"), cipher.final()]);
  db.run("INSERT INTO vault VALUES(?,?,?)", [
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
    db.exec("DELETE FROM agent_runs; INSERT INTO vault SELECT value,iv,'invalid' FROM vault");
    expect(inspect()).toBe(2);
    db.exec("DELETE FROM vault WHERE tag='invalid'");
    db.close();
    writeFileSync(keyFile, randomBytes(32).toString("hex"));
    expect(inspect()).toBe(2);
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
