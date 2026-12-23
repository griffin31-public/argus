import { followsReleases } from "./releases";
import type { UpdateCheckResult } from "@/db/schema";
import { buildInfo, type BuildInfo } from "./build-info";
import { lastUpdateCheck, updateCheckAllowed, updateCheckEnabled } from "./check";
import { hasUpdateLog, readUpdateStatus, readUpdater, pendingState, type UpdateRunStatus } from "./host";

/** Why the panel shows the command instead of Update now. */
export type UpdateBlock =
  | "unknown-version"
  | "check-off"
  | "not-checked"
  | "up-to-date"
  | "custom"
  | "manual-bridge"
  | "request-stale"
  | "incomplete"
  | "unreachable"
  | "truncated"
  | "branch"
  | "no-updater"
  | "running";

export interface UpdateView {
  build: BuildInfo;
  /** Admins only from here on; viewers see what's running and nothing else. */
  admin: boolean;
  check?: {
    /** ARGUS_UPDATE_CHECK isn't off. */
    allowed: boolean;
    /** Allowed and the Settings switch is on. */
    enabled: boolean;
    /** The cached answer, only when it is for the running commit. */
    last: UpdateCheckResult | null;
  };
  updater?: { installed: boolean };
  status?: UpdateRunStatus | null;
  /** The last update left a log to download. */
  hasLog?: boolean;
  /** A request waits for the updater. */
  requested?: boolean;
  canUpdate?: boolean;
  block?: UpdateBlock;
}

export function updateView(isAdmin: boolean): UpdateView {
  const build = buildInfo();
  if (!isAdmin) return { build, admin: false };
  const allowed = updateCheckAllowed();
  const enabled = updateCheckEnabled();
  const cached = lastUpdateCheck();
  const last = cached && cached.commit === build.commit ? cached : null;
  const updater = { installed: readUpdater().installed };
  const status = readUpdateStatus();
  const pending = pendingState();
  const requested = pending === "pending";
  const initial =
    status?.state !== "running" && (pending === "expired" || pending === "invalid")
      ? "request-stale"
      : blockReason({ build, enabled, last, updater, status, requested });
  const block = (!initial || initial === "no-updater") && !last?.managedPath ? "manual-bridge" : initial;
  return {
    build,
    admin: true,
    check: { allowed, enabled, last },
    updater,
    status,
    hasLog: hasUpdateLog(),
    requested,
    canUpdate: block === undefined,
    block,
  };
}

export function blockReason(v: {
  build: BuildInfo;
  enabled: boolean;
  last: UpdateCheckResult | null;
  updater: { installed: boolean };
  status: UpdateRunStatus | null;
  requested: boolean;
}): UpdateBlock | undefined {
  if (v.status?.state === "running" || v.requested) return "running";
  if (!v.build.commit) return "unknown-version";
  if (!v.enabled) return "check-off";
  if (!v.last) return "not-checked";
  // The last good answer stays on screen, but nothing starts on an answer GitHub didn't confirm.
  if (v.last.failed) return v.last.state === "incomplete" ? "incomplete" : "unreachable";
  if (v.last.state === "up-to-date") return "up-to-date";
  if (v.last.state === "custom") return "custom";
  if (v.last.state === "unreachable") return "unreachable";
  if (v.last.state === "incomplete") return "incomplete";
  if (v.last.truncated) return "truncated";
  if (!followsReleases(v.build.branch, v.build.version)) return "branch";
  if (!v.updater.installed) return "no-updater";
  return undefined;
}
