import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { requestState, type UpdateRequest } from "../../src/services/update/request";
import { validRoutes } from "../../src/services/update/compatibility";
import { compareSemver, STABLE_TAG_RE } from "../../src/services/update/releases";
import { describeUpdate, GitHubError, type ReleaseFile } from "../../src/services/update/release-source";
import { apply, atomic, fetchSource, observe, run, type Pair } from "./apply";
import { requireFact } from "./host";
import { explain, resolveTarget } from "./resolve";

/** A refusal whose reason is safe to show in the portal. */
class Refused extends Error {}

/** The notes and tested paths come from the target commit in Git; the downloaded file only names it. */
export function fromGit(file: ReleaseFile, show: (path: string) => string): ReleaseFile {
  const paths: unknown = JSON.parse(show("release/upgrade-paths.json"));
  requireFact(validRoutes(paths, file.tag));
  return { ...file, changelog: show("CHANGELOG.md"), paths };
}

export function takeRequest(dir: string, state: string): UpdateRequest {
  // Rename within the same mount before parsing, even on rejection (PathExists).
  const claimed = join(dir, `.claimed-${randomUUID()}`);
  renameSync(join(dir, "update-request.json"), claimed);
  const st = lstatSync(claimed);
  requireFact(st.isFile() && st.size <= 4096 && st.uid === process.getuid?.() && (st.mode & 0o777) === 0o640);
  const req = JSON.parse(readFileSync(claimed, "utf8"));
  requireFact(requestState(req) === "pending");
  writeFileSync(join(state, `used-${req.id}`), "accepted", { mode: 0o600, flag: "wx", flush: true });
  return req;
}
export function checkApproval(
  req: UpdateRequest,
  from: string,
  target: { tag: string; sha: string; notesHash: string },
) {
  requireFact(
    requestState(req) === "pending" &&
      req.from === from &&
      req.target === target.sha &&
      req.version === target.tag &&
      req.notesHash === target.notesHash,
  );
}

async function main() {
  const [cmd, source, yes, wanted] = process.argv.slice(2);
  const portal = source === "1";
  const root = realpathSync("."),
    dir = join(root, "data/update"),
    state = join(root, ".argus-state");
  requireFact(realpathSync(dir) === dir && (cmd === "update" || (cmd === "rollback" && !portal)));
  const req = portal ? takeRequest(dir, state) : undefined;
  requireFact(!existsSync(join(dir, "update-request.json")) && !existsSync(join(dir, "maintenance")));
  const current = observe(portal);
  if (cmd === "rollback") {
    const pair = JSON.parse(readFileSync(join(state, "previous.json"), "utf8")) as Pair;
    requireFact(
      process.stdin.isTTY &&
        yes !== "1" &&
        pair.backup.path.startsWith(join(state, "backups") + "/") &&
        realpathSync(pair.backup.path) === pair.backup.path,
    );
    const consent = async () => {
      console.log(
        `This restores ${pair.from.tag} and its database. All later writes will be lost. Review your independent backup and compatibility first.`,
      );
      requireFact(prompt(`Type RESTORE ${pair.from.sha} to confirm:`) === `RESTORE ${pair.from.sha}`);
    };
    return apply(current, pair.from, consent, false, pair);
  }
  requireFact(!wanted || (!portal && STABLE_TAG_RE.test(wanted)));
  const file = await resolveTarget(wanted || undefined);
  if (compareSemver(file.tag, current.version) <= 0 && !req) {
    console.log("Already current.");
    return "succeeded";
  }
  const from = { tag: current.version, sha: current.runningCommit };
  fetchSource(file, from);
  const info = describeUpdate(
    fromGit(file, (path) => run("git", "show", `${file.sha}:${path}`)),
    { version: from.tag, commit: from.sha },
    new Date().toISOString(),
  );
  requireFact(info.state === "available" && !info.truncated && info.notesHash);
  const release = { tag: file.tag, sha: file.sha, notes: info.upgradeNotes ?? "", notesHash: info.notesHash };
  if (req) checkApproval(req, current.runningCommit, release);
  if (info.managedPath !== true)
    throw new Refused(
      `There is no tested update from ${from.tag} to ${file.tag}. Nothing was changed. Use the manual bridge in INSTALL.md.`,
    );
  const consent = async () => {
    if (req) {
      checkApproval(req, current.runningCommit, release);
      return;
    }
    console.log(`Target: ${release.tag} (${release.sha}). Upgrade notices: ${JSON.stringify(release.notes)}`);
    if (yes !== "1") requireFact(process.stdin.isTTY && prompt("Type the release tag to proceed:") === release.tag);
  };
  return apply(current, release, consent, portal);
}

if (import.meta.main) {
  try {
    const result = await main();
    console.log(`Update result: ${result}`);
    if (result !== "succeeded") process.exitCode = 2;
  } catch (e) {
    let message = "Update refused. Inspect the installation, approval and recovery journal before retrying.";
    if (e instanceof Refused) message = e.message;
    if (e instanceof GitHubError) message = `${e.message}. Nothing was changed.`;
    console.error(e instanceof GitHubError ? explain(e) : message);
    const retryAt = e instanceof GitHubError ? e.retryAt : undefined;
    const dir = join(realpathSync("."), "data/update");
    if (realpathSync(dir) === dir && !existsSync(join(dir, "maintenance")))
      atomic(join(dir, "update-status.json"), { state: "failed", step: 1, steps: 5, message, retryAt });
    process.exitCode = 2;
  }
}
