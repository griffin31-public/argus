import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { requestState, type UpdateRequest } from "../../src/services/update/request";
import { apply, atomic, observe, run, type Pair } from "./apply";
import { requireFact } from "./host";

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
  const [cmd, source, yes] = process.argv.slice(2);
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
  const release = JSON.parse(
    run(process.execPath, "--no-env-file", "scripts/updater/resolve.ts", current.version, current.runningCommit),
  );
  if (release.current && !req) {
    console.log("Already current.");
    return "succeeded";
  }
  if (req) checkApproval(req, current.runningCommit, release);
  if (release.managedPath !== true) {
    console.error("This source and target need the manual bridge in INSTALL.md.");
    throw Error();
  }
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
  } catch {
    const message = "Update refused. Inspect the installation, approval and recovery journal before retrying.";
    console.error(message);
    const dir = join(realpathSync("."), "data/update");
    if (realpathSync(dir) === dir && !existsSync(join(dir, "maintenance")))
      atomic(join(dir, "update-status.json"), { state: "failed", step: 1, steps: 5, message });
    process.exitCode = 2;
  }
}
