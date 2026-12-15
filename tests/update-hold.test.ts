import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

const dir = mkdtempSync(join(tmpdir(), "argus-hold-"));
process.env.ARGUS_DB_PATH = join(dir, "argus.db");
const marker = join(dir, "update/maintenance");
mkdirSync(marker, { recursive: true });
writeFileSync(join(marker, "owner"), "a".repeat(32));
const { proxy } = await import("../src/proxy");
test("maintenance refuses new work and login, leaving only health and authenticated status", async () => {
  const status = async (path: string, method = "GET") =>
    (await proxy(new NextRequest("http://example.invalid" + path, { method }))).status;
  expect(await status("/login")).toBe(503);
  expect(await status("/api/system/update", "POST")).toBe(503);
  expect(await status("/api/health")).toBe(200);
  expect(await status("/api/system/update")).toBe(401);
});

test("held workers do not claim queued work before acknowledgement", async () => {
  const { getRawDb } = await import("../src/db/client");
  const { runMigrations } = await import("../src/db/migrate");
  runMigrations();
  const { tick, createWorker } = await import("../src/services/worker");
  const { runQueueDao } = await import("../src/db/dao/run-queue");
  const { spyOn } = await import("bun:test");
  const claim = spyOn(runQueueDao, "claim");
  try {
    await tick(createWorker());
    expect(claim).not.toHaveBeenCalled();
    expect(await Bun.file(join(marker, "drained")).text()).toBe("a".repeat(32));
    expect(getRawDb().query("SELECT count(*) FROM run_queue").values()).toEqual([[0]]);
  } finally {
    claim.mockRestore();
  }
});

test("a restart with lost data cannot reseed over a known installation", () => {
  const root = mkdtempSync(join(tmpdir(), "argus-bootstrap-"));
  const file = join(root, "app.db");
  const backups = join(root, "backups");
  mkdirSync(backups);
  writeFileSync(join(root, "bun"), '#!/bin/sh\nprintf "started" > "$ARGUS_DB_PATH"\n', { mode: 0o700 });
  const start = (role: string) =>
    Bun.spawnSync(["sh", "container/entrypoint.sh", "true"], {
      env: {
        PATH: `${root}:/bin`,
        ARGUS_MASTER_KEY: "test",
        ARGUS_PROCESS_ROLE: role,
        ARGUS_DB_PATH: file,
        ARGUS_BACKUP_DIR: backups,
      },
    }).exitCode;
  expect(start("all")).toBe(0);
  expect(start("all")).toBe(0);
  expect(start("worker")).toBe(0);
  renameSync(file, file + ".saved");
  expect(start("all")).toBe(1);
  expect(existsSync(file)).toBe(false);
  expect(start("worker")).toBe(1);
});

test("a worker, an empty database or a leftover journal cannot bootstrap", () => {
  for (const kind of ["worker", "empty", "-journal", "-wal", "-shm"]) {
    const root = mkdtempSync(join(tmpdir(), "argus-empty-"));
    const file = join(root, "app.db");
    writeFileSync(join(root, "bun"), "#!/bin/sh\nexit 42\n", { mode: 0o700 });
    if (kind !== "worker") writeFileSync(file + (kind === "empty" ? "" : kind), "");
    const result = Bun.spawnSync(["sh", "container/entrypoint.sh", "true"], {
      env: {
        PATH: `${root}:/bin`,
        ARGUS_MASTER_KEY: "test",
        ARGUS_DB_PATH: file,
        ARGUS_PROCESS_ROLE: kind === "worker" ? "worker" : "all",
      },
    });
    expect(result.exitCode, kind).toBe(1);
  }
});

test("existing-install entrypoint refuses a missing database before running migrations", () => {
  writeFileSync(join(dir, "bun"), '#!/bin/sh\nprintf "seeded" > "$ARGUS_DB_PATH"\n', { mode: 0o700 });
  for (const existing of ["1", "0"]) {
    const p = Bun.spawnSync(["sh", "container/entrypoint.sh", "true"], {
      env: {
        PATH: `${dir}:/bin`,
        ARGUS_MASTER_KEY: "test",
        ARGUS_EXISTING_INSTALL: existing,
        ARGUS_DB_PATH: join(dir, "missing"),
      },
    });
    expect(p.exitCode).toBe(existing === "1" ? 1 : 0);
  }
});
