/**
 * Contribution guard for community report pull requests (CI).
 *
 *   bun scripts/check-contribution.ts --base origin/dev [--head pr/head]
 *
 * A pull request that adds or changes a community report may touch only
 * `community-reports/<id>.yaml`, `community-reports/<id>.md` and the generated
 * catalog doc. The two files must not hold hidden or direction-changing
 * characters or HTML, and the YAML (with its fixture) must not hold
 * real-looking email addresses or tenant/object IDs. Every link is listed so
 * the review can check where it goes. When a pull request sets or changes a
 * report's `author`, it must be the handle of whoever opened the pull request;
 * only maintainers may write `@argus-maintainers` (or credit someone else).
 * Pull requests that touch no report file pass untouched.
 *
 * In CI it runs from the base branch (`contribution-guard.yml`, on
 * `pull_request_target`), so a pull request can't change the guard that checks
 * it. It reads the pull request's files with `git show` as text and never runs
 * them. Node built-ins only: CI runs it without `bun install`.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

export const CATALOG_DOC = "docs/04-Guides/report-catalog.md";
const REPORT_DIR = "community-reports/";
const REPORT_FILE_RE = /^community-reports\/([a-z0-9][a-z0-9-]{2,48})\.(yaml|md)$/;
const README = "community-reports/README.md";

// Zero-width, soft hyphen, BOM, bidi controls (U+202A-E, U+2066-9) and other invisible format characters.
const HIDDEN_RE = /[­᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const HTML_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?>|<!--/;
const LINK_RE = /\bhttps?:\/\/[^\s)<>"'`\]]+/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const GUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;

/** The handle the maintainers' own reports carry. Outside contributors can't use it. */
export const MAINTAINERS_HANDLE = "@argus-maintainers";
/** GitHub `author_association` values that count as a maintainer of this repository. */
const MAINTAINER_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const AUTHOR_LINE_RE = /^author:\s*["']?([^"'#\s]+)["']?\s*(?:#.*)?$/m;

/** Who opened the pull request, as GitHub reports it. Left out on a local run. */
export type PrOpener = {
  /** GitHub login of the pull request's author, without `@`. */
  login: string;
  /** The pull request's `author_association` (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...). */
  association: string;
};

export type GuardOptions = {
  opener?: PrOpener;
  /** A file's text on the base branch, or null when it doesn't exist there. */
  readBase?: (path: string) => string | null;
};

/** The `author:` value of a report YAML, read as text (no YAML parser in CI). */
export const reportAuthor = (yaml: string | null): string | null => (yaml ? (AUTHOR_LINE_RE.exec(yaml)?.[1] ?? null) : null);

export const isMaintainer = (opener: PrOpener) => MAINTAINER_ASSOCIATIONS.has(opener.association.toUpperCase());

/**
 * A report's `author` is the contributor's credit in the catalog and in every
 * email. When a pull request sets or changes it, it must be the opener's own
 * handle; maintainers may set any handle, `@argus-maintainers` included.
 */
function checkAuthor(file: string, head: string, opts: GuardOptions, result: GuardResult): void {
  const { opener } = opts;
  if (!opener) return;
  const author = reportAuthor(head);
  if (!author || author === reportAuthor(opts.readBase?.(file) ?? null)) return;
  if (isMaintainer(opener)) return;
  if (author.toLowerCase() === MAINTAINERS_HANDLE) {
    result.problems.push(`${file}: author ${MAINTAINERS_HANDLE} is for reports by the Argus maintainers; use your own handle @${opener.login}`);
  } else if (author.toLowerCase() !== `@${opener.login.toLowerCase()}`) {
    result.problems.push(`${file}: author ${author} must be your own GitHub handle, the one that opened this pull request: @${opener.login}`);
  }
}

export type GuardResult = {
  /** True when the pull request adds, changes or removes a community report file. */
  reportPr: boolean;
  problems: string[];
  links: { file: string; line: number; url: string }[];
};

/** Fictional data only: `*.example` domains (`contoso.example`). */
const fictionalDomain = (domain: string) => domain.toLowerCase().endsWith(".example");

/**
 * Made-up IDs carry an all-zero group, as the shipped fixtures do
 * (`5a1c2e3f-0000-4000-8000-000000000001`); a real GUID almost never does.
 */
const madeUpGuid = (guid: string) => guid.split("-").some((g) => /^0+$/.test(g));

function scanText(file: string, text: string, isYaml: boolean, result: GuardResult): void {
  text.split("\n").forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    if (HIDDEN_RE.test(line)) result.problems.push(`${at}: hidden or direction-changing character`);
    if (HTML_RE.test(line)) result.problems.push(`${at}: HTML is not allowed, use plain Markdown`);
    for (const m of line.matchAll(LINK_RE)) result.links.push({ file, line: i + 1, url: m[0] });
    if (!isYaml) return;
    for (const m of line.matchAll(EMAIL_RE)) {
      if (!fictionalDomain(m[1])) result.problems.push(`${at}: real-looking email ${m[0]}, use a made-up address such as name@contoso.example`);
    }
    for (const m of line.matchAll(GUID_RE)) {
      if (!madeUpGuid(m[0])) result.problems.push(`${at}: real-looking ID ${m[0]}, use a made-up one such as 5a1c2e3f-0000-4000-8000-000000000001`);
    }
  });
}

