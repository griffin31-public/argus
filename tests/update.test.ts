import { describe, test, expect, beforeAll, afterAll, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "argus-update-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "c3".repeat(32);

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
process.env.ARGUS_VERSION = "v0.7.0";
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
const { aggregateReleases, compareSemver, parseReleaseSections, upgradeNotesFromBody } = await import(
  "../src/services/update/releases"
);
const { readUpdateStatus, writeUpdateRequest, readUpdater, updateDir, readUpdateLog } = await import(
  "../src/services/update/host"
);
const { blockReason, updateView } = await import("../src/services/update/view");
const { buildInfo } = await import("../src/services/update/build-info");
const { updateLineLabel } = await import("../src/components/update-panel");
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
  process.env.ARGUS_VERSION = "v0.7.0";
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

const RELEASE_071 = {
  tag_name: "v0.7.1",
  name: "v0.7.1",
  draft: false,
  prerelease: false,
  published_at: "2026-12-14T10:00:00Z",
  html_url: "https://github.com/griffin31-public/argus/releases/tag/v0.7.1",
  body: [
    "### Security",
    "- Tighten proxy header validation",
    "",
    "### Added",
    "- Auto-reload open tabs after rebuild",
    "",
    "### Fixed",
    "- Retry transient 503 on alert delivery",
  ].join("\n"),
};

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

function mockGitHub(opts: {
  releases?: { status: number; body: unknown };
  compare?: { status: number; body: unknown };
  commit?: { status: number; body: unknown };
}) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("/contents/")) return Response.json([{from:"v0.7.0",to:"v0.7.1",layout:"stock-bind-v2"}]);
    if (u.includes("/releases")) {
      const r = opts.releases ?? { status: 200, body: [RELEASE_071] };
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }
    if (u.includes("/commits/")) {
      const r = opts.commit ?? { status: 200, body: { sha: NEW, commit: { committer: { date: "2026-12-14T10:00:00Z" } } } };
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    }
    const r = opts.compare ?? { status: 200, body: compareBody() };
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

const asAdmin = (init: RequestInit = {}) => ({ ...init, headers: { "x-argus-role": "admin", "x-argus-user": "rohi", ...(init.headers ?? {}) } });
const asViewer = (init: RequestInit = {}) => ({ ...init, headers: { "x-argus-role": "viewer", "x-argus-user": "vic", ...(init.headers ?? {}) } });
const post = (body: unknown, who = asAdmin) =>
  route.POST(new Request("http://t/api/system/update", who({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })));

