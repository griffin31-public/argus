import { getEnv } from "@/config/env";
import { settingsDao } from "@/db/dao/settings";
import type { UpdateCheckResult } from "@/db/schema";
import { buildInfo } from "./build-info";
import { fetchLatestUpdate, UPDATE_REPO } from "./release-source";
export { UPDATE_REPO, GITHUB_COMPARE_MAX_COMMITS, GITHUB_COMPARE_MAX_FILES, interpretCompare, upgradeNotesFromPatch, type CompareResponse } from "./release-source";

/**
 * Update check: twice a day the server (never the browser) asks GitHub's public
 * Releases & compare APIs what stable release exists beyond this install's commit.
 * GitHub sees the server's IP and the commit id, nothing else. The answer is kept
 * in the settings row, so pages read the cached result and nothing waits on GitHub.
 */

/** Twice a day, UTC. The odd minute keeps installs from all calling at :00. */
export const UPDATE_CHECK_CRON = "17 3,15 * * *";
/** A result older than this is refreshed shortly after start. */
export const UPDATE_CHECK_MAX_AGE_MS = 12 * 60 * 60_000;
const TIMEOUT_MS = 10_000;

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
        Accept: path.startsWith("contents/") ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "argus-update-check",
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(proxy ? { proxy } : {}),
    });

  let result: UpdateCheckResult;
  try {
    result = await fetchLatestUpdate(fetchGitHub, info, checkedAt);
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