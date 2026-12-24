// Shared by the portal and the installer. Never import the application database or settings here.
import { createHash } from "node:crypto";
import type { UpdateCheckResult } from "@/db/schema";
import { managed, validRoutes, type Route } from "./compatibility";
import { aggregateReleases, changelogReleases, compareSemver, STABLE_TAG_RE } from "./releases";

/**
 * Where Argus learns about releases: one small file, `update.json`, that release.yml attaches to
 * every GitHub Release. It is an ordinary download, so it doesn't use GitHub's API, whose limit
 * without an account (60 calls an hour, shared by everyone behind one address) stopped updates.
 *
 * The file only says what to look at. The host updater checks the tag, commit, notes and upgrade
 * path against Git, and the image against its signature, before it changes anything.
 */
export const UPDATE_REPO = "griffin31-public/argus";
const FILE = "update.json";
const REPO_URL = `https://github.com/${UPDATE_REPO}`;
/** GitHub answers a download with redirects to its file hosts. Follow no other host. */
const HOSTS = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const MAX_REDIRECTS = 4;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_NOTES = 6000;
const COMMIT_RE = /^[0-9a-f]{40}$/u;

export interface ReleaseFile {
  schema: 1;
  /** This release, its full commit and that commit's date (ISO). */
  tag: string;
  sha: string;
  date: string;
  /** CHANGELOG.md and release/upgrade-paths.json, as they are in that commit. */
  changelog: string;
  paths: Route[];
  /** Every stable release up to this one: its commit and how many database migrations it has. */
  releases: Record<string, { sha: string; migrations: number }>;
}

/** GitHub gave no usable answer. The message is safe to show; `retryAt` (ISO) is when to try again. */
export class GitHubError extends Error {
  readonly kind: "limited" | "unreachable" | "incomplete";
  readonly retryAt?: string;
  constructor(kind: GitHubError["kind"], message: string, retryAt?: string) {
    super(message);
    this.kind = kind;
    this.retryAt = retryAt;
  }
}
export const incomplete = () => new GitHubError("incomplete", "The release information on GitHub is incomplete");

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** The newest release offered to everyone, or one exact published release. */
export function releaseFileUrl(tag?: string): string {
  if (tag === undefined) return `${REPO_URL}/releases/latest/download/${FILE}`;
  if (!STABLE_TAG_RE.test(tag)) throw incomplete();
  return `${REPO_URL}/releases/download/${tag}/${FILE}`;
}

/** When GitHub says to come back: Retry-After (seconds or a date), else the end of its hourly window. */
export function retryAt(headers: Headers, now = Date.now()): string | undefined {
  const after = headers.get("retry-after")?.trim();
  let at = Number.NaN;
  if (after) at = /^\d+$/u.test(after) ? now + Number(after) * 1000 : Date.parse(after);
  else if (headers.get("x-ratelimit-remaining") === "0") at = Number(headers.get("x-ratelimit-reset")) * 1000;
  // A wrong clock or header must not send anyone away for days.
  return at > now && at - now <= 24 * 60 * 60_000 ? new Date(at).toISOString() : undefined;
}

async function download(doFetch: FetchLike, start: string): Promise<string> {
  let url = start;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await doFetch(url, { redirect: "manual", signal, headers: { "User-Agent": "argus-update-check" } });
      if (res.status >= 300 && res.status < 400) {
        const next = new URL(res.headers.get("location") ?? "", url);
        if (next.protocol !== "https:" || next.port || !HOSTS.has(next.hostname)) throw incomplete();
        url = next.href;
        continue;
      }
      if (res.status === 403 || res.status === 429)
        throw new GitHubError("limited", "GitHub is limiting requests from this network", retryAt(res.headers));
      if (res.status === 404) throw incomplete();
      if (!res.ok) throw new GitHubError("unreachable", `GitHub answered with an error (${res.status})`);
      if (Number(res.headers.get("content-length")) > MAX_BYTES) throw incomplete();
      const text = await res.text();
      if (text.length > MAX_BYTES) throw incomplete();
      return text;
    }
    throw incomplete();
  } catch (err) {
    if (err instanceof GitHubError) throw err;
    if (err instanceof Error && err.name === "TimeoutError")
      throw new GitHubError("unreachable", "GitHub didn't answer in time");
    throw new GitHubError("unreachable", "Couldn't reach github.com from this server");
  }
}