describe("build info", () => {
  test("reads the build-time version, commit, date and branch", () => {
    expect(buildInfo()).toEqual({
      version: "v0.7.0",
      commit: OLD,
      shortCommit: "aaaaaaa",
      date: "2026-12-01T10:00:00.000Z",
      branch: "main",
    });
    process.env.ARGUS_VERSION = "0.7.2";
    expect(buildInfo().version).toBe("v0.7.2");
    process.env.ARGUS_VERSION = "not-a-version";
    expect(buildInfo().version).toBeNull();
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
  test("extracts **Upgrading blocks from a GitHub Release body", () => {
    const notes = upgradeNotesFromBody([
      "**Upgrading to v0.7.2:** Check retention.",
      "- Keep at least 30 days.",
      "",
      "### Added",
      "- Digest",
    ].join("\n"));
    expect(notes).toBe("**Upgrading to v0.7.2:** Check retention.\n- Keep at least 30 days.");
  });
});

describe("releases parser and aggregation", () => {
  test("compares semver numerically across double-digit minor/patch", () => {
    expect(compareSemver("v0.10.0", "v0.7.9")).toBe(1);
    expect(compareSemver("v0.7.1", "v0.7.1")).toBe(0);
    expect(compareSemver("v0.7.0", "v0.8.0")).toBe(-1);
  });

  test("parses Security, Added, Fixed and Changed headings", () => {
    const parsed = parseReleaseSections(RELEASE_071.body);
    expect(parsed.security).toEqual(["Tighten proxy header validation"]);
    expect(parsed.features).toEqual(["Auto-reload open tabs after rebuild"]);
    expect(parsed.fixes).toEqual(["Retry transient 503 on alert delivery"]);
  });

  test("ignores drafts/prereleases and preserves skipped security fixes & upgrade notes", () => {
    const rel072 = {
      tag_name: "v0.7.2",
      draft: false,
      prerelease: false,
      published_at: "2026-12-18T10:00:00Z",
      body: "**Upgrading to v0.7.2:** Retention updated.\n\n### Added\n- Weekly digest",
    };
    const rel080Rc = { tag_name: "v0.8.0-rc.1", draft: false, prerelease: true, body: "### Added\n- Beta" };
    const draft = { tag_name: "v0.9.0", draft: true, prerelease: false, body: "### Added\n- Draft" };
    const agg = aggregateReleases([draft, rel080Rc, rel072, RELEASE_071], { currentVersion: "v0.7.0" });
    expect(agg?.latest.tag_name).toBe("v0.7.2");
    expect(agg?.releasesAhead).toBe(2);
    expect(agg?.hasSecurity).toBe(true);
    expect(agg?.highlights.map((h) => h.category)).toEqual(["security", "features", "fixes"]);
    expect(agg?.highlights[0].items[0].version).toBe("v0.7.1");
    expect(agg?.releaseUpgradeNotes).toBe("**Upgrading to v0.7.2:** Retention updated.");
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
  test("identical or behind (docs commits after release tag) is up to date; diverged is custom", () => {
    expect(interpretCompare(OLD, { status: "identical" }, "t").state).toBe("up-to-date");
    expect(interpretCompare(OLD, { status: "behind" }, "t").state).toBe("up-to-date");
    expect(interpretCompare(OLD, { status: "behind" }, "t", { treatBehindAsUpToDate: false }).state).toBe("custom");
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
  test("retains instructions from skipped releases and the diff, without authorizing a partial list", async () => {
    const older = { ...RELEASE_071, tag_name: "v0.7.1", body: "**Upgrading:** Keep the recovery file." };
    const newest = { ...RELEASE_071, tag_name: "v0.7.2" };
    mockGitHub({ releases: { status: 200, body: [newest, older] } });
    const last = await runUpdateCheck();
    expect(last?.upgradeNotes).toContain("Keep the recovery file");
    expect(last?.upgradeNotes).toContain("Operators become Viewers");
    mockGitHub({ releases: { status: 200, body: [newest, { ...older, body: older.body + "x".repeat(6200) }] } });
    expect((await runUpdateCheck())?.truncated).toBe(true);
  });
  test("pins the highest published stable version across pages before comparing", async () => {
    const seen: string[] = [];
    const result = await runUpdateCheck({ fetchImpl: async (url) => {
      seen.push(url);
      if (url.includes("/releases?")) return Response.json(url.endsWith("&page=2") ? [RELEASE_071] :
        Array.from({ length: 20 }, (_, i) => ({ ...RELEASE_071, tag_name: `v0.6.${i}` })));
      if (url.includes("/commits/")) return Response.json({ sha: NEW });
      return Response.json(compareBody());
    }});
    expect(result?.latestVersion).toBe("v0.7.1");
    expect(seen.at(-2)).toEndWith(`/compare/${OLD}...${NEW}`);
  });
  test("rejects a moved release or partial history", async () => {
    for (const body of [[null], [RELEASE_071, RELEASE_071], [{ ...RELEASE_071, published_at: null }]]) {
      mockGitHub({ releases: { status: 200, body } });
      expect((await runUpdateCheck())?.state).toBe("incomplete");
    }
    mockGitHub({ commit: { status: 200, body: { sha: "d".repeat(40) } } });
    expect((await runUpdateCheck())?.state).toBe("incomplete");
  });
  test("empty feed cannot certify the current version", async () => {
    mockGitHub({ releases: { status: 200, body: [] } });
    expect((await runUpdateCheck())?.state).toBe("incomplete");
    expect(updateView(true).canUpdate).toBe(false);
  });
  test("compares against the resolved stable release SHA", async () => {
    const calls = mockGitHub({});
    const r = await runUpdateCheck();
    expect(calls).toEqual([
      "https://api.github.com/repos/griffin31-public/argus/releases?per_page=20",
      "https://api.github.com/repos/griffin31-public/argus/commits/v0.7.1",
      `https://api.github.com/repos/griffin31-public/argus/compare/${OLD}...${NEW}`,
      `https://api.github.com/repos/griffin31-public/argus/contents/release/upgrade-paths.json?ref=${NEW}`,
    ]);
    expect(r?.state).toBe("available");
    expect(r?.latestVersion).toBe("v0.7.1");
    expect(r?.hasSecurity).toBe(true);
    expect(r?.highlights?.[0]).toMatchObject({ category: "security" });
    expect(settingsDao.get().updateCheck?.latestCommit).toBe(NEW);
    expect(updateCheckDue()).toBe(false);
  });
  test("treats main docs-only commits beyond the latest release tag as up-to-date", async () => {
    mockGitHub({ compare: { status: 200, body: { status: "behind" } } });
    const r = await runUpdateCheck();
    expect(r?.state).toBe("up-to-date");
    expect(r?.latestVersion).toBe("v0.7.1");
  });
  test("404 means a commit GitHub doesn't know; 403 and network errors mean unreachable", async () => {
    mockGitHub({ compare: { status: 404, body: {} } });
    expect((await runUpdateCheck())?.state).toBe("custom");
    mockGitHub({ releases: { status: 403, body: {} } });
    expect(await runUpdateCheck()).toMatchObject({ state: "unreachable", error: "GitHub rate limit" });
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await runUpdateCheck()).toMatchObject({ state: "unreachable", error: "Couldn't reach GitHub" });
  });
  test("does nothing when the switch or ARGUS_UPDATE_CHECK turns it off", async () => {
    const calls = mockGitHub({});
    settingsDao.update({ updateCheckEnabled: false });
    expect(await runUpdateCheck()).toBeNull();
    settingsDao.update({ updateCheckEnabled: true });
    process.env.ARGUS_UPDATE_CHECK = "off";
    expect(await runUpdateCheck({ force: true })).toBeNull();
    expect(calls).toHaveLength(0);
    expect(updateCheckDue()).toBe(false);
  });
  test("fetches commits/<tag> when compare truncates commits (>250)", async () => {
    const calls = mockGitHub({ compare: { status: 200, body: { ...compareBody(), ahead_by: 260 } } });
    const r = await runUpdateCheck();
    expect(calls).toEqual([
      "https://api.github.com/repos/griffin31-public/argus/releases?per_page=20",
      "https://api.github.com/repos/griffin31-public/argus/commits/v0.7.1",
      `https://api.github.com/repos/griffin31-public/argus/compare/${OLD}...${NEW}`,
    ]);
    expect(r?.truncated).toBe(true);
    expect(r?.latestCommit).toBe(NEW);
    expect(r?.latestVersion).toBe("v0.7.1");
  });
});

describe("updateLineLabel", () => {
  test("shows version and Security urgent badge when a security release waits", () => {
    const baseView = {
      build: buildInfo(),
      admin: true,
      check: {
        allowed: true,
        enabled: true,
        last: { checkedAt: "t", commit: OLD, state: "available" as const, hasSecurity: true },
      },
    };
    expect(updateLineLabel(baseView)).toEqual({ text: "v0.7.0", badge: "Security update", urgent: true });
    expect(
      updateLineLabel({
        ...baseView,
        check: { allowed: true, enabled: true, last: { checkedAt: "t", commit: OLD, state: "available", hasSecurity: false } },
      }),
    ).toEqual({ text: "v0.7.0", badge: "Update" });
    expect(updateLineLabel({ ...baseView, requested: true })).toEqual({ text: "v0.7.0", badge: "Updating" });
  });
});

describe("host files", () => {
  test("writes a request that names a full commit and optional stable tag", () => {
    expect(() => writeUpdateRequest("main", "rohi", updDir)).toThrow();
    expect(() => writeUpdateRequest("abc", "rohi", updDir)).toThrow();
    expect(() => writeUpdateRequest(NEW, "rohi", updDir, "main")).toThrow();
    writeUpdateRequest(NEW, "rohi", updDir, "v0.7.1", "d".repeat(64), OLD);
    const path = join(updDir, "update-request.json");
    const body = JSON.parse(readFileSync(path, "utf8"));
    expect(Object.keys(body).sort()).toEqual(["by", "from", "id", "notesHash", "protocol", "requestedAt", "target", "version"]);
    expect(body.target).toBe(NEW);
    expect(body.version).toBe("v0.7.1");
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
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    expect(readUpdater(updDir)).toMatchObject({ installed: true, unit: "argus-updater-1234abcd" });
    expect(readUpdateLog(updDir)).toBeNull();
  });
});

describe("blockReason", () => {
  const base = {
    build: { version: "v0.7.0", commit: OLD, shortCommit: "aaaaaaa", date: null, branch: "main" },
    enabled: true,
    last: interpretCompare(OLD, compareBody(), "t"),
    updater: { installed: true },
    status: null,
    requested: false,
  };
  for (const [branch, state, installed, truncated, expected] of [
    ["v0.7.1", "up-to-date", false, false, "up-to-date"],
    ["v0.7.0", "available", false, false, "no-updater"],
    ["v0.7.0", "available", true, false, undefined],
    ["v0.9.0", "available", true, false, "branch"],
    ["v0.9.0-rc.1", "available", true, false, "branch"],
    ["release/v0.9.0", "available", true, false, "branch"],
    ["HEAD", "available", false, false, "no-updater"],
    ["HEAD", "available", true, false, undefined],
    ["HEAD", "available", true, true, "truncated"],
  ] as const) {
    test(`eligibility: ${branch} ${state} installed=${installed} truncated=${truncated}`, () => {
      expect(blockReason({ ...base, build: { ...base.build, branch }, updater: { installed },
        last: { ...base.last, state, truncated } })).toBe(expected);
    });
  }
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
  test("Update now waits for the notes tick, then asks the updater for the release commit", async () => {
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    mockGitHub({});
    const last = await runUpdateCheck();
    const approval={ expectedCommit: NEW, expectedVersion: "v0.7.1", expectedNotesHash: last?.notesHash };
    const noTick = await post({ action: "update", ...approval });
    expect(noTick.status).toBe(400);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);

    const res = await post({ action: "update", notesRead: true, ...approval });
    expect(res.status).toBe(200);
    const req = JSON.parse(readFileSync(join(updDir, "update-request.json"), "utf8"));
    expect(req).toMatchObject({ target: NEW, version: "v0.7.1", by: "rohi" });
    const view = (await res.json()).data;
    expect(view.requested).toBe(true);
    expect(view.block).toBe("running");
    const audit = auditDao.list(5).find((a: { action: string }) => a.action === "system.update_requested");
    expect(audit).toBeDefined();

    // A second press while the first waits is refused.
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
  });
  test("Update now is refused without the updater, and when up to date", async () => {
    mockGitHub({});
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    mockGitHub({ compare: { status: 200, body: { status: "identical" } } });
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("Update now rejects stale expectedCommit and truncated compares", async () => {
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    mockGitHub({});
    expect((await post({ action: "update", notesRead: true, expectedCommit: "c".repeat(40), expectedVersion:"v0.7.1",expectedNotesHash:"a".repeat(64) })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);

    mockGitHub({ compare: { status: 200, body: { ...compareBody(), files: [{ filename: "CHANGELOG.md", status: "modified" }] } } });
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("the switch turns the check off, and ARGUS_UPDATE_CHECK=off keeps it off", async () => {
    const calls = mockGitHub({});
    const off = await post({ action: "setCheck", enabled: false });
    expect(off.status).toBe(200);
    expect(settingsDao.get().updateCheckEnabled).toBe(false);
    expect((await post({ action: "check" })).status).toBe(409);
    expect((await post({ action: "setCheck", enabled: true })).status).toBe(200);
    expect(calls).toHaveLength(4);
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

test("missing approved commit and changed notices cannot queue a release",async()=>{
  writeFileSync(join(updDir,"updater.json"),JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
  mockGitHub({});
  expect((await post({action:"update",notesRead:true})).status).toBe(400);
  expect((await post({action:"update",expectedCommit:NEW,expectedVersion:"v0.7.1",expectedNotesHash:"1".repeat(64),notesRead:true})).status).toBe(409);
  expect(existsSync(join(updDir,"update-request.json"))).toBe(false);
});
test("registration protocol rejects malformed and old markers",()=>{
  for(const value of [{},{unit:"u"},{unit:"argus-updater-1234abcd",protocol:2,installedAt:"x"}]){
    writeFileSync(join(updDir,"updater.json"),JSON.stringify(value));
    expect(readUpdater(updDir).installed).toBe(false);
  }
});
test("request collision keeps original and request expiry does not spin indefinitely",async()=>{
  const f=join(updDir,"update-request.json");
  writeUpdateRequest(NEW,"first",updDir,"v0.7.1","e".repeat(64),OLD);
  const raw=readFileSync(f,"utf8");
  expect(()=>writeUpdateRequest(OLD,"next",updDir,"v0.7.2","e".repeat(64),NEW)).toThrow();
  expect(readFileSync(f,"utf8")).toBe(raw);
  const {pendingState}=await import("../src/services/update/host");
  const time=Date.parse(JSON.parse(raw).requestedAt);
  expect(pendingState(updDir,time+600_000)).toBe("pending");
  expect(pendingState(updDir,time+601_000)).toBe("expired");
  expect(pendingState(updDir,time-1)).toBe("invalid");
  writeFileSync(f,"{}");
  expect(updateView(true)).toMatchObject({block:"request-stale",requested:false,canUpdate:false});
});

test("missing qualified route leaves discovery visible but blocks the portal",async()=>{
  writeFileSync(join(updDir,"updater.json"),JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
  mockGitHub({});const mocked=globalThis.fetch;
  globalThis.fetch=(async (url:string)=>url.includes("/contents/")?Response.json([]):mocked(url)) as typeof fetch;
  expect((await runUpdateCheck())?.state).toBe("available");
  expect(updateView(true)).toMatchObject({block:"manual-bridge",canUpdate:false});
});

test("malformed running status is not an infinite spinner",()=>{
  writeFileSync(join(updDir,"update-status.json"),JSON.stringify({state:"running",startedAt:"invalid"}));
  expect(readUpdateStatus(updDir)?.state).toBe("failed");
});
