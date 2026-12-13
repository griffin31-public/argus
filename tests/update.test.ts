import { describe, test, expect, beforeAll, afterAll, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-update-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "c3".repeat(32);

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
process.env.ARGUS_COMMIT = OLD;
process.env.ARGUS_COMMIT_DATE = "2026-12-01T10:00:00Z";
process.env.ARGUS_BRANCH = "main";

const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { settingsDao } = await import("../src/db/dao/settings");
const { auditDao } = await import("../src/db/dao/audit");
const { interpretCompare, upgradeNotesFromPatch, runUpdateCheck, updateCheckDue } = await import(
  "../src/services/update/check"
);
const { readUpdateStatus, writeUpdateRequest, readUpdater, updateDir, readUpdateLog } = await import(
  "../src/services/update/host"
);
const { blockReason, updateView } = await import("../src/services/update/view");
const { buildInfo } = await import("../src/services/update/build-info");
const route = await import("../src/app/api/system/update/route");

const updDir = updateDir();
const realFetch = globalThis.fetch;

beforeAll(() => {
  runMigrations();
  mkdirSync(updDir, { recursive: true });
});
afterAll(() => {
  globalThis.fetch = realFetch;
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const f of ["update-request.json", "update-status.json", "updater.json", "update.log"]) {
    rmSync(join(updDir, f), { force: true });
  }
  settingsDao.update({ updateCheck: null, updateCheckEnabled: true });
  process.env.ARGUS_UPDATE_CHECK = "on";
  process.env.ARGUS_BRANCH = "main";
});

const CHANGELOG_PATCH = [
  "@@ -6,6 +6,12 @@",
  " ## [Unreleased]",
  " ",
  "+**Upgrading: sign-in changes.** Migration 0035 runs on the first start.",
  "+Read this before you update.",
  "+",
  "+- **Operators become Viewers.**",
  "+### Added",
  "+- Something new",
  " ### Changed",
].join("\n");

function compareBody() {
  return {
    status: "ahead",
    ahead_by: 2,
    behind_by: 0,
    commits: [
      { sha: "c".repeat(40), commit: { message: "First change\n\nbody", committer: { date: "2026-12-05T10:00:00Z" } } },
      { sha: NEW, commit: { message: "Second change", committer: { date: "2026-12-12T10:00:00Z" } } },
    ],
    files: [
      { filename: "drizzle/0036_giant_legion.sql", status: "added" },
      { filename: "drizzle/meta/0036_snapshot.json", status: "added" },
      { filename: "src/x.ts", status: "modified" },
      { filename: "CHANGELOG.md", status: "modified", patch: CHANGELOG_PATCH },
    ],
  };
}

function mockGitHub(status: number, body: unknown = {}) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

const asAdmin = (init: RequestInit = {}) => ({ ...init, headers: { "x-argus-role": "admin", "x-argus-user": "rohi", ...(init.headers ?? {}) } });
const asViewer = (init: RequestInit = {}) => ({ ...init, headers: { "x-argus-role": "viewer", "x-argus-user": "vic", ...(init.headers ?? {}) } });
const post = (body: unknown, who = asAdmin) =>
  route.POST(new Request("http://t/api/system/update", who({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })));

describe("build info", () => {
  test("reads the build-time commit, date and branch", () => {
    expect(buildInfo()).toEqual({ commit: OLD, shortCommit: "aaaaaaa", date: "2026-12-01T10:00:00.000Z", branch: "main" });
  });
  test("ignores a commit that isn't a full id", () => {
    process.env.ARGUS_COMMIT = "not-a-commit";
    expect(buildInfo().commit).toBeNull();
    process.env.ARGUS_COMMIT = OLD;
  });
});

describe("upgrade notes", () => {
  test("takes the added **Upgrading blocks up to the next heading", () => {
    expect(upgradeNotesFromPatch(CHANGELOG_PATCH)).toBe(
      "**Upgrading: sign-in changes.** Migration 0035 runs on the first start.\nRead this before you update.\n\n- **Operators become Viewers.**",
    );
  });
  test("ignores Upgrading text that was already there", () => {
    expect(upgradeNotesFromPatch(" **Upgrading: old.**\n+- new line")).toBeUndefined();
    expect(upgradeNotesFromPatch(undefined)).toBeUndefined();
  });
});

