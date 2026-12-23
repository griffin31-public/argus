/**
 * GitHub Release parsing, semver comparison, and multi-release aggregation.
 * Pure functions with no Node/env dependencies.
 */

export const STABLE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/u;

export function followsReleases(branch: string | null, version: string | null): boolean {
  return branch === null || branch === "main" || branch === "HEAD" || (branch === version && STABLE_TAG_RE.test(branch));
}

const MAX_ITEM_CHARS = 240;
const MAX_TOTAL_HIGHLIGHTS = 24;
const MAX_NOTES_CHARS = 6000;

export interface GitHubRelease {
  tag_name?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  html_url?: string | null;
}

export type ReleaseCategory = "security" | "features" | "fixes" | "changed";

export interface UpdateHighlightCategory {
  category: ReleaseCategory;
  items: { text: string; version: string }[];
}

const CATEGORY_META: { category: ReleaseCategory; pattern: RegExp }[] = [
  { category: "security", pattern: /^security\b/i },
  { category: "features", pattern: /^(added|new features?|features?)\b/i },
  { category: "fixes", pattern: /^(fixed|bug fixes?|fixes?)\b/i },
  { category: "changed", pattern: /^(changed|improvements?)\b/i },
];

function parseSemver(tag: string): [number, number, number] | null {
  const m = STABLE_TAG_RE.exec(tag.trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Compare two `vX.Y.Z` tags numerically (-1, 0, 1). */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function cleanBullet(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_ITEM_CHARS);
}

/**
 * Extract categorized bullet items from a GitHub Release body (or CHANGELOG section).
 * Recognizes Security, Added/Features, Fixed/Bug fixes, and Changed/Improvements headings.
 */
export function parseReleaseSections(body: string | null | undefined): Record<ReleaseCategory, string[]> {
  const result: Record<ReleaseCategory, string[]> = {
    security: [],
    features: [],
    fixes: [],
    changed: [],
  };
  if (!body) return result;

  let active: ReleaseCategory | null = null;
  let currentItem: string | null = null;
  const flush = () => {
    if (active && currentItem) {
      const cleaned = cleanBullet(currentItem);
      if (cleaned) result[active].push(cleaned);
    }
    currentItem = null;
  };

  for (const raw of body.split(/\r?\n/u)) {
    const line = raw.trimEnd();
    const headingMatch = /^#{2,3}\s+(.+)$/u.exec(line.trim());
    if (headingMatch) {
      flush();
      const title = headingMatch[1].trim();
      const matched = CATEGORY_META.find((c) => c.pattern.test(title));
      active = matched ? matched.category : null;
      continue;
    }
    if (!active) continue;

    const bulletMatch = /^\s*[-*]\s+(.+)$/u.exec(line);
    if (bulletMatch) {
      flush();
      currentItem = bulletMatch[1];
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flush();
    } else if (currentItem !== null && /^\s{2,}/u.test(line)) {
      currentItem += ` ${trimmed}`;
    } else {
      flush();
    }
  }
  flush();
  return result;
}

/**
 * Extract `**Upgrading…**` blocks from a sequence of Markdown lines.
 * A `null` entry (e.g. non-added lines in a git diff patch) closes any open block.
 */
export function extractUpgradingBlocks(lines: Iterable<string | null>): string | undefined {
  const blocks: string[] = [];
  let current: string[] | null = null;
  const close = () => {
    if (current) {
      while (current.length && current[current.length - 1].trim() === "") current.pop();
      if (current.length) blocks.push(current.join("\n"));
    }
    current = null;
  };

  for (const raw of lines) {
    if (raw === null) {
      close();
      continue;
    }
    const line = raw.trimEnd();
    const start = line.trimStart();
    if (start.startsWith("#")) {
      close();
      continue;
    }
    if (/^\*\*Upgrading\b/u.test(start)) {
      close();
      current = [start];
    } else if (current) {
      current.push(line);
    }
  }
  close();
  if (blocks.length === 0) return undefined;
  const notes = blocks.join("\n\n");
  return notes.length > MAX_NOTES_CHARS ? `${notes.slice(0, MAX_NOTES_CHARS).trimEnd()}\n\n…` : notes;
}

/**
 * Extract `**Upgrading…**` blocks from a release body: starts at a line beginning
 * with `**Upgrading` and runs until the next `#` heading.
 */
export function upgradeNotesFromBody(body: string | null | undefined): string | undefined {
  if (!body) return undefined;
  return extractUpgradingBlocks(body.split(/\r?\n/u));
}

/** The stable releases in CHANGELOG.md, newest first: each `## [X.Y.Z]` heading and the text under it. */
export function changelogReleases(markdown: string): (GitHubRelease & { tag_name: string })[] {
  const releases: { tag_name: string; body: string }[] = [];
  let lines: string[] | null = null;
  const close = () => {
    if (lines) releases[releases.length - 1].body = lines.join("\n").trim();
    lines = null;
  };
  for (const line of markdown.split(/\r?\n/u)) {
    if (/^## \[/u.test(line)) {
      close();
      const version = /^## \[(\d+\.\d+\.\d+)\]/u.exec(line)?.[1];
      if (version) {
        releases.push({ tag_name: `v${version}`, body: "" });
        lines = [];
      }
    } else lines?.push(line);
  }
  close();
  return releases;
}

export interface AggregatedReleases {
  latest: GitHubRelease;
  releasesAhead: number;
  hasSecurity: boolean;
  highlights: UpdateHighlightCategory[];
  releaseUpgradeNotes?: string;
  notesIncomplete?: boolean;
}

/**
 * Filter stable `vX.Y.Z` releases, pick the newest one, and aggregate highlights,
 * security urgency, and upgrading notes across all releases newer than the running install.
 */
export function aggregateReleases(
  releases: GitHubRelease[],
  opts: { currentVersion?: string | null; currentDate?: string | null },
): AggregatedReleases | null {
  const stable = releases
    .filter((r) => !r.draft && !r.prerelease && typeof r.tag_name === "string" && STABLE_TAG_RE.test(r.tag_name.trim()))
    .map((r) => ({ ...r, tag_name: r.tag_name!.trim() }))
    .sort((a, b) => compareSemver(b.tag_name, a.tag_name));

  if (stable.length === 0) return null;
  const latest = stable[0];

  let pending: typeof stable;
  if (opts.currentVersion && STABLE_TAG_RE.test(opts.currentVersion.trim())) {
    const cur = opts.currentVersion.trim();
    pending = stable.filter((r) => compareSemver(r.tag_name, cur) > 0);
  } else if (opts.currentDate) {
    const curMs = Date.parse(opts.currentDate);
    if (!Number.isNaN(curMs)) {
      const newer = stable.filter((r) => {
        const pubMs = r.published_at ? Date.parse(r.published_at) : Number.NaN;
        return !Number.isNaN(pubMs) && pubMs > curMs;
      });
      pending = newer.length > 0 ? newer : [latest];
    } else {
      pending = [latest];
    }
  } else {
    pending = [latest];
  }

  const buckets: Record<ReleaseCategory, { text: string; version: string }[]> = {
    security: [],
    features: [],
    fixes: [],
    changed: [],
  };
  const notesList: string[] = [];

  for (const rel of pending) {
    const parsed = parseReleaseSections(rel.body);
    for (const meta of CATEGORY_META) {
      for (const text of parsed[meta.category]) {
        buckets[meta.category].push({ text, version: rel.tag_name });
      }
    }
    const notes = upgradeNotesFromBody(rel.body);
    if (notes) notesList.push(notes);
  }

  const highlights: UpdateHighlightCategory[] = [];
  let remaining = MAX_TOTAL_HIGHLIGHTS;
  for (const meta of CATEGORY_META) {
    if (remaining <= 0) break;
    const items = buckets[meta.category].slice(0, remaining);
    if (items.length > 0) {
      highlights.push({ category: meta.category, items });
      remaining -= items.length;
    }
  }

  const hasSecurity = buckets.security.length > 0;
  const joinedNotes = notesList.join("\n\n");
  const releaseUpgradeNotes = joinedNotes
    ? joinedNotes.length > MAX_NOTES_CHARS
      ? `${joinedNotes.slice(0, MAX_NOTES_CHARS).trimEnd()}\n\n…`
      : joinedNotes
    : undefined;

  return {
    latest,
    releasesAhead: pending.length,
    notesIncomplete: joinedNotes.length > MAX_NOTES_CHARS || pending.some((r) => !r.body?.trim() ||
      (r.tag_name === "v0.7.0" && !upgradeNotesFromBody(r.body))),
    hasSecurity,
    highlights,
    ...(releaseUpgradeNotes ? { releaseUpgradeNotes } : {}),
  };
}
