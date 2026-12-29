import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { requestState, type UpdateRequest } from "../../src/services/update/request";
import { validRoutes } from "../../src/services/update/compatibility";
import { compareSemver, STABLE_TAG_RE } from "../../src/services/update/releases";
import { describeUpdate, GitHubError, type ReleaseFile } from "../../src/services/update/release-source";
import { apply, atomic, fetchSource, observe, run, type Pair } from "./apply";
import { because, Refused, requireFact } from "./host";
import { openLog, type Note } from "./log";
import { explain, resolveTarget } from "./resolve";

/** The notes and tested paths come from the target commit in Git; the downloaded file only names it. */
export function fromGit(file: ReleaseFile, show: (path: string) => string): ReleaseFile {
  const paths: unknown = JSON.parse(show("release/upgrade-paths.json"));
  requireFact(validRoutes(paths, file.tag), `The upgrade paths of ${file.tag} can't be read.`);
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

const BAD_REQUEST = "The update request was incomplete or older than ten minutes. Press Update now again.";
const CHANGED = "The release or its notes changed after the update was approved. Review it and press Update now again.";

async function main(dir: string, note: Note, startedAt: string) {
  const [cmd, source, yes, wanted] = process.argv.slice(2);
  const portal = source === "1";
  const root = realpathSync("."),
    state = join(root, ".argus-state");
  requireFact(cmd === "update" || (cmd === "rollback" && !portal));
  note(cmd === "update" ? `Update started from the ${portal ? "portal" : "terminal"}` : "Rollback started");
  const req = portal ? because(BAD_REQUEST, () => takeRequest(dir, state)) : undefined;
  // Only now: a request that isn't claimed would start the updater again and again.
  requireFact(
    !existsSync(join(dir, "maintenance")),
    "An earlier update stopped halfway and Argus needs manual recovery. See Managed updates in INSTALL.md.",
  );
  requireFact(
    !existsSync(join(dir, "update-request.json")),
    "An update request from the portal is still waiting. Try again when it is done.",
  );
  const current = observe(portal);
  note(`Running ${current.version} (${current.runningCommit})`);
  if (cmd === "rollback") {
    const pair = because(
      "No earlier update to go back from is recorded on this server.",
      () => JSON.parse(readFileSync(join(state, "previous.json"), "utf8")) as Pair,
    );
    requireFact(process.stdin.isTTY && yes !== "1", "A rollback must be confirmed in a terminal.");
    because("The backup from before the update is missing or changed.", () =>
      requireFact(
        pair.backup.path.startsWith(join(state, "backups") + "/") && realpathSync(pair.backup.path) === pair.backup.path,
      ),
    );
    const consent = async () => {
      console.log(
        `This restores ${pair.from.tag} and its database. All later writes will be lost. Review your independent backup and compatibility first.`,
      );
      requireFact(prompt(`Type RESTORE ${pair.from.sha} to confirm:`) === `RESTORE ${pair.from.sha}`);
    };
    return apply(current, pair.from, consent, false, note, startedAt, pair);
  }
  requireFact(!wanted || (!portal && STABLE_TAG_RE.test(wanted)));
  note("Reading the release information on GitHub");
  const file = await resolveTarget(wanted || undefined);
  if (compareSemver(file.tag, current.version) <= 0 && !req) {
    console.log("Already current.");
    note(`${current.version} is already the version to run.`);
    return "succeeded";
  }
  note(`Found ${file.tag} (${file.sha}). Reading its source from Git`);
  const from = { tag: current.version, sha: current.runningCommit };
  fetchSource(file, from);
  const info = because(`The changelog of ${file.tag} can't be read.`, () =>
    describeUpdate(
      fromGit(file, (path) => run("git", "show", `${file.sha}:${path}`)),
      { version: from.tag, commit: from.sha },
      new Date().toISOString(),
    ),
  );
  requireFact(info.state !== "custom", `The ${from.tag} on this server isn't the published one.`);
  requireFact(
    info.state === "available" && !info.truncated && info.notesHash,
    `The upgrade notes of ${file.tag} are incomplete. Use the manual bridge in INSTALL.md.`,
  );
  const release = { tag: file.tag, sha: file.sha, notes: info.upgradeNotes ?? "", notesHash: info.notesHash };
  const approved = () => because(CHANGED, () => req && checkApproval(req, current.runningCommit, release));
  approved();
  requireFact(
    info.managedPath === true,
    `There is no tested update from ${from.tag} to ${file.tag}. Use the manual bridge in INSTALL.md.`,
  );
  const consent = async () => {
    if (req) return void approved();
    console.log(`Target: ${release.tag} (${release.sha}). Upgrade notices: ${JSON.stringify(release.notes)}`);
    if (yes !== "1") requireFact(process.stdin.isTTY && prompt("Type the release tag to proceed:") === release.tag);
  };
  return apply(current, release, consent, portal, note, startedAt);
}

if (import.meta.main) {
  const startedAt = new Date().toISOString();
  const dir = join(realpathSync("."), "data/update");
  let note: Note = () => {};
  const portal = process.argv[3] === "1";
  const report = (body: object) =>
    atomic(join(dir, "update-status.json"), { step: 1, steps: 5, source: portal ? "portal" : "terminal", startedAt, ...body });
  // After a recovery that needs help, its status and log stay as they are.
  let ours = false;
  try {
    because("The data/update folder isn't the one install.sh creates.", () => requireFact(realpathSync(dir) === dir));
    ours = !existsSync(join(dir, "maintenance"));
    if (ours) note = openLog(dir);
    // Before the request is claimed, so the portal never shows the last update's result in between.
    if (ours && portal)
      try {
        report({ state: "running", message: "request" });
      } catch {
        // A status that can't be written must not leave the request there to start the updater again.
      }
    const result = await main(dir, note, startedAt);
    console.log(`Update result: ${result}`);
    if (result !== "succeeded") process.exitCode = 2;
  } catch (e) {
    const reason =
      e instanceof GitHubError
        ? `${e.message}.`
        : e instanceof Refused
          ? e.message
          : "The updater couldn't check this installation. Run ./install.sh doctor on the server.";
    const message = `${reason} Nothing was changed.`;
    console.error(e instanceof GitHubError ? explain(e) : message);
    note(e instanceof GitHubError ? explain(e) : message);
    if (ours)
      report({
        state: "failed",
        finishedAt: new Date().toISOString(),
        message,
        retryAt: e instanceof GitHubError ? e.retryAt : undefined,
      });
    process.exitCode = 2;
  }
}