describe("interpretCompare", () => {
  test("ahead: newest change first, migrations and notes counted", () => {
    const r = interpretCompare(OLD, compareBody(), "2026-12-13T08:00:00Z");
    expect(r.state).toBe("available");
    expect(r.behindBy).toBe(2);
    expect(r.latestCommit).toBe(NEW);
    expect(r.latestDate).toBe("2026-12-12T10:00:00Z");
    expect(r.changes?.map((c) => c.title)).toEqual(["Second change", "First change"]);
    expect(r.migrations).toBe(1);
    expect(r.upgradeNotes).toStartWith("**Upgrading: sign-in changes.**");
  });
  test("identical is up to date; behind or diverged is a custom build", () => {
    expect(interpretCompare(OLD, { status: "identical" }, "t").state).toBe("up-to-date");
    expect(interpretCompare(OLD, { status: "behind" }, "t").state).toBe("custom");
    expect(interpretCompare(OLD, { status: "diverged" }, "t").state).toBe("custom");
  });
  test("marks truncated when commits or files exceed GitHub compare caps", () => {
    const commitTruncated = interpretCompare(OLD, { ...compareBody(), ahead_by: 260 }, "t");
    expect(commitTruncated.truncated).toBe(true);
    expect(commitTruncated.latestCommit).toBeUndefined();

    const manyFiles = Array.from({ length: 300 }, (_, i) => ({ filename: `src/f${i}.ts`, status: "modified" }));
    expect(interpretCompare(OLD, { ...compareBody(), files: manyFiles }, "t").truncated).toBe(true);

    const patchlessChangelog = interpretCompare(
      OLD,
      { ...compareBody(), files: [{ filename: "CHANGELOG.md", status: "modified" }] },
      "t",
    );
    expect(patchlessChangelog.truncated).toBe(true);
  });
});

describe("runUpdateCheck", () => {
  test("asks GitHub's compare API for this commit against main and stores the answer", async () => {
    const calls = mockGitHub(200, compareBody());
    const r = await runUpdateCheck();
    expect(calls).toEqual([`https://api.github.com/repos/griffin31-public/argus/compare/${OLD}...main`]);
    expect(r?.state).toBe("available");
    expect(settingsDao.get().updateCheck?.latestCommit).toBe(NEW);
    expect(updateCheckDue()).toBe(false);
  });
  test("404 means a commit GitHub doesn't know; 403 and network errors mean unreachable", async () => {
    mockGitHub(404);
    expect((await runUpdateCheck())?.state).toBe("custom");
    mockGitHub(403);
    expect(await runUpdateCheck()).toMatchObject({ state: "unreachable", error: "GitHub rate limit" });
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await runUpdateCheck()).toMatchObject({ state: "unreachable", error: "Couldn't reach GitHub" });
  });
  test("does nothing when the switch or ARGUS_UPDATE_CHECK turns it off", async () => {
    const calls = mockGitHub(200, compareBody());
    settingsDao.update({ updateCheckEnabled: false });
    expect(await runUpdateCheck()).toBeNull();
    settingsDao.update({ updateCheckEnabled: true });
    process.env.ARGUS_UPDATE_CHECK = "off";
    expect(await runUpdateCheck({ force: true })).toBeNull();
    expect(calls).toHaveLength(0);
    expect(updateCheckDue()).toBe(false);
  });
  test("fetches commits/main when compare truncates commits (>250)", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.endsWith("/commits/main")) {
        return new Response(
          JSON.stringify({ sha: NEW, commit: { committer: { date: "2026-12-13T12:00:00Z" } } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ...compareBody(), ahead_by: 260 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const r = await runUpdateCheck();
    expect(calls).toEqual([
      `https://api.github.com/repos/griffin31-public/argus/compare/${OLD}...main`,
      "https://api.github.com/repos/griffin31-public/argus/commits/main",
    ]);
    expect(r?.truncated).toBe(true);
    expect(r?.latestCommit).toBe(NEW);
    expect(r?.latestDate).toBe("2026-12-13T12:00:00Z");
  });
});

describe("host files", () => {
  test("writes a request that names only a full commit", () => {
    expect(() => writeUpdateRequest("main", "rohi", updDir)).toThrow();
    expect(() => writeUpdateRequest("abc", "rohi", updDir)).toThrow();
    writeUpdateRequest(NEW, "rohi", updDir);
    const path = join(updDir, "update-request.json");
    const body = JSON.parse(readFileSync(path, "utf8"));
    expect(Object.keys(body).sort()).toEqual(["by", "requestedAt", "target"]);
    expect(body.target).toBe(NEW);
    expect(statSync(path).mode & 0o777).toBe(0o640);
  });
  test("reads the updater's status, and a stale running one as failed", () => {
    expect(readUpdateStatus(updDir)).toBeNull();
    writeFileSync(join(updDir, "update-status.json"), "{not json");
    expect(readUpdateStatus(updDir)).toBeNull();
    writeFileSync(join(updDir, "update-status.json"), JSON.stringify({ state: "weird" }));
    expect(readUpdateStatus(updDir)).toBeNull();
    const startedAt = "2026-12-13T08:00:00Z";
    writeFileSync(join(updDir, "update-status.json"), JSON.stringify({ state: "running", step: 2, steps: 5, source: "portal", startedAt }));
    expect(readUpdateStatus(updDir, Date.parse(startedAt) + 60_000)).toMatchObject({ state: "running", step: 2, source: "portal" });
    expect(readUpdateStatus(updDir, Date.parse(startedAt) + 3 * 3600_000)?.state).toBe("failed");
  });
  test("updater.json says the updater is set up", () => {
    expect(readUpdater(updDir).installed).toBe(false);
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({ unit: "argus-updater-1234abcd", installedAt: "x" }));
    expect(readUpdater(updDir)).toMatchObject({ installed: true, unit: "argus-updater-1234abcd" });
    expect(readUpdateLog(updDir)).toBeNull();
  });
});

