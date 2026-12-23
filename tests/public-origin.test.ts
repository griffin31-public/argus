import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-origin-"));
const previous = process.env.ARGUS_PUBLIC_ORIGIN;
process.env.ARGUS_DB_PATH = join(dir, "argus.db");
process.env.ARGUS_MASTER_KEY = "a".repeat(64);

const { runMigrations } = await import("@/db/migrate");
const { closeDb } = await import("@/db/client");
const { seed } = await import("@/db/seed");
const { settingsDao } = await import("@/db/dao/settings");
const { buildRenderInput, renderContext } = await import("@/services/report-engine/render-input");
const { renderReport } = await import("@/services/report-engine/default-template");

const executionId = crypto.randomUUID();
/** The first email of a job, as the process with this environment would send it. */
const firstEmail = () =>
  renderReport(
    buildRenderInput({
      report: { name: "Guests" },
      summary: { count: 0, metric: 0, rows: [], variables: {} } as never,
      previousCount: null,
      incomplete: false,
      executionId,
      decisionReason: "First run",
      context: renderContext("Contoso"),
    }),
  );
/** What the web container does at start. */
function startWeb(origin?: string) {
  if (origin === undefined) delete process.env.ARGUS_PUBLIC_ORIGIN;
  else process.env.ARGUS_PUBLIC_ORIGIN = origin;
  seed();
  delete process.env.ARGUS_PUBLIC_ORIGIN; // the worker container never gets it
}

beforeAll(() => runMigrations());
beforeEach(() => startWeb());
afterAll(() => {
  if (previous === undefined) delete process.env.ARGUS_PUBLIC_ORIGIN;
  else process.env.ARGUS_PUBLIC_ORIGIN = previous;
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("the public address reaches the separate worker", () => {
  test("a worker without ARGUS_PUBLIC_ORIGIN links to the address the web container saved", () => {
    expect(firstEmail()).not.toContain("href=\"https://argus.example.test");
    startWeb("https://ARGUS.example.test:8443/");
    expect(settingsDao.get().publicOrigin).toBe("https://argus.example.test:8443");
    expect(firstEmail()).toContain(`href="https://argus.example.test:8443/runs/${executionId}"`);
  });

  test("its own ARGUS_PUBLIC_ORIGIN wins", () => {
    startWeb("https://saved.example.test");
    process.env.ARGUS_PUBLIC_ORIGIN = "https://own.example.test";
    expect(firstEmail()).toContain(`href="https://own.example.test/runs/${executionId}"`);
  });

  test("removing the setting, or a bad value, clears the saved address and still starts", () => {
    for (const next of [undefined, "", "http://unsafe.test", "https://user:secret@unsafe.test"]) {
      startWeb("https://saved.example.test");
      startWeb(next);
      expect(settingsDao.get().publicOrigin).toBeNull();
      expect(firstEmail()).not.toContain("saved.example.test");
    }
  });
});
