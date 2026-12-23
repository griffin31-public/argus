/**
 * Print `update.json` for a release tag, read from that tag's commit. release.yml attaches it to
 * the GitHub Release; every install reads it to learn about the release.
 *
 * Usage: bun run scripts/release-file.ts v0.9.3   (full history with tags)
 */
import { STABLE_TAG_RE, compareSemver } from "../src/services/update/releases";
import { describeUpdate, parseReleaseFile, type ReleaseFile } from "../src/services/update/release-source";

function git(...args: string[]): string {
  const p = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${p.stderr.toString().trim()}`);
  return p.stdout.toString();
}
const commitOf = (tag: string) => git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`).trim();

export function buildReleaseFile(tag: string): string {
  if (!STABLE_TAG_RE.test(tag)) throw new Error(`Not a stable release tag: "${tag}"`);
  const sha = commitOf(tag);
  const releases: ReleaseFile["releases"] = {};
  for (const t of git("tag", "--list", "v*").split("\n").filter((v) => STABLE_TAG_RE.test(v))) {
    if (compareSemver(t, tag) > 0) continue;
    const at = commitOf(t);
    const journal = JSON.parse(git("show", `${at}:drizzle/meta/_journal.json`)) as { entries: unknown[] };
    releases[t] = { sha: at, migrations: journal.entries.length };
  }
  const file: ReleaseFile = {
    schema: 1,
    tag,
    sha,
    date: git("log", "-1", "--format=%cI", sha).trim(),
    changelog: git("show", `${sha}:CHANGELOG.md`),
    paths: JSON.parse(git("show", `${sha}:release/upgrade-paths.json`)),
    releases,
  };
  const text = JSON.stringify(file);
  parseReleaseFile(text, tag);
  // Every listed upgrade path must be one that installs will really be offered.
  for (const { from } of file.paths) {
    const seen = describeUpdate(file, { version: from, commit: releases[from]?.sha ?? null }, file.date);
    if (!seen.managedPath) throw new Error(`Update now would not offer ${tag} to ${from}: check CHANGELOG.md`);
  }
  return text;
}

if (import.meta.main) {
  try {
    process.stdout.write(buildReleaseFile((process.argv[2] ?? "").trim()));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
