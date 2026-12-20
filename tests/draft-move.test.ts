import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A submitted draft keeps its files, shows its pull request, and moves to the catalog once its report is there.
const dir = mkdtempSync(join(tmpdir(), "argus-draft-move-"));
const drafts = join(dir, "community-drafts");
mkdirSync(drafts);
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "0".repeat(64);
process.env.ARGUS_COMMUNITY_DRAFTS_DIR = drafts;

const { getCommunityDraft, listCatalogDrafts } = await import("../src/services/reports/registry");
const { jobsDao } = await import("../src/db/dao/jobs");
const { executionsDao } = await import("../src/db/dao/executions");
const { auditDao } = await import("../src/db/dao/audit");
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const moveRoute = await import("../src/app/api/catalog/drafts/[id]/move/route");
const { requiredRole } = await import("../src/lib/auth/roles");

const SRC = join(process.cwd(), "community-reports");
const CATALOG_ID = "users-without-manager";
const NEW_ID = "brand-new-draft";
const PR = "https://github.com/griffin31-public/argus/pull/4242";

function writeDraft(id: string, version: string, pr?: string) {
  const yaml = readFileSync(join(SRC, `${CATALOG_ID}.yaml`), "utf8")
    .replace(`id: ${CATALOG_ID}`, `id: ${id}`)
    .replace(/^version: .*$/m, `version: ${version}`);
  writeFileSync(join(drafts, `${id}.yaml`), yaml);
  writeFileSync(join(drafts, `${id}.md`), readFileSync(join(SRC, `${CATALOG_ID}.md`), "utf8"));
  if (pr !== undefined) writeFileSync(join(drafts, `${id}.pr`), pr);
}

const move = (id: string) =>
  moveRoute.POST(new Request(`http://t/api/catalog/drafts/${id}/move`, { method: "POST", headers: { "x-argus-user": "rohi" } }), {
    params: Promise.resolve({ id }),
  });

function draftJob(id: string) {
  return jobsDao.create({ name: `Draft: ${id}`, reportType: `draft:${id}`, scheduleType: "preset", schedulePreset: "daily" });
}

beforeAll(() => runMigrations());
afterAll(() => {
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

describe("submitted drafts", () => {
  test("show the pull request from <id>.pr, only when it is an Argus pull request", () => {
    writeDraft(NEW_ID, "1.0.0", `${PR}\n`);
    expect(getCommunityDraft(NEW_ID)?.submittedPr).toBe(PR);
    writeFileSync(join(drafts, `${NEW_ID}.pr`), "https://evil.example/pull/1");
    expect(getCommunityDraft(NEW_ID)?.submittedPr).toBeUndefined();
    writeFileSync(join(drafts, `${NEW_ID}.pr`), PR);
  });

  test("a new report is not in the catalog yet, so it can't move", async () => {
    expect(getCommunityDraft(NEW_ID)?.inCatalogNow).toBe(false);
    const res = await move(NEW_ID);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("not in the catalog yet");
  });

  test("a change at a newer version than the catalog waits for the release", async () => {
    writeDraft(CATALOG_ID, "1.1.0", PR);
    const d = listCatalogDrafts().find((x) => x.id === CATALOG_ID)!;
    expect(d).toMatchObject({ inCatalog: true, inCatalogNow: false, submittedPr: PR });
    const res = await move(CATALOG_ID);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("older version");
  });

  test("once the catalog has it, Move to catalog switches its jobs, keeps their history and deletes the draft", async () => {
    writeDraft(CATALOG_ID, "1.0.0", PR);
    expect(getCommunityDraft(CATALOG_ID)?.inCatalogNow).toBe(true);
    const job = draftJob(CATALOG_ID);
    const other = draftJob(NEW_ID);
    executionsDao.create({ jobId: job.id, status: "success", startedAt: new Date().toISOString(), trigger: "manual", deliveryStatus: "not_attempted" });

    const res = await move(CATALOG_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.jobs).toEqual([{ id: job.id, name: CATALOG_ID }]);
    expect(body.data.files.sort()).toEqual([`${CATALOG_ID}.md`, `${CATALOG_ID}.pr`, `${CATALOG_ID}.yaml`]);

    expect(jobsDao.findById(job.id)).toMatchObject({ reportType: CATALOG_ID, name: CATALOG_ID });
    expect(executionsDao.latestByJobIds([job.id]).get(job.id)).toBeDefined();
    expect(jobsDao.findById(other.id)?.reportType).toBe(`draft:${NEW_ID}`);
    expect(existsSync(join(drafts, `${CATALOG_ID}.yaml`))).toBe(false);
    expect(auditDao.list(5).some((e) => e.action === "community.draft_move")).toBe(true);
  });

  test("moving needs an admin, and a draft that exists", async () => {
    expect(requiredRole("POST", `/api/catalog/drafts/${CATALOG_ID}/move`)).toBe("admin");
    expect((await move("nope")).status).toBe(404);
  });
});
