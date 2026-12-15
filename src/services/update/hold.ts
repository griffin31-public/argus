import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

function marker() {
  return join(dirname(resolve(process.env.ARGUS_DB_PATH || "./data/argus.db")), "update", "maintenance");
}

// Only absence permits traffic. A broken or unreadable hold is a recovery incident.
export function held(): boolean {
  if (process.env.ARGUS_DB_PATH === ":memory:") return false;
  try {
    lstatSync(marker());
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

export function acknowledgeDrain(): void {
  const dir = marker();
  try {
    if (!lstatSync(dir).isDirectory()) return;
    const owner = readFileSync(join(dir, "owner"), "utf8");
    if (/^[0-9a-f]{32}$/u.test(owner)) writeFileSync(join(dir, "drained"), owner, { flag: "wx", mode: 0o600 });
  } catch {
    /* Already acknowledged or unavailable. The host verifies ownership and times out. */
  }
}
