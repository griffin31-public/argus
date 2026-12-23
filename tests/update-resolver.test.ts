import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  describeUpdate,
  GitHubError,
  parseReleaseFile,
  readReleaseFile,
  retryAt,
  type FetchLike,
  type ReleaseFile,
} from "../src/services/update/release-source";
import { explain, resolveTarget } from "../scripts/updater/resolve";

const own = "a".repeat(40);
const target = "b".repeat(40);
const LATEST = "https://github.com/griffin31-public/argus/releases/latest/download/update.json";
const ASSET = "https://release-assets.githubusercontent.com/x/update.json?sig=1";
const file: ReleaseFile = {
  schema: 1,
  tag: "v0.10.0",
  sha: target,
  date: "2026-12-12T11:00:00Z",
  changelog: [
    "# Changelog",
    "## [Unreleased]",
    "- Not released",
    "## [0.10.0] — 2026-12-12",
    "### Security",
    "- A fix",
    "### Upgrading",
    "**Upgrading:** Review settings.",
    "## [0.9.10] — 2026-12-11",
    "### Upgrading",
    "**Upgrading:** Keep the recovery file.",
    "## [0.9.9] — 2026-12-10",
    "### Upgrading",
    "**Upgrading:** Already done.",
  ].join("\n"),
  paths: [{ from: "v0.9.9", to: "v0.10.0", layout: "stock-bind-v2" }],
  releases: {
    "v0.9.9": { sha: own, migrations: 40 },
    "v0.9.10": { sha: "c".repeat(40), migrations: 41 },
    "v0.10.0": { sha: target, migrations: 43 },
  },
};
const info = { version: "v0.9.9", commit: own };
const caught = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as GitHubError;
  }
  throw new Error("Expected a refusal");
};

