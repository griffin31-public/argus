import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-csv-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const downloadRoute = await import("../src/app/api/executions/[id]/download/route");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { executionRowsDao } = await import("../src/db/dao/execution-rows");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");

let jobId = "";
let withRows = "";
let noRows = "";

beforeAll(() => {
  runMigrations();
  jobId = jobsDao.create({ name: "csv", reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" }).id;
  const startedAt = new Date().toISOString();
  withRows = executionsDao.create({ jobId, status: "success", startedAt, recordsProcessed: 3 }).id;
  noRows = executionsDao.create({ jobId, status: "success", startedAt, recordsProcessed: 0 }).id;
  // 60 rows: more than the run page shows (50), all of them belong in the file.
  executionRowsDao.insertMany(
    Array.from({ length: 60 }, (_, i) => ({
      id: crypto.randomUUID(),
      executionId: withRows,
      jobId,
      rowKey: `k${i}`,
      rowData: (i === 1 ? { user: "=HYPERLINK(\"x\")", count: i, extra: "late, column" } : { user: `user${i}@contoso.com`, count: i }) as Record<string, string | number>,
    })),
  );
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const download = (id: string, format = "csv") =>
  downloadRoute.GET(new Request(`http://t/api/executions/${id}/download?format=${format}`), { params: Promise.resolve({ id }) });

/** The body as sent, BOM included: newer Bun versions drop a leading BOM in `Response.text()`, as the Fetch spec says. */
const rawText = async (res: Response) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());

describe("GET /api/executions/:id/download?format=csv", () => {
  test("holds every row the run found, one line each, with all columns", async () => {
    const res = await download(withRows);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await rawText(res);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).split("\r\n");
    expect(lines[0]).toBe("user,count,extra");
    expect(lines).toHaveLength(61);
    expect(lines[1]).toBe("user0@contoso.com,0,");
    // A cell that starts like a spreadsheet formula is made plain text.
    expect(lines[2]).toBe(`"'=HYPERLINK(""x"")",1,"late, column"`);
    expect(lines[60]).toBe("user59@contoso.com,59,");
  });

  test("a run that kept only its first rows says so in the file name", async () => {
    const id = executionsDao.create({ jobId, status: "success", startedAt: new Date().toISOString(), recordsProcessed: 60 }).id;
    executionRowsDao.insertMany(Array.from({ length: 50 }, (_, i) => ({ id: crypto.randomUUID(), executionId: id, jobId, rowKey: `k${i}`, rowData: { user: `u${i}` } })));
    expect((await download(id)).headers.get("content-disposition")).toContain("-first-50-rows-only.csv");
    expect((await download(withRows)).headers.get("content-disposition")).not.toContain("only");
  });

  test("a run from before v0.9.2 whose main number isn't its number of rows is complete", async () => {
    const id = executionsDao.create({ jobId, status: "success", startedAt: new Date().toISOString(), recordsProcessed: 500 }).id;
    executionRowsDao.insertMany(Array.from({ length: 30 }, (_, i) => ({ id: crypto.randomUUID(), executionId: id, jobId, rowKey: `k${i}`, rowData: { user: `u${i}` } })));
    expect((await download(id)).headers.get("content-disposition")).not.toContain("only");
  });

  test("a run with no stored rows still downloads its summary", async () => {
    const text = (await rawText(await download(noRows))).slice(1);
    expect(text.startsWith("key,value\r\n")).toBe(true);
    expect(text).toContain(`executionId,${noRows}`);
  });

  test("an unknown run is 404 and an unknown format is 400", async () => {
    expect((await download("nope")).status).toBe(404);
    expect((await download(withRows, "xlsx")).status).toBe(400);
  });
});
