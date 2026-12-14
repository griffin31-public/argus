/**
 * Local-first release helper: bumps package.json, stamps CHANGELOG.md [Unreleased],
 * creates a signed release commit (`git commit -s`), and tags `vX.Y.Z`. Never pushes.
 *
 * Usage: bun run release <patch|minor|major|X.Y.Z> [--dry-run]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bumpVersion, extractReleaseSection, stampChangelog } from "./lib/changelog";

function runGit(args: string[]): string {
  const proc = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  const stdout = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString().trim();
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${stderr || stdout}`);
  }
  return stdout;
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const target = args.find((a) => !a.startsWith("-"));
if (!target) {
  console.error("Usage: bun run release <patch|minor|major|X.Y.Z> [--dry-run]");
  process.exit(1);
}

const pkgPath = resolve("package.json");
const changelogPath = resolve("CHANGELOG.md");
const pkgRaw = readFileSync(pkgPath, "utf8");
const pkg = JSON.parse(pkgRaw) as { version: string };
const nextVersion = bumpVersion(pkg.version, target);
const today = new Date().toISOString().slice(0, 10);

const changelogRaw = readFileSync(changelogPath, "utf8");
const nextChangelog = stampChangelog(changelogRaw, nextVersion, today);
const section = extractReleaseSection(nextChangelog, nextVersion);

if (!dryRun) {
  const dirty = runGit(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty) {
    throw new Error("Working tree has uncommitted changes. Commit or stash them before cutting a release.");
  }
  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== "main") {
    throw new Error(`Switch to main before cutting a release (currently on "${branch}").`);
  }
  runGit(["fetch", "--quiet", "origin", "main"]);
  const behind = Number(runGit(["rev-list", "--count", "HEAD..origin/main"]));
  if (behind > 0) {
    throw new Error(`Local main is ${behind} commit(s) behind origin/main. Fast-forward first.`);
  }
  const existingTag = Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", `refs/tags/v${nextVersion}`]);
  if (existingTag.exitCode === 0) {
    throw new Error(`Tag v${nextVersion} already exists.`);
  }
}

if (dryRun) {
  console.log(`[dry-run] Would release v${nextVersion} (${pkg.version} -> ${nextVersion}) on ${today}`);
  console.log("--- Release notes preview ---");
  console.log(section);
  process.exit(0);
}

const nextPkg = pkgRaw.replace(
  /^(\s*"version"\s*:\s*")([^"]+)(")/mu,
  `$1${nextVersion}$3`,
);
if (nextPkg === pkgRaw) {
  throw new Error("Failed to update version field in package.json.");
}

writeFileSync(pkgPath, nextPkg, "utf8");
writeFileSync(changelogPath, nextChangelog, "utf8");

runGit(["add", "package.json", "CHANGELOG.md"]);
runGit(["commit", "-s", "-m", `chore(release): prepare Argus ${nextVersion}`]);
runGit(["tag", "-a", `v${nextVersion}`, "-m", `Argus v${nextVersion}`]);

console.log(`Prepared release v${nextVersion} locally (nothing pushed).`);
console.log("Review the commit, then publish when ready:");
console.log("  git show HEAD");
console.log(`  git push origin main v${nextVersion}`);
