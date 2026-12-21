/**
 * Print formatted GitHub Release notes for `<tag>` from CHANGELOG.md, after verifying
 * package.json version matches `<tag>`. Used by `.github/workflows/release.yml`.
 *
 * Usage: bun run scripts/release-notes.ts v0.7.0
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractReleaseSection } from "./lib/changelog";
import { UPDATE_REPO } from "../src/services/update/release-source";

const TAG_RE = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u;

const tag = (process.argv[2] ?? "").trim();
const match = TAG_RE.exec(tag);
if (!match) {
  console.error(`Usage: bun run scripts/release-notes.ts <vX.Y.Z> (got "${tag}")`);
  process.exit(1);
}

const tagVersion = match[1];
const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version?: string };
if (pkg.version !== tagVersion) {
  console.error(`package.json version (${pkg.version ?? "missing"}) does not match tag ${tag}.`);
  process.exit(1);
}

const changelog = readFileSync(resolve("CHANGELOG.md"), "utf8");
const root = `https://github.com/${UPDATE_REPO}/blob/${tag}/`;
// Match only the destination, leaving any title, reference label and delimiters intact.
const section = extractReleaseSection(changelog, tagVersion).replace(
  /(\]\([ \t]*|^ {0,3}\[[^\]\n]+\]:[ \t]*)(?:<([^>\n]+)>|([^\s)<>]+))/gmu,
  (original, prefix: string, angled: string | undefined, bare: string) => {
    const path = angled ?? bare;
    if (/^(?:[a-z][\w+.-]*:|\/\/|#)/iu.test(path)) return original;
    const url = new URL(path.replace(/^\//u, ""), root);
    if (!url.href.startsWith(root)) return original;
    return prefix + (angled ? `<${url.href}>` : url.href);
  },
);

const output = [
  section,
  "",
  "---",
  "",
  "### Install or update",
  "",
  `For a local build, verify the [release checkout](${root}INSTALL.md#install) first.`,
  "",
  "For existing installations, read every skipped release's upgrade notes. Run `./install.sh doctor` where supported.",
  `Use the [manual bridge](${root}INSTALL.md#manual-bridge) unless the exact upgrade path is qualified.`,
  "",
].join("\n");

process.stdout.write(output);
