// Shared by the portal and the installer. Never import the application database or settings here.
import { eligible } from "./compatibility";
import { createHash } from "node:crypto";
import type { UpdateCheckResult } from "@/db/schema";
import { aggregateReleases, extractUpgradingBlocks, STABLE_TAG_RE, type GitHubRelease } from "./releases";

export const UPDATE_REPO = "griffin31-public/argus";
const MAX_CHANGES = 10;
/** GitHub's compare API returns at most 250 commits and 300 files. */
export const GITHUB_COMPARE_MAX_COMMITS = 250;
export const GITHUB_COMPARE_MAX_FILES = 300;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;

interface CompareCommit {
  sha?: string;
  commit?: { message?: string; committer?: { date?: string } | null; author?: { date?: string } | null };
}
interface CompareFile {
  filename?: string;
  status?: string;
  patch?: string;
}
export interface CompareResponse {
  status?: string;
  ahead_by?: number;
  behind_by?: number;
  total_commits?: number;
  commits?: CompareCommit[];
  files?: CompareFile[];
}

/** A new migration file under drizzle/, e.g. drizzle/0036_giant_legion.sql. */
const MIGRATION_RE = /^drizzle\/\d{4}_[\w-]+\.sql$/u;

/**
 * The "**Upgrading…**" paragraphs a change adds to CHANGELOG.md, from the diff's added
 * lines. A block starts at a line beginning with **Upgrading and runs to the next
 * heading or the next line that wasn't added.
 */
export function upgradeNotesFromPatch(patch: string | undefined): string | undefined {
  if (!patch) return undefined;
  return extractUpgradingBlocks(
    patch.split("\n").map((line) => (line.startsWith("+") && !line.startsWith("+++") ? line.slice(1) : null)),
  );
}

function firstLine(message: string | undefined): string {
  return (message ?? "").split("\n")[0].trim().slice(0, 200);
}

/** Turn GitHub's compare answer for `<commit>...<target>` into what the portal shows. */
export function interpretCompare(
  commit: string,
  body: CompareResponse,
  checkedAt: string,
  opts: { treatBehindAsUpToDate?: boolean } = {},
): UpdateCheckResult {
  // base = this install, head = target release tag.
  // "behind" means this checkout has newer commits (e.g. README updates on main) after the release tag.
  if (body.status === "identical" || (body.status === "behind" && opts.treatBehindAsUpToDate !== false)) {
    return { checkedAt, commit, state: "up-to-date" };
  }
  if (body.status !== "ahead") return { checkedAt, commit, state: "custom" };
  const commits = (body.commits ?? []).filter((c) => typeof c.sha === "string");
  const changes = commits
    .map((c) => ({
      sha: c.sha as string,
      title: firstLine(c.commit?.message),
      date: c.commit?.committer?.date ?? c.commit?.author?.date ?? "",
    }))
    .reverse();
  const behindBy = body.ahead_by ?? body.total_commits ?? changes.length;
  const commitsTruncated = behindBy > commits.length;
  const files = body.files ?? [];
  const migrations = files.filter((f) => f.status === "added" && MIGRATION_RE.test(f.filename ?? "")).length;
  const changelog = files.find((f) => f.filename === "CHANGELOG.md");
  const filesTruncated =
    files.length >= GITHUB_COMPARE_MAX_FILES || (changelog !== undefined && changelog.patch === undefined);
  const truncated = commitsTruncated || filesTruncated;
  // When compare truncates commits (>250), changes[0] is commit #250, not the target tag's commit.
  const latest = commitsTruncated ? undefined : changes[0];
  return {
    checkedAt,
    commit,
    state: "available",
    behindBy,
    latestCommit: latest?.sha,
    latestDate: latest?.date || undefined,
    changes: changes.slice(0, MAX_CHANGES),
    migrations,
    upgradeNotes: upgradeNotesFromPatch(changelog?.patch),
    ...(truncated ? { truncated: true } : {}),
  };
}

type Read = (path: string) => Promise<Response>;
class Incomplete extends Error {}
class Unavailable extends Error {}

