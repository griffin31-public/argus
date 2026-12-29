import {
  readFileSync,
  chmodSync,
  linkSync,
  unlinkSync,
  lstatSync,
  statSync,
  writeFileSync,
  openSync,
  readSync,
  closeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnv } from "@/config/env";
import { randomUUID } from "node:crypto";
import { requestState } from "./request";

/**
 * The files the portal and the host-side updater share, in `<data>/update/`
 * (`./data/update` on the server). The web container never runs Docker: it can
 * only write a request that says "go" to one commit, and read what the updater
 * reports back. install.sh creates the folder and does the work.
 *
 *   updater.json          written by `./install.sh updater on`: the updater is set up
 *   update-request.json   written here when an admin presses Update now
 *   update-status.json    written by `./install.sh update` at every step
 *   update.log            what the last update did, step by step (scripts/updater/log.ts)
 */

export const UPDATE_STEPS = 5;
/** A running status this old is from an updater that died; the portal stops waiting. */
const STALE_RUNNING_MS = 2 * 60 * 60_000;
const MAX_LOG_BYTES = 256 * 1024;

export type UpdateRunState = "running" | "succeeded" | "failed" | "rolled-back" | "rollback-failed";

export interface UpdateRunStatus {
  state: UpdateRunState;
  /** 1-5 while running: check, download, stop and back up, start, health. */
  step: number;
  steps: number;
  /** From the terminal or the portal. */
  source: "terminal" | "portal";
  by?: string;
  from?: string;
  to?: string;
  /** The same in every status of one update. */
  startedAt?: string;
  finishedAt?: string;
  /** Plain sentence for the panel: what failed, or what went back. */
  message?: string;
  /** When GitHub said to try again (ISO). */
  retryAt?: string;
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
  const raw = readJson(join(dir, "updater.json")) as Record<string, unknown> | null;
  if (
    !raw ||
    raw.protocol !== 2 ||
    typeof raw.unit !== "string" ||
    !/^argus-updater-[0-9a-f]{8}$/u.test(raw.unit) ||
    typeof raw.installedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T/u.test(raw.installedAt) ||
    !Number.isFinite(Date.parse(raw.installedAt))
  )
    return { installed: false };
  return { installed: true, unit: raw.unit, installedAt: raw.installedAt };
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
    retryAt: Number.isFinite(Date.parse(str("retryAt") ?? "")) ? str("retryAt") : undefined,
    backup: str("backup"),
  };
  const started = Date.parse(status.startedAt ?? "");
  if (status.state === "running" && (!Number.isFinite(started) || started > now || now - started > STALE_RUNNING_MS)) {
    return {
      ...status,
      state: "failed",
      message: "The updater stopped answering. Check the server with ./install.sh update.",
    };
  }
  return status;
}

export function pendingState(dir = updateDir(), now = Date.now()) {
  const path = join(dir, "update-request.json");
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 4096) return "invalid";
    return requestState(readJson(path), now);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "invalid";
  }
}

/** Link, never rename over a second administrator's approved request. */
export function writeUpdateRequest(
  target: string,
  by: string,
  dir = updateDir(),
  version?: string,
  notesHash?: string,
  from?: string,
) {
  const id = randomUUID();
  const body = {
    id,
    protocol: 2,
    from,
    target,
    version,
    notesHash,
    by: by.slice(0, 100),
    requestedAt: new Date().toISOString(),
  };
  if (requestState(body) !== "pending") throw Error("Invalid update approval");
  const tmp = join(dir, `.update-request.${id}.tmp`);
  writeFileSync(tmp, JSON.stringify(body), { mode: 0o640, flag: "wx", flush: true });
  try {
    chmodSync(tmp, 0o640);
    linkSync(tmp, join(dir, "update-request.json"));
  } finally {
    unlinkSync(tmp);
  }
  return id;
}

export function hasUpdateLog(dir = updateDir()): boolean {
  try {
    const stat = lstatSync(join(dir, "update.log"));
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** The last update's log (its end when long), or null. */
export function readUpdateLog(dir = updateDir()): string | null {
  if (!hasUpdateLog(dir)) return null;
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
