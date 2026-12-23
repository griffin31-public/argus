/**
 * Print a published release's tag and commit, for install.sh and INSTALL.md.
 *   bun --no-env-file scripts/updater/resolve.ts [vX.Y.Z]
 * Trusted checkout only. Never load the target's code to decide whether it is eligible.
 */
import { GitHubError, readReleaseFile, type FetchLike } from "../../src/services/update/release-source";

const hostFetch: FetchLike = (url, init) => fetch(url, init);

export async function resolveTarget(version?: string, doFetch: FetchLike = hostFetch) {
  return readReleaseFile(doFetch, version);
}

/** The server's own time, for the terminal. The portal shows the reader's. */
export function explain(e: GitHubError) {
  const at = e.retryAt ? new Date(e.retryAt).toTimeString().slice(0, 5) : undefined;
  return `${e.message}. Nothing was changed. Try again ${at ? `after ${at}` : "later"}.`;
}

if (import.meta.main) {
  try {
    const { tag, sha } = await resolveTarget(process.argv[2] || undefined);
    console.log(JSON.stringify({ tag, sha }));
  } catch (e) {
    console.error(e instanceof GitHubError ? explain(e) : "Unable to verify the published stable release.");
    process.exitCode = 1;
  }
}
