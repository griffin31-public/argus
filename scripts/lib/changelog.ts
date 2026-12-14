/**
 * Helpers for CHANGELOG.md & version bumping (`scripts/release.ts` and `scripts/release-notes.ts`).
 */

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/u;

export function parsePlainSemver(v: string): [number, number, number] | null {
  const m = SEMVER_RE.exec(v.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function comparePlainSemver(a: string, b: string): number {
  const pa = parsePlainSemver(a);
  const pb = parsePlainSemver(b);
  if (!pa || !pb) throw new Error(`Invalid semver comparison: "${a}" vs "${b}"`);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Compute the next X.Y.Z version from `current` given `"patch"`, `"minor"`, `"major"`,
 * or an explicit `"X.Y.Z"` strictly greater than `current`.
 */
export function bumpVersion(current: string, bump: string): string {
  const parsed = parsePlainSemver(current);
  if (!parsed) throw new Error(`Current package.json version "${current}" is not X.Y.Z`);
  const [maj, min, pat] = parsed;
  if (bump === "patch") return `${maj}.${min}.${pat + 1}`;
  if (bump === "minor") return `${maj}.${min + 1}.0`;
  if (bump === "major") return `${maj + 1}.0.0`;

  const clean = bump.trim().replace(/^v/u, "");
  if (!parsePlainSemver(clean)) {
    throw new Error(`Invalid bump target "${bump}". Use patch, minor, major, or X.Y.Z.`);
  }
  if (comparePlainSemver(clean, current) <= 0) {
    throw new Error(`Target version ${clean} must be greater than current version ${current}.`);
  }
  return clean;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Move non-empty content under `## [Unreleased]` into `## [<version>] — <dateIso>`
 * and leave an empty `## [Unreleased]` heading above it.
 */
export function stampChangelog(markdown: string, version: string, dateIso: string): string {
  const lines = markdown.split(/\r?\n/u);
  const unreleasedIdx = lines.findIndex((l) => /^## \[Unreleased\]\s*$/u.test(l));
  if (unreleasedIdx === -1) {
    throw new Error("CHANGELOG.md is missing an `## [Unreleased]` heading.");
  }
  const existingRe = new RegExp(`^## \\[${escapeRegExp(version)}\\](?:\\s|$)`, "u");
  if (lines.some((l) => existingRe.test(l))) {
    throw new Error(`CHANGELOG.md already has an entry for [${version}].`);
  }

  let nextHeadingIdx = lines.length;
  for (let i = unreleasedIdx + 1; i < lines.length; i++) {
    if (/^## \[/u.test(lines[i])) {
      nextHeadingIdx = i;
      break;
    }
  }

  const bodyLines = lines.slice(unreleasedIdx + 1, nextHeadingIdx);
  while (bodyLines.length && bodyLines[0].trim() === "") bodyLines.shift();
  while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === "") bodyLines.pop();
  if (bodyLines.length === 0) {
    throw new Error("CHANGELOG.md `## [Unreleased]` has no notes to release.");
  }

  const out = [
    ...lines.slice(0, unreleasedIdx + 1),
    "",
    `## [${version}] — ${dateIso}`,
    "",
    ...bodyLines,
    "",
    ...lines.slice(nextHeadingIdx),
  ];
  return out.join("\n");
}

/**
 * Extract the Markdown body of `## [<version>]` (matching em-dash, en-dash, hyphen, or bare)
 * up to the next `## [` heading.
 */
export function extractReleaseSection(markdown: string, version: string): string {
  const clean = version.trim().replace(/^v/u, "");
  const lines = markdown.split(/\r?\n/u);
  const headingRe = new RegExp(`^## \\[${escapeRegExp(clean)}\\](?:\\s*[—–-]\\s*.*|\\s*)$`, "u");
  const startIdx = lines.findIndex((l) => headingRe.test(l));
  if (startIdx === -1) {
    throw new Error(`CHANGELOG.md has no \`## [${clean}]\` section.`);
  }
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^## \[/u.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  const body = lines.slice(startIdx + 1, endIdx);
  while (body.length && body[0].trim() === "") body.shift();
  while (body.length && body[body.length - 1].trim() === "") body.pop();
  if (body.length === 0) {
    throw new Error(`CHANGELOG.md section \`## [${clean}]\` is empty.`);
  }
  return body.join("\n");
}
