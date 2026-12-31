import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-csv-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);
const pluginsBefore = process.env.ARGUS_PLUGINS_DIR;
process.env.ARGUS_PLUGINS_DIR = join(dir, "plugins");
mkdirSync(process.env.ARGUS_PLUGINS_DIR);
writeFileSync(
  join(process.env.ARGUS_PLUGINS_DIR, "short-table.json"),
  JSON.stringify({
    apiVersion: "argus.report/v1",
    id: "short-table",
    version: "1.0.0",
    name: "Short table",
    category: "identity",
    description: "A custom plugin whose table holds 25 rows.",
    requiredPermissions: ["User.Read.All"],
    baselineSupport: false,
    query: { endpoint: "/users", columns: ["userPrincipalName"], rowLimit: 25 },
  }),
);

const downloadRoute = await import("../src/app/api/executions/[id]/download/route");
const { default: RunPage } = await import("../src/app/runs/[id]/page");
const { RowsTable } = await import("../src/components/runs/run-parts");
const { getDeclarativeEntry, reloadReports } = await import("../src/services/reports/registry");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { executionRowsDao } = await import("../src/db/dao/execution-rows");
const { settingsDao } = await import("../src/db/dao/settings");
const { attachmentHeader, runFileName } = await import("../src/lib/export");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");

let jobId = "";
let withRows = "";
let noRows = "";

beforeAll(() => {
  runMigrations();
  reloadReports(); // other test files may have loaded the catalog without this plugin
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
  if (pluginsBefore === undefined) delete process.env.ARGUS_PLUGINS_DIR;
  else process.env.ARGUS_PLUGINS_DIR = pluginsBefore;
  reloadReports();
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

describe("the name of a downloaded run", () => {
  /** The name a browser saves: `filename*`, decoded. */
  const savedAs = (res: Response) => decodeURIComponent(res.headers.get("content-disposition")!.split("filename*=UTF-8''")[1]);
  const runOf = (name: string, startedAt: string) => {
    const job = jobsDao.create({ name, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" }).id;
    return executionsDao.create({ jobId: job, status: "success", startedAt, recordsProcessed: 0 }).id;
  };

  test("is the job's name and the day of the run in the timezone from Settings, for both files", async () => {
    const id = runOf("Risky users", "2026-03-04T23:30:00.000Z");
    const before = settingsDao.get().timezone;
    try {
      settingsDao.update({ timezone: "UTC" });
      expect(savedAs(await download(id))).toBe("argus-Risky-users-2026-03-04.csv");
      settingsDao.update({ timezone: "Asia/Jerusalem" });
      expect(savedAs(await download(id))).toBe("argus-Risky-users-2026-03-05.csv");
      expect(savedAs(await download(id, "html"))).toBe("argus-Risky-users-2026-03-05.html");
    } finally {
      settingsDao.update({ timezone: before });
    }
  });

  test("keeps a Hebrew name, with a plain name for tools that can't read it", async () => {
    const res = await download(runOf("משתמשים בסיכון", "2026-03-04T12:00:00.000Z"));
    expect(savedAs(res)).toBe("argus-משתמשים-בסיכון-2026-03-04.csv");
    expect(res.headers.get("content-disposition")).toContain('filename="argus-_______-______-2026-03-04.csv"');
  });

  test("has no characters a file name can't have", () => {
    const name = (job: string) => runFileName(job, "2026-03-04T12:00:00.000Z", "UTC");
    expect(name('A/B\\C: "x" <y>|z?*')).toBe("argus-A-B-C-x-y-z-2026-03-04");
    expect(name("..\n hidden\u202e\u0000\ud800")).toBe("argus-hidden-2026-03-04");
    expect(name("...")).toBe("argus-run-2026-03-04");
    const long = name("😀".repeat(120));
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(217);
    expect(long).toBe(`argus-${"😀".repeat(50)}-2026-03-04`);
  });

  test("can't break out of the header", () => {
    expect(attachmentHeader(`a"b%41'(c)*.csv`)).toBe(`attachment; filename="a_b_41'(c)*.csv"; filename*=UTF-8''a%22b%2541%27%28c%29%2A.csv`);
  });
});

/** The rows table of a run's page, with what the page passes to it, as text. */
async function pageTable(id: string): Promise<string> {
  const find = (node: ReactNode): ReactElement | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
    return node.type === RowsTable ? node : find(node.props.children);
  };
  const page = (await RunPage({ params: Promise.resolve({ id }) })) as ReactElement;
  const table = find((page.type as (props: unknown) => ReactNode)(page.props));
  if (!table) throw new Error("no rows table on the page");
  return renderToStaticMarkup(table).replace(/<[^>]+>/g, " ");
}

describe("the page of a run", () => {
  /** A run as v0.9.1 left it: the rows its table showed, and no count of the rows found. */
  const oldRun = (found: number, kept: number, job = jobId) => {
    const id = executionsDao.create({ jobId: job, status: "success", startedAt: new Date().toISOString(), recordsProcessed: found }).id;
    executionRowsDao.insertMany(Array.from({ length: kept }, (_, i) => ({ id: crypto.randomUUID(), executionId: id, jobId: job, rowKey: `k${i}`, rowData: { user: `u${i}` } })));
    return id;
  };

  test("an old run that kept all its rows doesn't say some are missing, whatever its main number", async () => {
    const text = await pageTable(oldRun(500, 30));
    expect(text).toContain("u29");
    expect(text).not.toContain("Showing");
    expect(text).not.toContain("kept only");
  });

  test("an old run that kept 50 of its rows says so", async () => {
    expect(await pageTable(oldRun(60, 50))).toContain("kept only the first 50 rows");
  });

  test("a run with more rows than the page shows still gives the full number", async () => {
    expect(await pageTable(withRows)).toContain("Showing 50 of 60");
  });

  test("an old run cut at its plugin's own rowLimit says so, on the page and in the file name", async () => {
    expect(getDeclarativeEntry("short-table")?.spec.query.rowLimit).toBe(25);
    const job = jobsDao.create({ name: "short", reportType: "short-table", scheduleType: "preset", schedulePreset: "daily" }).id;
    const cut = oldRun(60, 25, job);
    expect(await pageTable(cut)).toContain("kept only the first 25 rows");
    expect((await download(cut)).headers.get("content-disposition")).toContain("-first-25-rows-only.csv");
    const whole = oldRun(25, 25, job);
    expect(await pageTable(whole)).not.toContain("kept only");
    expect((await download(whole)).headers.get("content-disposition")).not.toContain("only");
  });
});