async function json(response: Response): Promise<unknown> {
  if (!response.ok) {
    throw new Unavailable(
      [403, 429].includes(response.status) ? "GitHub rate limit" : `GitHub answered ${response.status}`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new Incomplete();
  }
}

export async function published(read: Read): Promise<GitHubRelease[]> {
  const releases: GitHubRelease[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= 10; page++) {
    // Only ever follow pagination on the configured origin, not an arbitrary Link URL.
    const response = await read(`releases?per_page=20${page === 1 ? "" : `&page=${page}`}`);
    const data = await json(response);
    if (!Array.isArray(data) || data.length > 20) throw new Incomplete();
    for (const item of data) {
      if (
        !item ||
        typeof item.draft !== "boolean" ||
        typeof item.prerelease !== "boolean" ||
        typeof item.tag_name !== "string"
      )
        throw new Incomplete();
      if (item.draft || item.prerelease) continue;
      const tag: string = item.tag_name;
      if (!STABLE_TAG_RE.test(tag.trim())) continue;
      if (
        tag !== tag.trim() ||
        !tag
          .slice(1)
          .split(".")
          .every((n) => Number.isSafeInteger(+n) && String(+n) === n) ||
        seen.has(tag) ||
        typeof item.published_at !== "string" ||
        !Number.isFinite(Date.parse(item.published_at)) ||
        (item.body != null && typeof item.body !== "string")
      )
        throw new Incomplete();
      releases.push(item);
      seen.add(tag);
    }
    if (data.length < 20 && !/rel="next"/.test(response.headers.get("link") ?? "")) return releases;
  }
  throw new Incomplete();
}

export async function selectRelease(read: Read, version?: string | null, date?: string | null) {
  const agg = aggregateReleases(await published(read), { currentVersion: version, currentDate: date });
  const tag = agg?.latest.tag_name;
  if (!agg || !tag) throw new Incomplete();
  const head = (await json(await read(`commits/${tag}`))) as CompareCommit | null;
  if (!head || typeof head.sha !== "string" || !COMMIT_SHA_RE.test(head.sha)) throw new Incomplete();
  return { agg, tag, sha: head.sha };
}

export async function fetchLatestUpdate(
  read: Read,
  info: { commit: string | null; version?: string | null; date?: string | null },
  checkedAt: string,
): Promise<UpdateCheckResult> {
  const commit = info.commit!;
  try {
    const { agg, tag, sha } = await selectRelease(read, info.version, info.date);
    const response = await read(`compare/${commit}...${sha}`);
    if (response.status === 404) return { checkedAt, commit, state: "custom" };
    const body = (await json(response)) as CompareResponse | null;
    if (!body || !["ahead", "behind", "diverged", "identical"].includes(body.status ?? "")) throw new Incomplete();
    const result = interpretCompare(commit, body, checkedAt);
    if (result.state === "custom") return result;
    result.latestVersion = tag;
    result.latestDate = agg.latest.published_at ?? undefined;
    result.releaseUrl = `https://github.com/${UPDATE_REPO}/releases/tag/${tag}`;
    if (result.state === "up-to-date") return result;
    if (result.latestCommit && result.latestCommit !== sha) throw new Incomplete();
    if (!result.latestCommit || !Array.isArray(body.files) || !Array.isArray(body.commits)) result.truncated = true;
    result.latestCommit = sha;
    result.releasesAhead = agg.releasesAhead;
    result.hasSecurity = agg.hasSecurity;
    if (agg.highlights.length > 0) result.highlights = agg.highlights;
    const notes = [...new Set([agg.releaseUpgradeNotes, result.upgradeNotes].filter(Boolean))].join("\n\n");
    if (agg.notesIncomplete || notes.length > 6000) result.truncated = true;
    result.upgradeNotes = notes.slice(0, 6000) || undefined;
    result.managedPath = !result.truncated && (await eligible(read, sha, info.version, tag));
    result.notesHash = createHash("sha256").update(notes).digest("hex");
    return result;
  } catch (error) {
    if (error instanceof Incomplete) return { checkedAt, commit, state: "incomplete" };
    if (error instanceof Unavailable) return { checkedAt, commit, state: "unreachable", error: error.message };
    throw error;
  }
}
