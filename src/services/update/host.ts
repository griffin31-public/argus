import { existsSync, readFileSync, chmodSync, renameSync, statSync, writeFileSync, openSync, readSync, closeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnv } from "@/config/env";
import { STABLE_TAG_RE } from "./releases";

/**
 * The files the portal and the host-side updater share, in `<data>/update/`
 * (`./data/update` on the server). The web container never runs Docker: it can
 * only write a request that says "go" to one commit, and read what the updater
 * reports back. install.sh creates the folder and does the work.
 *
 *   updater.json          written by `./install.sh updater on`: the updater is set up
 *   update-request.json   written here when an admin presses Update now
 *   update-status.json    written by `./install.sh update` at every step
 *   update.log            the last update's output
 */

export const UPDATE_STEPS = 5;
/** A running status this old is from an updater that died; the portal stops waiting. */
const STALE_RUNNING_MS = 2 * 60 * 60_000;
const MAX_LOG_BYTES = 256 * 1024;

export type UpdateRunState = "running" | "succeeded" | "failed" | "rolled-back" | "rollback-failed";

export interface UpdateRunStatus {
  state: UpdateRunState;
  /** 1-5 while running: download, build, stop and back up, start, health. */
  step: number;
  steps: number;
  /** From the terminal or the portal. */
  source: "terminal" | "portal";
  by?: string;
  from?: string;
  to?: string;
  startedAt?: string;
  finishedAt?: string;
  /** Plain sentence for the panel: what failed, or what went back. */
  message?: string;
  /** The database copy taken before the update (file name in ./backups). */
  backup?: string;
}

export interface UpdaterInfo {
  installed: boolean;
  unit?: string;
  installedAt?: string;
}

export function updateDir(): string {
  return join(dirname(resolve(getEnv().ARGUS_DB_PATH)), "update");
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function readUpdater(dir = updateDir()): UpdaterInfo {
  const raw = readJson(join(dir, "updater.json")) as { unit?: unknown; installedAt?: unknown } | null;
  if (!raw) return { installed: false };
  return {
    installed: true,
    unit: typeof raw.unit === "string" ? raw.unit : undefined,
    installedAt: typeof raw.installedAt === "string" ? raw.installedAt : undefined,
  };
}

const STATES: UpdateRunState[] = ["running", "succeeded", "failed", "rolled-back", "rollback-failed"];

export function readUpdateStatus(dir = updateDir(), now = Date.now()): UpdateRunStatus | null {
  const raw = readJson(join(dir, "update-status.json")) as Record<string, unknown> | null;
  if (!raw || !STATES.includes(raw.state as UpdateRunState)) return null;
  const str = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : undefined);
  const status: UpdateRunStatus = {
    state: raw.state as UpdateRunState,
    step: typeof raw.step === "number" ? raw.step : 0,
    steps: typeof raw.steps === "number" ? raw.steps : UPDATE_STEPS,
    source: raw.source === "portal" ? "portal" : "terminal",
    by: str("by"),
    from: str("from"),
    to: str("to"),
    startedAt: str("startedAt"),
    finishedAt: str("finishedAt"),
    message: str("message"),
    backup: str("backup"),
  };
  if (status.state === "running" && status.startedAt && now - Date.parse(status.startedAt) > STALE_RUNNING_MS) {
    return { ...status, state: "failed", message: "The updater stopped answering. Check the server with ./install.sh update." };
  }
  return status;
}

/** True while a request waits for the updater to pick it up. */
export function updateRequested(dir = updateDir()): boolean {
  return existsSync(join(dir, "update-request.json"));
}

/**
 * Ask the updater to update to `target` (the release's commit; the updater checks
 * again). Written to a temp file and renamed, so the updater never reads half a file.
 */
export function writeUpdateRequest(target: string, by: string, dir = updateDir(), version?: string): void {
  if (!/^[0-9a-f]{40}$/u.test(target)) throw new Error("target must be a full commit id");
  if (version !== undefined && !STABLE_TAG_RE.test(version)) throw new Error("version must be a stable vX.Y.Z tag");
  const body = JSON.stringify({
    target,
    ...(version ? { version } : {}),
    by: by.slice(0, 100),
    requestedAt: new Date().toISOString(),
  });
  const tmp = join(dir, `.update-request.${process.pid}.tmp`);
  writeFileSync(tmp, `${body}\n`, { mode: 0o640 });
  // Readable by the folder's group (the updater), whatever the umask.
  chmodSync(tmp, 0o640);
  renameSync(tmp, join(dir, "update-request.json"));
}

/** The last update's log (its end when long), or null. */
export function readUpdateLog(dir = updateDir()): string | null {
  const path = join(dir, "update.log");
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - MAX_LOG_BYTES);
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      return (start > 0 ? "…\n" : "") + buf.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}
