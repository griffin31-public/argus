/** Trusted checkout only. Never load the target's code to decide whether it is eligible. */
import { fetchLatestUpdate, selectRelease, UPDATE_REPO } from "../../src/services/update/release-source";

export async function resolveTarget(read: (path: string) => Promise<Response>, version?: string, commit?: string) {
  if (version === undefined && commit === undefined) {
    const { tag, sha } = await selectRelease(read);
    return { tag, sha };
  }
  if (!version || !commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Invalid installation");
  const last = await fetchLatestUpdate(read, { version, commit }, new Date().toISOString());
  if (last.state === "up-to-date") return { current: true };
  if (last.state !== "available" || last.truncated || !last.latestCommit || !last.latestVersion || !last.notesHash) {
    throw new Error("No complete release comparison");
  }
  return {
    managedPath: last.managedPath,
    tag: last.latestVersion,
    sha: last.latestCommit,
    notes: last.upgradeNotes ?? "",
    notesHash: last.notesHash,
  };
}

if (import.meta.main) {
  const read = (path: string) =>
    fetch(`https://api.github.com/repos/${UPDATE_REPO}/${path}`, {
      headers: {
        Accept: path.startsWith("contents/") ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "User-Agent": "argus-update-check",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  try {
    console.log(JSON.stringify(await resolveTarget(read, process.argv[2], process.argv[3])));
  } catch {
    console.error("Unable to verify the published stable release. No fallback to main or local tags.");
    process.exitCode = 1;
  }
}