describe("blockReason", () => {
  const base = {
    build: { commit: OLD, shortCommit: "aaaaaaa", date: null, branch: "main" },
    enabled: true,
    last: interpretCompare(OLD, compareBody(), "t"),
    updater: { installed: true },
    status: null,
    requested: false,
  };
  test("nothing blocks an install on main with the updater and news", () => {
    expect(blockReason(base)).toBeUndefined();
  });
  test("each reason, in order", () => {
    expect(blockReason({ ...base, requested: true })).toBe("running");
    expect(blockReason({ ...base, build: { ...base.build, commit: null } })).toBe("unknown-version");
    expect(blockReason({ ...base, enabled: false })).toBe("check-off");
    expect(blockReason({ ...base, last: null })).toBe("not-checked");
    expect(blockReason({ ...base, last: { ...base.last, state: "up-to-date" } })).toBe("up-to-date");
    expect(blockReason({ ...base, last: { ...base.last, state: "custom" } })).toBe("custom");
    expect(blockReason({ ...base, last: { ...base.last, state: "unreachable" } })).toBe("unreachable");
    expect(blockReason({ ...base, last: { ...base.last, truncated: true } })).toBe("truncated");
    expect(blockReason({ ...base, build: { ...base.build, branch: "dev" } })).toBe("branch");
    expect(blockReason({ ...base, build: { ...base.build, branch: "HEAD" } })).toBeUndefined();
    expect(blockReason({ ...base, updater: { installed: false } })).toBe("no-updater");
  });
});

describe("/api/system/update", () => {
  test("viewers see only what this install runs", async () => {
    settingsDao.update({ updateCheck: interpretCompare(OLD, compareBody(), "t") });
    const res = await route.GET(new Request("http://t/api/system/update", asViewer()));
    const body = await res.json();
    expect(body.data ?? body).toEqual({ build: buildInfo(), admin: false });
    expect(updateView(false).check).toBeUndefined();
  });
  test("viewers can't check, switch or update, or download the log", async () => {
    for (const b of [{ action: "check" }, { action: "setCheck", enabled: false }, { action: "update", notesRead: true }]) {
      expect((await post(b, asViewer)).status).toBe(403);
    }
    expect((await route.GET(new Request("http://t/api/system/update?log=1", asViewer()))).status).toBe(403);
  });
  test("Update now waits for the notes tick, then asks the updater for main's newest commit", async () => {
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({ unit: "u" }));
    mockGitHub(200, compareBody());
    const noTick = await post({ action: "update" });
    expect(noTick.status).toBe(400);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);

    const res = await post({ action: "update", notesRead: true, expectedCommit: NEW });
    expect(res.status).toBe(200);
    const req = JSON.parse(readFileSync(join(updDir, "update-request.json"), "utf8"));
    expect(req).toMatchObject({ target: NEW, by: "rohi" });
    const view = (await res.json()).data;
    expect(view.requested).toBe(true);
    expect(view.block).toBe("running");
    const audit = auditDao.list(5).find((a: { action: string }) => a.action === "system.update_requested");
    expect(audit).toBeDefined();

    // A second press while the first waits is refused.
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
  });
  test("Update now is refused without the updater, and when up to date", async () => {
    mockGitHub(200, compareBody());
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({ unit: "u" }));
    mockGitHub(200, { status: "identical" });
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("Update now rejects stale expectedCommit and truncated compares", async () => {
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({ unit: "u" }));
    mockGitHub(200, compareBody());
    expect((await post({ action: "update", notesRead: true, expectedCommit: "c".repeat(40) })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);

    mockGitHub(200, { ...compareBody(), files: [{ filename: "CHANGELOG.md", status: "modified" }] });
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("the switch turns the check off, and ARGUS_UPDATE_CHECK=off keeps it off", async () => {
    const calls = mockGitHub(200, compareBody());
    const off = await post({ action: "setCheck", enabled: false });
    expect(off.status).toBe(200);
    expect(settingsDao.get().updateCheckEnabled).toBe(false);
    expect((await post({ action: "check" })).status).toBe(409);
    expect((await post({ action: "setCheck", enabled: true })).status).toBe(200);
    expect(calls).toHaveLength(1);
    process.env.ARGUS_UPDATE_CHECK = "off";
    expect((await post({ action: "setCheck", enabled: true })).status).toBe(409);
  });
  test("admins download the last update's log, or 404 when none exists", async () => {
    expect((await route.GET(new Request("http://t/api/system/update?log=1", asAdmin()))).status).toBe(404);
    writeFileSync(join(updDir, "update.log"), "[argus] Argus is updated\n");
    const res = await route.GET(new Request("http://t/api/system/update?log=1", asAdmin()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("argus-update.log");
    expect(await res.text()).toContain("Argus is updated");
  });
});
