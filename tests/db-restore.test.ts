import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Restore a snapshot the way docs/04-Guides/BACKUPS.md tells an admin to, then
// check that Argus opens it as its live database with everything still there.

const dir = mkdtempSync(join(tmpdir(), "argus-restore-"));
const dbPath = join(dir, "argus.db");
const MASTER_KEY = "a".repeat(64);
const OTHER_KEY = "f".repeat(64);
process.env.ARGUS_DB_PATH = dbPath;
process.env.ARGUS_MASTER_KEY = MASTER_KEY;
delete process.env.ARGUS_BACKUP_DIR;

const { closeDb, getRawDb } = await import("../src/db/client");
const { runMigrations, pendingMigrationCount } = await import("../src/db/migrate");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { vaultService } = await import("../src/services/vault/vault");
const { createDbBackup } = await import("../src/services/db-backup");
const { encryptFile } = await import("../src/services/backup-remote/encrypt");

const repoRoot = resolve(import.meta.dir, "..");
const SECRET = "contoso-client-secret-1";

let snapshot = "";
let jobId = "";
let runId = "";

/** Leave the live WAL files behind, as a hard stop of the container can. */
function leaveStaleWal(wal: Buffer[]): void {
  ["-wal", "-shm"].forEach((ext, i) => writeFileSync(dbPath + ext, wal[i]));
}

/** The documented steps: stop Argus, replace the file, delete -wal/-shm, start again. */
function restoreFrom(file: string): void {
  const wal = ["-wal", "-shm"].map((ext) => readFileSync(dbPath + ext));
  // Stopping Argus ends the process. Here the connection must really close: a plain
  // close() waits for cached statements and keeps its file lock (seen on Linux).
  getRawDb().close(true);
  closeDb();
  leaveStaleWal(wal);
  copyFileSync(file, dbPath);
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  // Start-up runs migrations (container/entrypoint.sh) before the app opens the database.
  runMigrations();
}

/** Work done after the snapshot that the restore must undo. */
function changeData(tag: string): void {
  jobsDao.delete(jobId);
  jobsDao.create({ name: `after-snapshot-${tag}`, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });
  vaultService.set("clientSecret", `changed-${tag}`);
  expect(jobsDao.findById(jobId)).toBeUndefined();
  expect(executionsDao.findById(runId)).toBeUndefined();
}

function expectOriginalData(): void {
  expect(getRawDb().query("PRAGMA integrity_check").values()[0]?.[0]).toBe("ok");
  expect(pendingMigrationCount()).toBe(0);
  expect(jobsDao.findById(jobId)?.name).toBe("contoso-sign-ins");
  expect(jobsDao.count()).toBe(1); // the job added after the snapshot is gone
  const runs = executionsDao.forJob(jobId);
  expect(runs.map((r) => r.id)).toEqual([runId]);
  expect(runs[0].recordsProcessed).toBe(12);
  expect(vaultService.get("clientSecret")).toBe(SECRET);
  expect(vaultService.get("tenantId")).toBe("00000000-0000-0000-0000-000000000001");
}

function decryptWithCli(input: string, output: string, key: string) {
  return Bun.spawnSync([process.execPath, "run", "scripts/db-backup.ts", "--decrypt", input, output], {
    cwd: repoRoot,
    env: { ...process.env, ARGUS_MASTER_KEY: key, ARGUS_DB_PATH: join(dir, "cli", "argus.db") },
    stdout: "pipe",
    stderr: "pipe",
  });
}

beforeAll(() => {
  runMigrations();
  const job = jobsDao.create({ name: "contoso-sign-ins", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });
  jobId = job.id;
  runId = executionsDao.create({
    jobId,
    status: "success",
    startedAt: "2026-06-01T03:00:00.000Z",
    endedAt: "2026-06-01T03:00:05.000Z",
    recordsProcessed: 12,
  }).id;
  vaultService.set("tenantId", "00000000-0000-0000-0000-000000000001");
  vaultService.set("clientSecret", SECRET);
  snapshot = createDbBackup("manual", new Date("2026-06-01T04:00:00Z"))!.path;
});

afterAll(() => {
  process.env.ARGUS_MASTER_KEY = MASTER_KEY;
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("restoring a backup", () => {
  test("a local snapshot brings back jobs, run history and saved credentials", () => {
    changeData("local");
    restoreFrom(snapshot);
    expectOriginalData();
  });

  test("an encrypted off-server copy restores the same way after decrypting it", () => {
    const enc = join(dir, "argus-20260601T040000Z-manual.db.enc");
    encryptFile(snapshot, enc);
    expect(readFileSync(enc).includes(Buffer.from(SECRET))).toBe(false);

    changeData("remote");
    const decrypted = join(dir, "downloaded.db");
    const r = decryptWithCli(enc, decrypted, MASTER_KEY);
    expect(r.exitCode).toBe(0);
    expect(readFileSync(decrypted).equals(readFileSync(snapshot))).toBe(true);

    restoreFrom(decrypted);
    expectOriginalData();
  });

  test("an encrypted copy cannot be decrypted with a different master key", () => {
    const enc = join(dir, "other-key.db.enc");
    encryptFile(snapshot, enc);
    const out = join(dir, "other-key.db");
    const r = decryptWithCli(enc, out, OTHER_KEY);
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain("wrong master key");
    expect(existsSync(out)).toBe(false);
  });

  test("with a different master key the data opens but saved credentials fail clearly", () => {
    restoreFrom(snapshot);
    process.env.ARGUS_MASTER_KEY = OTHER_KEY;
    try {
      expect(jobsDao.findById(jobId)?.name).toBe("contoso-sign-ins");
      expect(() => vaultService.get("clientSecret")).toThrow(/wrong master key/);
    } finally {
      process.env.ARGUS_MASTER_KEY = MASTER_KEY;
    }
    expect(vaultService.get("clientSecret")).toBe(SECRET);
  });
});
