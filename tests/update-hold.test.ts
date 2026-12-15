import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

test("existing-install entrypoint refuses a missing database before running migrations", () => {
  writeFileSync(join(dir, "bun"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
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
