import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bumpVersion, extractReleaseSection, stampChangelog } from "../scripts/lib/changelog";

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
    expect(out).toContain("./install.sh update");
    expect(out).toMatch(/^### /mu);
  });
});
