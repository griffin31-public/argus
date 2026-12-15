import { getEnv } from "@/config/env";

/** What this install runs, from the build args install.sh passes (container/Dockerfile). */
export interface BuildInfo {
  /** Normalized semver tag (e.g. "v0.7.0"), or null when unknown. */
  version: string | null;
  /** Full commit id, or null when the image was built without install.sh. */
  commit: string | null;
  /** First 7 characters of the commit, for display. */
  shortCommit: string | null;
  /** Commit date (ISO), shown as "Updated 12 Dec 2026". */
  date: string | null;
  /** The branch the checkout follows; "main" for a normal install. Null when unknown. */
  branch: string | null;
}

const VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u;
const COMMIT_RE = /^[0-9a-f]{40}$/u;
const BRANCH_RE = /^[\w./-]{1,100}$/u;

export function buildInfo(): BuildInfo {
  const env = getEnv();
  const rawVersion = env.ARGUS_VERSION?.trim() ?? "";
  const vMatch = VERSION_RE.exec(rawVersion);
  const commit = env.ARGUS_COMMIT?.trim().toLowerCase() ?? "";
  const rawDate = env.ARGUS_COMMIT_DATE?.trim() ?? "";
  const branch = env.ARGUS_BRANCH?.trim() ?? "";
  const ok = COMMIT_RE.test(commit);
  const parsed = rawDate ? new Date(rawDate) : null;
  return {
    version: vMatch ? `v${vMatch[1]}` : null,
    commit: ok ? commit : null,
    shortCommit: ok ? commit.slice(0, 7) : null,
    date: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
    branch: BRANCH_RE.test(branch) ? branch : null,
  };
}