/**
 * Check one pull request. `readFile` returns null for a file the pull request
 * deleted.
 */
export function checkContribution(
  changedFiles: string[],
  readFile: (path: string) => string | null,
  opts: GuardOptions = {},
): GuardResult {
  const result: GuardResult = { reportPr: false, problems: [], links: [] };
  const reportFiles = changedFiles.filter((f) => f.startsWith(REPORT_DIR) && f !== README);
  if (reportFiles.length === 0) return result;
  result.reportPr = true;

  const ids = new Set<string>();
  for (const f of reportFiles) {
    const m = REPORT_FILE_RE.exec(f);
    if (m) ids.add(m[1]);
    else result.problems.push(`${f}: only <id>.yaml and <id>.md belong in community-reports/`);
  }
  if (ids.size > 1) result.problems.push(`one report per pull request, this one changes: ${[...ids].sort().join(", ")}`);

  const others = changedFiles.filter((f) => !reportFiles.includes(f) && f !== CATALOG_DOC);
  for (const f of others) {
    result.problems.push(`${f}: a report pull request may change only its two files and ${CATALOG_DOC}; open a separate pull request for this`);
  }

  for (const f of reportFiles) {
    if (!REPORT_FILE_RE.test(f)) continue;
    const text = readFile(f);
    if (text === null) continue;
    scanText(f, text, f.endsWith(".yaml"), result);
    if (f.endsWith(".yaml")) checkAuthor(f, text, opts, result);
  }
  return result;
}

const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

function changedFiles(base: string, head: string): string[] {
  return git(["diff", "--name-only", "--no-renames", `${base}...${head}`])
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** A file's text at `head`, or null when the pull request deleted it. */
function fileAt(head: string, path: string): string | null {
  try {
    return execFileSync("git", ["show", `${head}:${path}`], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

function main(): void {
  const base = arg("--base");
  const head = arg("--head") ?? "HEAD";
  if (!base) {
    console.error("usage: bun scripts/check-contribution.ts --base <git ref> [--head <git ref>]");
    process.exit(2);
  }
  // In CI the workflow passes who opened the pull request (from the event, not from the pull request's files).
  const login = process.env.PR_AUTHOR?.trim();
  const opener = login ? { login, association: process.env.PR_AUTHOR_ASSOCIATION?.trim() ?? "NONE" } : undefined;
  const result = checkContribution(changedFiles(base, head), (p) => fileAt(head, p), {
    opener,
    readBase: (p) => fileAt(base, p),
  });
  if (!result.reportPr) {
    console.log("No community report changes: contribution guard not needed.");
    return;
  }

  const lines = [
    "## Community report contribution guard",
    "",
    result.links.length ? "Links for the review to check:" : "No links.",
    ...result.links.map((l) => `- ${l.file}:${l.line} ${l.url}`),
    "",
    result.problems.length ? "Problems:" : "No problems found.",
    ...result.problems.map((p) => `- ${p}`),
  ];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  if (result.problems.length) process.exit(1);
}

if (import.meta.main) main();
