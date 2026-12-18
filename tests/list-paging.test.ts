import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-paging-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);

const jobsRoute = await import("../src/app/api/jobs/route");
const usersRoute = await import("../src/app/api/users/route");
const { jobsDao } = await import("../src/db/dao/jobs");
const { usersDao } = await import("../src/db/dao/users");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb, getRawDb } = await import("../src/db/client");

beforeAll(() => {
  runMigrations();
  for (let i = 0; i < 7; i++) {
    jobsDao.create({ name: `job ${i}`, reportType: "sign-in-anomalies", scheduleType: "preset", schedulePreset: "daily" });
  }
  // Two jobs with the same created time: the id breaks the tie, so neither is skipped or repeated.
  getRawDb().query("UPDATE jobs SET created_at = '2026-01-01T00:00:00.000Z' WHERE name IN ('job 2', 'job 3')").run();
  for (const u of ["carol", "alice", "erin", "bob", "dave"]) usersDao.create(u, "x");
});
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

async function get(route: { GET: (r: Request) => Promise<Response> }, url: string) {
  const res = await route.GET(new Request(url));
  return { status: res.status, body: await res.json() };
}

async function walk(route: { GET: (r: Request) => Promise<Response> }, base: string, limit: number) {
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const { body } = await get(route, `${base}?limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
    expect(body.success).toBe(true);
    expect(body.data.length).toBeLessThanOrEqual(limit);
    seen.push(...body.data.map((x: { id: string }) => x.id));
    cursor = body.meta.nextCursor;
    expect(body.meta.hasMore).toBe(cursor !== null);
    pages++;
  } while (cursor && pages < 20);
  return { seen, pages };
}

describe("GET /api/jobs paging", () => {
  test("without limit or cursor every job comes back, as before", async () => {
    const { body } = await get(jobsRoute, "http://t/api/jobs");
    expect(body.data).toHaveLength(7);
    expect(body.meta.total).toBe(7);
    expect(body.meta.nextCursor).toBeUndefined();
  });

  test("pages walk every job once, in the same order as the full list", async () => {
    const all = (await get(jobsRoute, "http://t/api/jobs")).body.data.map((j: { id: string }) => j.id);
    const { seen, pages } = await walk(jobsRoute, "http://t/api/jobs", 2);
    expect(pages).toBe(4);
    expect(seen).toEqual(all);
  });

  test("first page carries total and lastExecution", async () => {
    const { body } = await get(jobsRoute, "http://t/api/jobs?limit=3");
    expect(body.meta.total).toBe(7);
    expect(body.meta.limit).toBe(3);
    expect(body.data[0]).toHaveProperty("lastExecution", null);
  });

  test("a bad limit or cursor is a 400", async () => {
    expect((await get(jobsRoute, "http://t/api/jobs?limit=0")).status).toBe(400);
    expect((await get(jobsRoute, "http://t/api/jobs?limit=501")).status).toBe(400);
    expect((await get(jobsRoute, "http://t/api/jobs?limit=abc")).status).toBe(400);
    expect((await get(jobsRoute, "http://t/api/jobs?cursor=nope")).status).toBe(400);
  });
});

describe("GET /api/users paging", () => {
  test("without limit every account comes back", async () => {
    const { body } = await get(usersRoute, "http://t/api/users");
    expect(body.data.map((u: { username: string }) => u.username)).toEqual(["alice", "bob", "carol", "dave", "erin"]);
  });

  test("pages walk every account once, by username", async () => {
    const { seen, pages } = await walk(usersRoute, "http://t/api/users", 2);
    expect(pages).toBe(3);
    const all = (await get(usersRoute, "http://t/api/users")).body.data.map((u: { id: string }) => u.id);
    expect(seen).toEqual(all);
  });

  test("pages never carry password hashes", async () => {
    const { body } = await get(usersRoute, "http://t/api/users?limit=5");
    expect(body.meta.total).toBe(5);
    for (const u of body.data) expect(u).not.toHaveProperty("passwordHash");
  });
});
