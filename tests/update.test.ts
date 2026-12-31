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
const { runUpdateCheck, updateCheckDue, updateRetryDue } = await import("../src/services/update/check");
const { describeUpdate, releaseFileUrl } = await import("../src/services/update/release-source");
const { aggregateReleases, compareSemver, parseReleaseSections, upgradeNotesFromBody } = await import(
  "../src/services/update/releases"
);
const { readUpdateStatus, writeUpdateRequest, readUpdater, updateDir, readUpdateLog } = await import(
  "../src/services/update/host"
);
const { blockReason, updateView } = await import("../src/services/update/view");
const { buildInfo } = await import("../src/services/update/build-info");
const { onlyForward, updateLineLabel } = await import("../src/components/update-panel");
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

const releaseFile = () => ({
  schema: 1 as const,
  tag: "v0.7.1",
  sha: NEW,
  date: "2026-12-14T10:00:00Z",
  changelog: [
    "# Changelog",
    "## [Unreleased]",
    "## [0.7.1] — 2026-12-14",
    "### Upgrading",
    "**Upgrading: sign-in changes.** Migration 0036 runs on the first start.",
    RELEASE_071.body,
    "## [0.7.0] — 2026-12-01",
    "### Added",
    "- First",
  ].join("\n"),
  paths: [{ from: "v0.7.0", to: "v0.7.1", layout: "stock-bind-v2" as const }],
  releases: { "v0.7.0": { sha: OLD, migrations: 36 }, "v0.7.1": { sha: NEW, migrations: 37 } },
});
const available = () => describeUpdate(releaseFile(), { version: "v0.7.0", commit: OLD }, "t");

function mockGitHub(file: object = releaseFile()) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return Response.json(file);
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

