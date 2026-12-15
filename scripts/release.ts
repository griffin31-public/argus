/** Prepare a two-file change for review, or verify an existing release. Never commit, tag, fetch or publish. */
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

const [mode, target, ...flags] = process.argv.slice(2);
const pkgPath = resolve("package.json"),
  logPath = resolve("CHANGELOG.md");
const raw = readFileSync(pkgPath, "utf8"),
  log = readFileSync(logPath, "utf8");
const { version } = JSON.parse(raw) as { version: string };
if (!target || flags.length > 1 || flags.some((f) => f !== "--dry-run"))
  throw Error("Use prepare <bump> [--dry-run] or verify <tag>");
if (mode === "verify") {
  if (flags.length || !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(target) || target !== `v${version}`)
    throw Error("Version mismatch");
  const section = extractReleaseSection(log, version);
  if (!section.trim()) throw Error("Missing release notes");
  console.log(`Verified ${target}`);
} else if (mode === "prepare") {
  const next = bumpVersion(version, target),
    tag = `v${next}`;
  if (
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(next) ||
    !next.split(".").every((n) => Number.isSafeInteger(Number(n)))
  )
    throw Error("Invalid version");
  if (runGit(["status", "--porcelain"])) throw Error("Dirty release checkout");
  if (
    runGit(["branch", "--show-current"]) !== `release/${tag}` ||
    runGit(["rev-parse", "HEAD"]) !== runGit(["rev-parse", "origin/dev"])
  )
    throw Error("Branch must start at refreshed dev");
  if (runGit(["tag", "--list", tag])) throw Error("Existing tag");
  const stamped = stampChangelog(log, next, new Date().toISOString().slice(0, 10));
  const updated = raw.replace(/^(\s*"version"\s*:\s*")([^"]+)(")/mu, (_, a, _old, b) => `${a}${next}${b}`);
  if (JSON.parse(updated).version !== next) throw Error("Could not stamp package");
  console.log(extractReleaseSection(stamped, next));
  if (!flags.includes("--dry-run")) {
    writeFileSync(pkgPath, updated);
    writeFileSync(logPath, stamped);
  }
} else throw Error("Release action not recognized");
