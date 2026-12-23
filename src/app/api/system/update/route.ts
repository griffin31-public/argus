import { NextResponse } from "next/server";
import { ok, fail } from "@/lib/api";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { ROLE_HEADER, USER_HEADER } from "@/lib/auth/access";
import { requireRole } from "@/services/auth/identity";
import { auditDao } from "@/db/dao/audit";
import { settingsDao } from "@/db/dao/settings";
import { runUpdateCheck, updateCheckAllowed, updateCheckEnabled } from "@/services/update/check";
import { readUpdateLog, writeUpdateRequest } from "@/services/update/host";
import { updateView } from "@/services/update/view";

export const dynamic = "force-dynamic";

function isAdmin(req: Request): boolean {
  // The proxy sets the role; no header means sign-in is off, which acts as admin.
  return (req.headers.get(ROLE_HEADER) ?? "admin") === "admin";
}

/**
 * GET /api/system/update — what this install runs (everyone signed in). Admins also get
 * the last update check, whether the server's updater is set up, and the last update's
 * progress. `?log=1` (admin) downloads the last update's log.
 */
export async function GET(req: Request) {
  try {
    if (new URL(req.url).searchParams.get("log") === "1") {
      requireRole(req, "admin", "download the update log");
      const log = readUpdateLog();
      if (log === null) return fail(new NotFoundError("There is no update log yet."));
      return new NextResponse(log, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": 'attachment; filename="argus-update.log"',
          "Cache-Control": "no-store",
        },
      });
    }
    return ok(updateView(isAdmin(req)));
  } catch (err) {
    return fail(err);
  }
}

type Body =
  | { action: "check" }
  | { action: "setCheck"; enabled: boolean }
  | { action: "update"; notesRead?: boolean; expectedCommit?: string; expectedVersion?: string; expectedNotesHash?: string };

/**
 * POST /api/system/update — admin only.
 *   { action: "check" }                  ask GitHub now ("Check now")
 *   { action: "setCheck", enabled }      the "Check GitHub for updates" switch
 *   { action: "update", notesRead }      Update now: checks again, then asks the server's
 *                                        updater to update to the latest release commit
 */
export async function POST(req: Request) {
  try {
    requireRole(req, "admin", "update Argus");
    let body: Body;
    try {
      body = (await req.json()) as Body;
    } catch {
      throw new ValidationError("Body must be valid JSON");
    }
    const actor = req.headers.get(USER_HEADER) ?? "unknown";

    if (body?.action === "setCheck") {
      if (typeof body.enabled !== "boolean") throw new ValidationError("enabled must be true or false");
      if (body.enabled && !updateCheckAllowed()) {
        throw new ConflictError("ARGUS_UPDATE_CHECK=off in .env turns the update check off on this server.");
      }
      settingsDao.update({ updateCheckEnabled: body.enabled });
      if (body.enabled) await runUpdateCheck();
      return ok(updateView(true));
    }

    if (body?.action === "check") {
      if (!updateCheckEnabled()) throw new ConflictError("The update check is off.");
      await runUpdateCheck();
      return ok(updateView(true));
    }

    if (body?.action === "update") {
      // Re-resolve; an approval cannot follow a moving release or edited notes.
      if (updateCheckEnabled()) await runUpdateCheck();
      const view = updateView(true);
      if (!view.canUpdate) {
        const failed = view.block === "unreachable" ? view.check?.last?.failed?.error : undefined;
        throw new ConflictError(failed ? `${failed}. Try again later.` : blockMessage(view.block));
      }
      const last = view.check?.last;
      if (!last?.latestCommit) throw new ConflictError("Check for updates again, then try once more.");
      if (typeof body.expectedCommit !== "string" || !/^[0-9a-f]{40}$/u.test(body.expectedCommit) ||
        typeof body.expectedVersion !== "string" || !/^v\d+\.\d+\.\d+$/u.test(body.expectedVersion) ||
        typeof body.expectedNotesHash !== "string" || !/^[0-9a-f]{64}$/u.test(body.expectedNotesHash)) {
        throw new ValidationError("Review the exact release, commit and notes first.");
      }
      if (body.expectedCommit !== last.latestCommit || body.expectedVersion !== last.latestVersion || body.expectedNotesHash !== last.notesHash) {
        throw new ConflictError("A newer release landed on GitHub since you opened this panel. Review the updated list and try again.");
      }
      if (last.upgradeNotes && body.notesRead !== true) {
        throw new ValidationError("Read the upgrade notes first, then tick that you read them.", {
          notesRead: "required",
        });
      }
      let requestId: string;
      try {
        requestId = writeUpdateRequest(last.latestCommit, actor, undefined, last.latestVersion, last.notesHash, last.commit);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") throw new ConflictError("Another request is pending.");
        throw err;
      }
      auditDao.record({
        action: "system.update_requested",
        outcome: "success",
        detail: {
          actor,
          requestId,
          from: view.build.commit,
          to: last.latestCommit,
          version: last.latestVersion ?? null,
          releases: last.releasesAhead ?? null,
        },
      });
      return ok(updateView(true));
    }

    throw new ValidationError("action must be check, setCheck or update");
  } catch (err) {
    return fail(err);
  }
}

function blockMessage(block: string | undefined): string {
  switch (block) {
    case "manual-bridge":
      return "Use the manual bridge in INSTALL.md for this release pair.";
    case "request-stale":
      return "Invalid or expired request. Inspect the host updater.";
    case "running":
      return "An update is already running.";
    case "no-updater":
      return "The updater isn't set up on this server. Run ./install.sh update in the Argus folder.";
    case "up-to-date":
      return "Argus is up to date.";
    case "custom":
      return "Built from a custom or unreleased commit, not a published GitHub Release. Update it manually on the server.";
    case "branch":
      return "This install follows a custom branch instead of releases. Update it on the server.";
    case "incomplete":
      return "The release information on GitHub is incomplete. Try again later.";
    case "unreachable":
      return "Couldn't reach GitHub to check for updates. Try again later.";
    case "truncated":
      return "Incomplete upgrade notes. Review all release notes and the manual bridge in INSTALL.md.";
    case "check-off":
      return "The update check is off.";
    case "unknown-version":
      return "This build has no version info. Run ./install.sh update on the server.";
    default:
      return "Check for updates first.";
  }
}