describe("reading update.json", () => {
  test("follows GitHub's redirects to the file, with no API call", async () => {
    const seen: string[] = [];
    const read: FetchLike = async (url, init) => {
      seen.push(url);
      expect(init.redirect).toBe("manual");
      return url === ASSET ? Response.json(file) : new Response(null, { status: 302, headers: { location: ASSET } });
    };
    expect(await readReleaseFile(read)).toEqual(file);
    expect(seen).toEqual([LATEST, ASSET]);
    seen.length = 0;
    expect(await resolveTarget("v0.10.0", read)).toEqual(file);
    expect(seen[0]).toBe("https://github.com/griffin31-public/argus/releases/download/v0.10.0/update.json");
  });

  test("never follows a redirect to another host, another scheme or in a circle", async () => {
    for (const location of ["https://example.invalid/u", "http://github.com/u", "https://github.com:444/u", LATEST]) {
      const calls: string[] = [];
      const e = await caught(
        readReleaseFile(async (url) => {
          calls.push(url);
          return new Response(null, { status: 302, headers: { location } });
        }),
      );
      expect(e.kind, location).toBe("incomplete");
      expect(calls.length).toBeLessThanOrEqual(5);
      expect(calls.every((url) => url === LATEST)).toBe(true);
    }
  });

  // Each kind of refusal, on the first request and on the redirected one.
  for (const at of [LATEST, ASSET])
    for (const [name, answer, kind, message] of [
      ["403", () => new Response("", { status: 403 }), "limited", "GitHub is limiting requests from this network"],
      ["429", () => new Response("", { status: 429 }), "limited", "GitHub is limiting requests from this network"],
      ["500", () => new Response("", { status: 500 }), "unreachable", "GitHub answered with an error (500)"],
      ["404", () => new Response("", { status: 404 }), "incomplete", "The release information on GitHub is incomplete"],
      ["damaged", () => new Response("{"), "incomplete", "The release information on GitHub is incomplete"],
      [
        "timeout",
        () => {
          throw new DOMException("", "TimeoutError");
        },
        "unreachable",
        "GitHub didn't answer in time",
      ],
      [
        "no network",
        () => {
          throw new TypeError("secret detail");
        },
        "unreachable",
        "Couldn't reach github.com from this server",
      ],
    ] as const)
      test(`${name} from ${new URL(at).hostname} is named, never a missing upgrade path`, async () => {
        const e = await caught(
          readReleaseFile(async (url) =>
            url === at ? answer() : new Response(null, { status: 302, headers: { location: ASSET } }),
          ),
        );
        expect(e).toBeInstanceOf(GitHubError);
        expect(e).toMatchObject({ kind, message });
      });

  test("the time to try again comes from GitHub, and a wild one is ignored", () => {
    const now = Date.parse("2026-12-23T13:00:00Z");
    const at = (h: Record<string, string>) => retryAt(new Headers(h), now);
    expect(at({ "retry-after": "120" })).toBe("2026-12-23T13:02:00.000Z");
    expect(at({ "retry-after": "Wed, 23 Dec 2026 13:05:00 GMT" })).toBe("2026-12-23T13:05:00.000Z");
    const reset = String(now / 1000 + 1560);
    expect(at({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset })).toBe("2026-12-23T13:26:00.000Z");
    expect(at({ "x-ratelimit-remaining": "5", "x-ratelimit-reset": reset })).toBeUndefined();
    for (const bad of ["soon", "-5", "99999999", "0"]) expect(at({ "retry-after": bad })).toBeUndefined();
    expect(at({})).toBeUndefined();
    expect(explain(new GitHubError("limited", "GitHub is limiting requests from this network"))).toBe(
      "GitHub is limiting requests from this network. Nothing was changed. Try again later.",
    );
    expect(explain(new GitHubError("limited", "x", "2026-12-23T13:26:00.000Z"))).toMatch(/Try again after \d\d:\d\d\.$/);
  });

  test("a file that contradicts itself is refused", () => {
    expect(parseReleaseFile(JSON.stringify(file), "v0.10.0")).toEqual(file);
    expect(() => parseReleaseFile(JSON.stringify(file), "v0.9.9")).toThrow("incomplete");
    for (const bad of [
      null,
      [],
      { ...file, schema: 2 },
      { ...file, tag: "v0.10.0-rc.1" },
      { ...file, sha: "main" },
      { ...file, sha: own },
      { ...file, date: "x" },
      { ...file, changelog: undefined },
      { ...file, paths: [{ ...file.paths[0], to: "v0.9.10" }] },
      { ...file, paths: [{ ...file.paths[0], layout: "volume" }] },
      { ...file, paths: [null] },
      { ...file, releases: {} },
      { ...file, releases: { ...file.releases, "v0.11.0": { sha: own, migrations: 1 } } },
      { ...file, releases: { ...file.releases, "v0.9.9": { sha: own, migrations: -1 } } },
    ])
      expect(() => parseReleaseFile(JSON.stringify(bad)), JSON.stringify(bad)?.slice(0, 80)).toThrow("incomplete");
  });
});

describe("what a release means for this install", () => {
  test("available: notes and security fixes of every skipped release, not of the installed one", () => {
    const r = describeUpdate(file, info, "now");
    expect(r).toMatchObject({
      state: "available",
      latestVersion: "v0.10.0",
      latestCommit: target,
      releasesAhead: 2,
      hasSecurity: true,
      migrations: 3,
      managedPath: true,
    });
    expect(r.upgradeNotes).toBe("**Upgrading:** Review settings.\n\n**Upgrading:** Keep the recovery file.");
    expect(r.notesHash).toMatch(/^[a-f0-9]{64}$/);
    expect(r.truncated).toBeUndefined();
  });
  test("up to date, ahead of the newest offer, or built from something else", () => {
    expect(describeUpdate(file, { version: "v0.10.0", commit: target }, "now").state).toBe("up-to-date");
    expect(describeUpdate(file, { version: "v0.11.0", commit: own }, "now").state).toBe("up-to-date");
    for (const other of [
      { version: "v0.9.9", commit: target },
      { version: "v0.10.0", commit: own },
      { version: "v0.9.8", commit: own },
      { version: "constructor", commit: own },
      { version: null, commit: own },
    ])
      expect(describeUpdate(file, other, "now").state, other.version ?? "none").toBe("custom");
  });
  test("an untested path or incomplete notes never allow Update now", () => {
    expect(describeUpdate({ ...file, paths: [] }, info, "now")).toMatchObject({ state: "available", managedPath: false });
    const long = { ...file, changelog: file.changelog.replace("Keep the recovery file.", "x".repeat(6200)) };
    expect(describeUpdate(long, info, "now")).toMatchObject({ truncated: true, managedPath: false });
    const gap = { ...file, changelog: file.changelog.replace("## [0.9.9]", "## [0.9.8]") };
    expect(describeUpdate(gap, info, "now").state).toBe("incomplete");
  });
  test("changed notes change the approval", () => {
    const edited = { ...file, changelog: file.changelog.replace("Review settings", "Review nothing") };
    expect(describeUpdate(edited, info, "now").notesHash).not.toBe(describeUpdate(file, info, "now").notesHash);
  });
});

