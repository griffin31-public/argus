/**
 * data/update/update.log: what the last update did, for the portal's "Download the log".
 * Only times, step names and fixed messages, never command output.
 */
import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Note = (text: string) => void;

/**
 * Start a new log. The container can write to this folder too, so the file is never appended to
 * or read back: a link planted there is replaced, not followed.
 */
export function openLog(dir: string): Note {
  const lines: string[] = [];
  const path = join(dir, "update.log");
  return (text) => {
    lines.push(`${new Date().toISOString()}  ${text}\n`);
    const tmp = `${path}.${randomBytes(12).toString("hex")}`;
    try {
      writeFileSync(tmp, lines.join(""), { flag: "wx", mode: 0o600 });
      renameSync(tmp, path);
    } catch {
      // A log that can't be written must not decide how an update ends.
      rmSync(tmp, { force: true });
    }
  };
}
