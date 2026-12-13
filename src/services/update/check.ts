import { getEnv } from "@/config/env";
import { settingsDao } from "@/db/dao/settings";
import type { UpdateCheckResult } from "@/db/schema";
import { buildInfo } from "./build-info";

/**
 * Update check: twice a day the server (never the browser) asks GitHub's public
 * compare API what main has that this install's commit doesn't. GitHub sees the
 * server's IP and the commit id, nothing else. The answer is kept in the settings
 * row, so pages read the cached result and nothing waits on GitHub.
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

/** Turn GitHub's compare answer for `<commit>...main` into what the portal shows. */
export function interpretCompare(commit: string, body: CompareResponse, checkedAt: string): UpdateCheckResult {
  // base = this install, head = main. "ahead": main has changes this install doesn't.
  if (body.status === "identical") return { checkedAt, commit, state: "up-to-date" };
  if (body.status !== "ahead") return { checkedAt, commit, state: "custom" };
  const commits = (body.commits ?? []).filter((c) => typeof c.sha === "string");
  const changes = commits
    .map((c) => ({
      sha: c.sha as string,
      title: firstLine(c.commit?.message),
      date: c.commit?.committer?.date ?? c.commit?.author?.date ?? "",
    }))
    .reverse();
  const latest = changes[0];
  const files = body.files ?? [];
  const migrations = files.filter((f) => f.status === "added" && MIGRATION_RE.test(f.filename ?? "")).length;
  const changelog = files.find((f) => f.filename === "CHANGELOG.md");
  return {
    checkedAt,
    commit,
    state: "available",
    behindBy: body.ahead_by ?? body.total_commits ?? changes.length,
    latestCommit: latest?.sha,
    latestDate: latest?.date || undefined,
    changes: changes.slice(0, MAX_CHANGES),
    migrations,
    upgradeNotes: upgradeNotesFromPatch(changelog?.patch),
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
  const commit = buildInfo().commit;
  if (!commit || !updateCheckAllowed()) return null;
  if (!force && !settingsDao.get().updateCheckEnabled) return null;
  const checkedAt = new Date().toISOString();
  const url = `https://api.github.com/repos/${UPDATE_REPO}/compare/${commit}...${UPDATE_BRANCH}`;
  const proxy = getEnv().ARGUS_HTTPS_PROXY?.trim();
  const doFetch: FetchLike = fetchImpl ?? ((u, init) => fetch(u, init));
  let result: UpdateCheckResult;
  try {
    const res = await doFetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "argus-update-check",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(proxy ? { proxy } : {}),
    });
    if (res.status === 404) {
      // GitHub doesn't know this commit: a fork or a local change.
      result = { checkedAt, commit, state: "custom" };
    } else if (!res.ok) {
      result = {
        checkedAt,
        commit,
        state: "unreachable",
        error: res.status === 403 || res.status === 429 ? "GitHub rate limit" : `GitHub answered ${res.status}`,
      };
    } else {
      result = interpretCompare(commit, (await res.json()) as CompareResponse, checkedAt);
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
