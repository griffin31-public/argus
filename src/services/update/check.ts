import { getEnv } from "@/config/env";
import { settingsDao } from "@/db/dao/settings";
import type { UpdateCheckResult } from "@/db/schema";
import { buildInfo } from "./build-info";
import { aggregateReleases, type GitHubRelease } from "./releases";

/**
 * Update check: twice a day the server (never the browser) asks GitHub's public
 * Releases & compare APIs what stable release exists beyond this install's commit.
 * GitHub sees the server's IP and the commit id, nothing else. The answer is kept
 * in the settings row, so pages read the cached result and nothing waits on GitHub.
 */

export const UPDATE_REPO = "griffin31-public/argus";
export const UPDATE_BRANCH = "main";
/** Twice a day, UTC. The odd minute keeps installs from all calling at :00. */
export const UPDATE_CHECK_CRON = "17 3,15 * * *";
/** A result older than this is refreshed shortly after start. */
export const UPDATE_CHECK_MAX_AGE_MS = 12 * 60 * 60_000;
const TIMEOUT_MS = 10_000;
const MAX_CHANGES = 10;
const MAX_NOTES = 6000;
/** GitHub's compare API returns at most 250 commits and 300 files. */
export const GITHUB_COMPARE_MAX_COMMITS = 250;
export const GITHUB_COMPARE_MAX_FILES = 300;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;

/** ARGUS_UPDATE_CHECK=off turns the check off for good; the Settings switch can't turn it on. */
export function updateCheckAllowed(): boolean {
  return getEnv().ARGUS_UPDATE_CHECK !== "off";
}

export function updateCheckEnabled(): boolean {
  return updateCheckAllowed() && settingsDao.get().updateCheckEnabled;
}

export function lastUpdateCheck(): UpdateCheckResult | null {
  return settingsDao.get().updateCheck ?? null;
}

/** True when the cached answer is missing, older than 12 hours, or for another commit. */
export function updateCheckDue(now = Date.now()): boolean {
  const commit = buildInfo().commit;
  if (!commit || !updateCheckEnabled()) return false;
  const last = lastUpdateCheck();
  if (!last || last.commit !== commit) return true;
  const at = Date.parse(last.checkedAt);
  return Number.isNaN(at) || now - at > UPDATE_CHECK_MAX_AGE_MS;
}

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
  const blocks: string[] = [];
  let current: string[] | null = null;
  const close = () => {
    if (current) {
      while (current.length && current[current.length - 1].trim() === "") current.pop();
      if (current.length) blocks.push(current.join("\n"));
    }
    current = null;
  };
  for (const line of patch.split("\n")) {
    const added = line.startsWith("+") && !line.startsWith("+++");
    const text = added ? line.slice(1) : "";
    if (!added || text.startsWith("#")) {
      close();
      continue;
    }
    if (/^\*\*Upgrading\b/u.test(text)) {
      close();
      current = [text];
    } else if (current) {
      current.push(text);
    }
  }
  close();
  if (blocks.length === 0) return undefined;
  const notes = blocks.join("\n\n");
  return notes.length > MAX_NOTES ? `${notes.slice(0, MAX_NOTES).trimEnd()}\n\n…` : notes;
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
  // When compare truncates commits (>250), changes[0] is commit #250, not main's HEAD.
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

type FetchLike = (url: string, init: RequestInit & { proxy?: string }) => Promise<Response>;

let inFlight: Promise<UpdateCheckResult | null> | null = null;

/**
 * Ask GitHub now and store the answer. Returns null (and stores nothing) when the
 * check is off or this build has no commit id. Never throws: a failed call is stored
 * as "unreachable" and the next slot tries again.
 */
export function runUpdateCheck(opts: { fetchImpl?: FetchLike; force?: boolean } = {}): Promise<UpdateCheckResult | null> {
  if (inFlight) return inFlight;
  inFlight = doCheck(opts).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doCheck({ fetchImpl, force }: { fetchImpl?: FetchLike; force?: boolean }): Promise<UpdateCheckResult | null> {
  const info = buildInfo();
  const commit = info.commit;
  if (!commit || !updateCheckAllowed()) return null;
  if (!force && !settingsDao.get().updateCheckEnabled) return null;
  const checkedAt = new Date().toISOString();
  const proxy = getEnv().ARGUS_HTTPS_PROXY?.trim();
  const doFetch: FetchLike = fetchImpl ?? ((u, init) => fetch(u, init));
  const fetchGitHub = (path: string) =>
    doFetch(`https://api.github.com/repos/${UPDATE_REPO}/${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "argus-update-check",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(proxy ? { proxy } : {}),
    });
  const rateOrStatus = (status: number): UpdateCheckResult => ({
    checkedAt,
    commit,
    state: "unreachable",
    error: status === 403 || status === 429 ? "GitHub rate limit" : `GitHub answered ${status}`,
  });

  let result: UpdateCheckResult;
  try {
    const relRes = await fetchGitHub("releases?per_page=20");
    if (!relRes.ok) {
      result = rateOrStatus(relRes.status);
    } else {
      const releases = (await relRes.json()) as GitHubRelease[];
      const agg = aggregateReleases(Array.isArray(releases) ? releases : [], {
        currentVersion: info.version,
        currentDate: info.date,
      });
      if (!agg || !agg.latest.tag_name) {
        result = { checkedAt, commit, state: "up-to-date" };
      } else {
        const tag = agg.latest.tag_name;
        const releaseUrl = agg.latest.html_url ?? undefined;
        const releaseDate = agg.latest.published_at ?? undefined;
        const res = await fetchGitHub(`compare/${commit}...${encodeURIComponent(tag)}`);
        if (res.status === 404) {
          // GitHub doesn't know this commit: a fork or a local change.
          result = { checkedAt, commit, state: "custom" };
        } else if (!res.ok) {
          result = rateOrStatus(res.status);
        } else {
          result = interpretCompare(commit, (await res.json()) as CompareResponse, checkedAt, {
            treatBehindAsUpToDate: true,
          });
          if (result.state === "up-to-date") {
            result.latestVersion = tag;
            if (releaseUrl) result.releaseUrl = releaseUrl;
            if (releaseDate) result.latestDate = releaseDate;
          } else if (result.state === "available") {
            if (!result.latestCommit) {
              try {
                const headRes = await fetchGitHub(`commits/${encodeURIComponent(tag)}`);
                if (headRes.ok) {
                  const head = (await headRes.json()) as CompareCommit;
                  if (typeof head.sha === "string" && COMMIT_SHA_RE.test(head.sha)) {
                    result.latestCommit = head.sha;
                    const headDate = head.commit?.committer?.date ?? head.commit?.author?.date;
                    if (headDate) result.latestDate = headDate;
                  }
                }
              } catch {
                // Keep the truncated compare result even if fetching the tag commit fails.
              }
            }
            result.latestVersion = tag;
            if (releaseDate) result.latestDate = releaseDate;
            if (releaseUrl) result.releaseUrl = releaseUrl;
            result.releasesAhead = agg.releasesAhead;
            result.hasSecurity = agg.hasSecurity;
            if (agg.highlights.length > 0) result.highlights = agg.highlights;
            if (!result.upgradeNotes && agg.releaseUpgradeNotes) {
              result.upgradeNotes = agg.releaseUpgradeNotes;
            }
          }
        }
      }
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    result = {
      checkedAt,
      commit,
      state: "unreachable",
      error: name === "TimeoutError" ? "GitHub didn't answer in time" : "Couldn't reach GitHub",
    };
  }
  settingsDao.update({ updateCheck: result });
  return result;
}
