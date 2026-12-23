import { getEnv } from "@/config/env";
import { settingsDao } from "@/db/dao/settings";
import type { UpdateCheckResult } from "@/db/schema";
import { buildInfo } from "./build-info";
import { describeUpdate, GitHubError, readReleaseFile } from "./release-source";

/**
 * Update check: twice a day the server (never the browser) downloads the newest release's
 * `update.json` from GitHub (release-source.ts) and compares it with this install. GitHub sees
 * the server's address, nothing else. The answer is kept in the settings row, so pages read
 * the cached result and nothing waits on GitHub.
 */

/** Twice a day, UTC. The odd minute keeps installs from all calling at :00. */
export const UPDATE_CHECK_CRON = "17 3,15 * * *";
/** A result older than this is refreshed shortly after start. */
export const UPDATE_CHECK_MAX_AGE_MS = 12 * 60 * 60_000;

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

  let result: UpdateCheckResult;
  try {
    const file = await readReleaseFile((url, init) => doFetch(url, { ...init, ...(proxy ? { proxy } : {}) }));
    result = describeUpdate(file, info, checkedAt);
  } catch (err) {
    if (!(err instanceof GitHubError)) throw err;
    result =
      err.kind === "incomplete"
        ? { checkedAt, commit, state: "incomplete" }
        : {
            checkedAt,
            commit,
            state: "unreachable",
            error: err.message,
            ...(err.retryAt ? { retryAt: err.retryAt } : {}),
          };
  }
  settingsDao.update({ updateCheck: result });
  return result;
}