describe("runUpdateCheck", () => {
  test("one download answers everything, and nothing goes to GitHub's API", async () => {
    const calls = mockGitHub();
    const r = await runUpdateCheck();
    expect(calls).toEqual([releaseFileUrl()]);
    expect(r).toMatchObject({
      state: "available",
      commit: OLD,
      latestVersion: "v0.7.1",
      releasesAhead: 1,
      hasSecurity: true,
      migrations: 1,
      managedPath: true,
    });
    expect(r?.highlights?.[0]).toMatchObject({ category: "security" });
    expect(r?.upgradeNotes).toStartWith("**Upgrading: sign-in changes.**");
    expect(settingsDao.get().updateCheck?.latestCommit).toBe(NEW);
    expect(updateCheckDue()).toBe(false);
  });
  test("a damaged or contradicting file certifies nothing", async () => {
    for (const bad of [{}, { ...releaseFile(), sha: "d".repeat(40) }, { ...releaseFile(), paths: [null] }]) {
      mockGitHub(bad);
      expect((await runUpdateCheck())?.state).toBe("incomplete");
      expect(updateView(true).canUpdate).toBe(false);
    }
  });
  test("every refusal keeps its own reason, and GitHub's time to try again", async () => {
    const soon = Math.floor(Date.now() / 1000) + 600;
    const answers: [() => Response, string, boolean][] = [
      [
        () => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": `${soon}` } }),
        "GitHub is limiting requests from this network",
        true,
      ],
      [
        () => new Response("", { status: 429, headers: { "retry-after": "120" } }),
        "GitHub is limiting requests from this network",
        true,
      ],
      [() => new Response("", { status: 502 }), "GitHub answered with an error (502)", false],
      [
        () => {
          throw new TypeError("fetch failed");
        },
        "Couldn't reach github.com from this server",
        false,
      ],
      [
        () => {
          throw new DOMException("", "TimeoutError");
        },
        "GitHub didn't answer in time",
        false,
      ],
    ];
    for (const [answer, error, timed] of answers) {
      globalThis.fetch = (async () => answer()) as unknown as typeof fetch;
      const r = await runUpdateCheck();
      expect(r).toMatchObject({ state: "unreachable", failed: { error } });
      expect(Boolean(r?.failed?.retryAt), error).toBe(timed);
      expect(updateView(true)).toMatchObject({ block: "unreachable", canUpdate: false });
    }
  });
  test("a refused or damaged answer keeps the last good one on screen, and starts nothing", async () => {
    mockGitHub();
    const good = await runUpdateCheck();
    for (const [answer, error] of [
      [() => new Response("", { status: 429, headers: { "retry-after": "120" } }), "GitHub is limiting requests from this network"],
      [() => new Response("{"), "The release information on GitHub is incomplete"],
    ] as const) {
      globalThis.fetch = (async () => answer()) as unknown as typeof fetch;
      const { failed, ...rest } = (await runUpdateCheck())!;
      expect(rest).toEqual(good!);
      expect(failed?.error).toBe(error);
      expect(updateView(true)).toMatchObject({ block: "unreachable", canUpdate: false });
    }
    // Another build's answer says nothing about this one.
    process.env.ARGUS_COMMIT = NEW;
    expect((await runUpdateCheck())?.state).toBe("incomplete");
    process.env.ARGUS_COMMIT = OLD;
    mockGitHub();
    expect((await runUpdateCheck())?.failed).toBeUndefined();
  });
  test("after GitHub's retry time the check is due once, and not before", async () => {
    globalThis.fetch = (async () => new Response("", { status: 429, headers: { "retry-after": "120" } })) as unknown as typeof fetch;
    await runUpdateCheck();
    const now = Date.now();
    expect(updateRetryDue(now)).toBe(false);
    expect(updateCheckDue(now)).toBe(false);
    expect(updateRetryDue(now + 121_000)).toBe(true);
    settingsDao.update({ updateCheckEnabled: false });
    expect(updateRetryDue(now + 121_000)).toBe(false);
    settingsDao.update({ updateCheckEnabled: true });
    mockGitHub();
    await runUpdateCheck();
    expect(updateRetryDue(now + 121_000)).toBe(false);
  });
  test("does nothing when the switch or ARGUS_UPDATE_CHECK turns it off", async () => {
    const calls = mockGitHub();
    settingsDao.update({ updateCheckEnabled: false });
    expect(await runUpdateCheck()).toBeNull();
    settingsDao.update({ updateCheckEnabled: true });
    process.env.ARGUS_UPDATE_CHECK = "off";
    expect(await runUpdateCheck({ force: true })).toBeNull();
    expect(calls).toHaveLength(0);
    expect(updateCheckDue()).toBe(false);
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

describe("onlyForward", () => {
  const running = (step: number, startedAt = "2026-12-20T10:00:00.000Z") => ({
    ...updateView(true),
    status: { state: "running" as const, step, steps: 5, source: "portal" as const, startedAt },
  });
  const step = (v: ReturnType<typeof updateView>) => (v.status?.state === "running" ? v.status.step : v.status?.state);

  test("a waiting request is step 1, whatever the last update did", () => {
    for (const state of ["succeeded", "failed", "rolled-back"] as const) {
      writeFileSync(join(updDir, "update-status.json"), JSON.stringify({ state, step: 5, steps: 5, source: "portal", message: "The last one." }));
      const before = updateView(true);
      expect(step(onlyForward(null, before))).toBe(state);
      writeUpdateRequest(NEW, "rohi", updDir, "v0.7.1", "d".repeat(64), OLD);
      const waiting = updateView(true);
      expect(waiting.requested).toBe(true);
      for (const shown of [null, before])
        expect(onlyForward(shown, waiting).status).toEqual({ state: "running", step: 1, steps: 5, source: "portal" });
      rmSync(join(updDir, "update-request.json"));
    }
  });
  test("steps of one update never go back, and a new update starts over", () => {
    let v = onlyForward(null, { ...updateView(true), requested: true });
    for (const [reported, shown] of [[1, 1], [2, 2], [4, 4], [3, 4], [5, 5]]) {
      v = onlyForward(v, running(reported));
      expect(step(v)).toBe(shown);
    }
    expect(step(onlyForward(v, running(1, "2026-12-20T11:00:00.000Z")))).toBe(1);
  });
  test("how it ended is shown as it is", () => {
    for (const state of ["succeeded", "failed", "rolled-back", "rollback-failed"] as const) {
      const ended = { ...updateView(true), status: { state, step: 3, steps: 5, source: "portal" as const } };
      expect(onlyForward(running(5), ended)).toBe(ended);
    }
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
    const failed = { state: "failed", source: "portal", startedAt, message: "GitHub is limiting requests from this network" };
    for (const [retryAt, kept] of [["2026-12-13T09:00:00.000Z", true], ["soon", false], [5, false]] as const) {
      writeFileSync(join(updDir, "update-status.json"), JSON.stringify({ ...failed, retryAt }));
      expect(readUpdateStatus(updDir)?.retryAt).toBe(kept ? (retryAt as string) : undefined);
    }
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
    last: available(),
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
    settingsDao.update({ updateCheck: available() });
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
    mockGitHub();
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
    mockGitHub();
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    process.env.ARGUS_VERSION = "v0.7.1";
    process.env.ARGUS_COMMIT = NEW;
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    process.env.ARGUS_COMMIT = OLD;
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("Update now rejects stale expectedCommit, cut-off notes and a GitHub refusal", async () => {
    writeFileSync(join(updDir, "updater.json"), JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
    mockGitHub();
    expect((await post({ action: "update", notesRead: true, expectedCommit: "c".repeat(40), expectedVersion:"v0.7.1",expectedNotesHash:"a".repeat(64) })).status).toBe(409);
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);

    const long = releaseFile();
    long.changelog = long.changelog.replace("sign-in changes", "x".repeat(6200));
    mockGitHub(long);
    expect((await post({ action: "update", notesRead: true })).status).toBe(409);
    globalThis.fetch = (async () => new Response("", { status: 429, headers: { "retry-after": "120" } })) as unknown as typeof fetch;
    const refused = await post({ action: "update", notesRead: true });
    expect(refused.status).toBe(409);
    expect(JSON.stringify(await refused.json())).toContain("GitHub");
    expect(existsSync(join(updDir, "update-request.json"))).toBe(false);
  });
  test("the switch turns the check off, and ARGUS_UPDATE_CHECK=off keeps it off", async () => {
    const calls = mockGitHub();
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
    expect(updateView(true).hasLog).toBe(false);
    writeFileSync(join(updDir, "update.log"), "[argus] Argus is updated\n");
    expect(updateView(true).hasLog).toBe(true);
    expect(updateView(false)).not.toHaveProperty("hasLog");
    const res = await route.GET(new Request("http://t/api/system/update?log=1", asAdmin()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("argus-update.log");
    expect(await res.text()).toContain("Argus is updated");
  });
});

test("missing approved commit and changed notices cannot queue a release",async()=>{
  writeFileSync(join(updDir,"updater.json"),JSON.stringify({protocol:2,unit:"argus-updater-1234abcd",installedAt:new Date().toISOString()}));
  mockGitHub();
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
  mockGitHub({...releaseFile(),paths:[]});
  expect((await runUpdateCheck())?.state).toBe("available");
  expect(updateView(true)).toMatchObject({block:"manual-bridge",canUpdate:false});
});

test("malformed running status is not an infinite spinner",()=>{
  writeFileSync(join(updDir,"update-status.json"),JSON.stringify({state:"running",startedAt:"invalid"}));
  expect(readUpdateStatus(updDir)?.state).toBe("failed");
});