test("the host takes notes and paths from Git, not from the download", async () => {
  const { fromGit } = await import("../scripts/updater/main");
  const forged = { ...file, changelog: file.changelog.replace("Review settings", "Nothing to do") };
  const git = (paths: unknown) => (path: string) => (path === "CHANGELOG.md" ? file.changelog : JSON.stringify(paths));
  const seen = describeUpdate(fromGit(forged, git([])), info, "now");
  expect(seen.managedPath).toBe(false);
  expect(seen.notesHash).toBe(describeUpdate(file, info, "now").notesHash);
  expect(() => fromGit(file, git([null]))).toThrow();
});

test("a failed git download is told apart from a moved tag", async () => {
  const { fetchFailure } = await import("../scripts/updater/apply");
  expect(fetchFailure(128, "fatal: unable to access: The requested URL returned error: 429")).toMatchObject({
    kind: "limited",
  });
  expect(fetchFailure(128, "fatal: Could not resolve host: github.com")).toMatchObject({ kind: "unreachable" });
  const moved = fetchFailure(1, " ! [rejected] v0.10.0 -> v0.10.0 (would clobber existing tag)");
  expect(moved).not.toBeInstanceOf(GitHubError);
});

test("a new install with no answer says why and prints no target", () => {
  const dir = mkdtempSync(join(tmpdir(), "argus-resolve-"));
  try {
    const preload = join(dir, "limited.ts");
    writeFileSync(
      preload,
      `globalThis.fetch = (async () => new Response("", { status: 429, headers: { "retry-after": "600" } })) as never;`,
    );
    const p = Bun.spawnSync([process.execPath, "--no-env-file", "--preload", preload, "scripts/updater/resolve.ts"]);
    expect(p.exitCode).toBe(1);
    expect(p.stdout.toString()).toBe("");
    expect(p.stderr.toString()).toMatch(
      /^GitHub is limiting requests from this network\. Nothing was changed\. Try again after \d\d:\d\d\.\n$/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nothing that runs on a customer's server calls GitHub's API", () => {
  const p = Bun.spawnSync(["git", "grep", "-lF", "api.github.com", "--", "install.sh", "INSTALL.md", "src", "scripts", "container"]);
  expect(p.stdout.toString()).toBe("");
});

test("the release file built from this repository offers its own tested paths", async () => {
  const { buildReleaseFile } = await import("../scripts/release-file");
  const built = parseReleaseFile(buildReleaseFile("v0.9.2"), "v0.9.2");
  expect(built.sha).toBe("018d239057b85f5964c402d2ab162883660df37f");
  expect(Object.keys(built.releases)).not.toContain("v0.9.3");
  const seen = describeUpdate(built, { version: "v0.9.1", commit: built.releases["v0.9.1"].sha }, "now");
  expect(seen).toMatchObject({ state: "available", managedPath: true, migrations: 1 });
  expect(seen.upgradeNotes).toContain("Upgrading from a supported installation");
  expect(() => buildReleaseFile("v0.9.2-rc.1")).toThrow();
});
