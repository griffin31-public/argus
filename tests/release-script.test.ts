import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bumpVersion, extractReleaseSection, stampChangelog } from "../scripts/lib/changelog";
import { changelogReleases, upgradeNotesFromBody } from "../src/services/update/releases";

const SAMPLE_CHANGELOG = `# Changelog

## [Unreleased]

### Security
- Fix reverse-proxy header validation

### Fixed
- Retry transient Graph 503

## [0.7.0] — 2026-12-13

### Added
- Initial redesign
`;

describe("release changelog helpers", () => {
  test("bumpVersion handles patch, minor, major and explicit versions", () => {
    expect(bumpVersion("0.7.0", "patch")).toBe("0.7.1");
    expect(bumpVersion("0.7.9", "minor")).toBe("0.8.0");
    expect(bumpVersion("0.7.0", "major")).toBe("1.0.0");
    expect(bumpVersion("0.7.0", "v0.7.5")).toBe("0.7.5");
    expect(() => bumpVersion("0.7.0", "0.7.0")).toThrow();
    expect(() => bumpVersion("0.7.0", "bad")).toThrow();
  });

  test("stampChangelog moves [Unreleased] content under the new release heading", () => {
    const stamped = stampChangelog(SAMPLE_CHANGELOG, "0.7.1", "2026-12-14");
    expect(stamped).toContain("## [Unreleased]\n\n## [0.7.1] — 2026-12-14\n\n### Security");
    expect(extractReleaseSection(stamped, "0.7.1")).toContain("Fix reverse-proxy header validation");
    expect(() => stampChangelog(stamped, "0.7.2", "2026-12-15")).toThrow(/no notes/i);
    expect(() => stampChangelog(SAMPLE_CHANGELOG, "0.7.0", "2026-12-14")).toThrow(/already has an entry/i);
  });

  test("extractReleaseSection reads 0.7.0 and release-notes script validates the current package version", () => {
    const changelog = readFileSync(resolve("CHANGELOG.md"), "utf8");
    const section = extractReleaseSection(changelog, "0.7.0");
    expect(section).toContain("Before upgrading from 0.6.3");
    expect(section).toContain("### Added");

    const { version } = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string };
    const proc = Bun.spawnSync(["bun", "run", "scripts/release-notes.ts", `v${version}`], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).toBe(0);
    const out = proc.stdout.toString();
    if (version === "0.9.5") {
      const notice = "Installations on v0.9.0, v0.9.1, v0.9.2, v0.9.3 or v0.9.4 can use Update now.";
      expect(out).toContain("### Upgrading");
      expect(upgradeNotesFromBody(out)).toContain(notice);
      // The panel reads the changelog and the Release page shows this text: same notes.
      const own = changelogReleases(changelog).filter((r) => r.tag_name === "v0.9.5");
      expect(own).toHaveLength(1);
      expect(upgradeNotesFromBody(own[0].body)).toEqual(upgradeNotesFromBody(out));
    }
    expect(out).toContain("./install.sh doctor");
    expect(out).toContain("manual bridge");
    expect(out).toContain("local build");
    expect(out).toMatch(/^### /mu);
  });
});

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
function releaseFixture() {
  const cwd = mkdtempSync(resolve(tmpdir(), "argus-cut-"));
  const run = (...args: string[]) =>
    Bun.spawnSync(args, { cwd, env: { HOME: mkdtempSync(resolve(tmpdir(), "argus-release-home-")), PATH: process.env.PATH ?? "", GIT_CONFIG_NOSYSTEM: "1" } });
  const git = (...args: string[]) => {
    const p = run("git", ...args);
    expect(p.exitCode).toBe(0);
    return p.stdout.toString().trim();
  };
  git("init", "-q", "-b", "release/v0.7.1");
  writeFileSync(resolve(cwd, "package.json"), '{\n  "version": "0.7.0"\n}\n');
  writeFileSync(resolve(cwd, "CHANGELOG.md"), SAMPLE_CHANGELOG);
  git("add", "package.json", "CHANGELOG.md");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture");
  git("update-ref", "refs/remotes/origin/dev", git("rev-parse", "HEAD"));
  const call = (...args: string[]) => run(process.execPath, "--no-env-file", resolve("scripts/release.ts"), ...args);
  return { cwd, git, call };
}
test("the manual bridge command prints the complete installation section", () => {
  const guide = readFileSync("INSTALL.md", "utf8");
  const start = guide.indexOf("\n## Manual bridge\n");
  const end = guide.indexOf("\n## Where the data lives\n");
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const command = readFileSync("src/components/update-panel.tsx", "utf8")
    .match(/"manual-bridge": "(sed -n [^"]+)"/u)?.[1];
  expect(command).toBe("sed -n '/^## Manual bridge$/,/^## Where the data lives$/p' INSTALL.md");
  const result = Bun.spawnSync(["sed", "-n", "/^## Manual bridge$/,/^## Where the data lives$/p", "INSTALL.md"]);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toBe(guide.slice(start + 1, end) + "\n## Where the data lives\n");
});

test("release notes pin repository links to the requested tag", () => {
  const { cwd } = releaseFixture();
  writeFileSync(resolve(cwd, "CHANGELOG.md"), [
    "## [0.7.0] — 2026-12-01", "",
    "[bridge](INSTALL.md#manual-bridge) [guide](./docs/INDEX.md) [external](https://example.org) [local](#notes)",
    '[x](docs/INDEX.md "Guide") [space](<docs/a b.md>) [guide][ref]',
    '[ref]: <INSTALL.md#install> "Install"',
    '[plain]: docs/INDEX.md',
    '[outside]: https://example.org',
  ].join("\n"));
  const result = Bun.spawnSync([process.execPath, resolve("scripts/release-notes.ts"), "v0.7.0"], { cwd });
  expect(result.exitCode).toBe(0);
  const root = "https://github.com/griffin31-public/argus/blob/v0.7.0/";
  const notes = result.stdout.toString();
  expect(notes).toContain(`[x](${root}docs/INDEX.md "Guide") [space](<${root}docs/a%20b.md>) [guide][ref]`);
  expect(notes).toContain(`[ref]: <${root}INSTALL.md#install> "Install"`);
  expect(notes).toContain(`[plain]: ${root}docs/INDEX.md`);
  expect(notes).toContain("[outside]: https://example.org");
  expect(result.stdout.toString()).toContain(
    `[bridge](${root}INSTALL.md#manual-bridge) [guide](${root}docs/INDEX.md) [external](https://example.org) [local](#notes)`,
  );
});

test("prepare only edits the version and changelog", () => {
  const { git, call } = releaseFixture(),
    before = git("rev-parse", "HEAD");
  expect(call("prepare", "patch", "--dry-run").exitCode).toBe(0);
  expect(git("status", "--porcelain")).toBe("");
  expect(call("prepare", "patch").exitCode).toBe(0);
  expect(git("diff", "--name-only").split("\n")).toEqual(["CHANGELOG.md", "package.json"]);
  expect(git("diff", "--cached", "--name-only")).toBe("");
  expect(git("tag")).toBe("");
  expect(git("rev-parse", "HEAD")).toBe(before);
  expect(call("prepare", "patch").exitCode).not.toBe(0);
});
test("verify is read only and requires the exact stamped version", () => {
  const { git, call } = releaseFixture();
  expect(call("verify", "v0.7.0").exitCode).toBe(0);
  expect(call("verify", "v0.7.1").exitCode).not.toBe(0);
  expect(call("patch").exitCode).not.toBe(0);
  expect(git("status", "--porcelain")).toBe("");
  expect(git("tag")).toBe("");
});