/** Accept only a complete file that agrees with itself. */
export function parseReleaseFile(text: string, wanted?: string): ReleaseFile {
  let f: ReleaseFile;
  try {
    f = JSON.parse(text) as ReleaseFile;
  } catch {
    throw incomplete();
  }
  const isTag = (v: unknown): v is string => typeof v === "string" && STABLE_TAG_RE.test(v);
  const isSha = (v: unknown): v is string => typeof v === "string" && COMMIT_RE.test(v);
  if (
    f?.schema !== 1 ||
    !isTag(f.tag) ||
    (wanted !== undefined && f.tag !== wanted) ||
    !isSha(f.sha) ||
    typeof f.date !== "string" ||
    !Number.isFinite(Date.parse(f.date)) ||
    typeof f.changelog !== "string" ||
    !validRoutes(f.paths, f.tag) ||
    !f.releases ||
    typeof f.releases !== "object" ||
    f.releases[f.tag]?.sha !== f.sha ||
    !Object.entries(f.releases).every(
      ([tag, r]) =>
        isTag(tag) &&
        compareSemver(tag, f.tag) <= 0 &&
        isSha(r?.sha) &&
        Number.isSafeInteger(r.migrations) &&
        r.migrations >= 0,
    )
  )
    throw incomplete();
  return f;
}

export async function readReleaseFile(doFetch: FetchLike, tag?: string): Promise<ReleaseFile> {
  return parseReleaseFile(await download(doFetch, releaseFileUrl(tag)), tag);
}

/** What a release means for this install. Pure: the portal and the host updater get the same answer. */
export function describeUpdate(
  file: ReleaseFile,
  info: { commit: string | null; version?: string | null },
  checkedAt: string,
): UpdateCheckResult {
  const commit = info.commit ?? "";
  const version = info.version ?? "";
  const about = {
    checkedAt,
    commit,
    latestVersion: file.tag,
    latestDate: file.date,
    releaseUrl: `${REPO_URL}/releases/tag/${file.tag}`,
  };
  if (STABLE_TAG_RE.test(version) && compareSemver(version, file.tag) > 0) {
    // A release that isn't offered to everyone yet: this install is ahead of the newest offer.
    return { checkedAt, commit, state: "up-to-date" };
  }
  const own = Object.hasOwn(file.releases, version) ? file.releases[version] : undefined;
  if (own?.sha !== commit) return { checkedAt, commit, state: "custom" };
  if (version === file.tag) return { ...about, state: "up-to-date" };

  const sections = changelogReleases(file.changelog);
  // Notes are complete only when the changelog covers both ends of the jump.
  const covered = [version, file.tag].every((tag) => sections.some((s) => s.tag_name === tag));
  const agg = aggregateReleases(
    sections.filter((s) => compareSemver(s.tag_name, file.tag) <= 0),
    { currentVersion: version },
  );
  if (!covered || !agg) return { checkedAt, commit, state: "incomplete" };
  const notes = agg.releaseUpgradeNotes ?? "";
  const truncated = agg.notesIncomplete || notes.length > MAX_NOTES;
  return {
    ...about,
    state: "available",
    latestCommit: file.sha,
    releasesAhead: agg.releasesAhead,
    hasSecurity: agg.hasSecurity,
    ...(agg.highlights.length > 0 ? { highlights: agg.highlights } : {}),
    migrations: Math.max(0, file.releases[file.tag].migrations - own.migrations),
    upgradeNotes: notes.slice(0, MAX_NOTES) || undefined,
    notesHash: createHash("sha256").update(notes).digest("hex"),
    managedPath: !truncated && managed(version, file.tag, file.paths),
    ...(truncated ? { truncated: true } : {}),
  };
}
