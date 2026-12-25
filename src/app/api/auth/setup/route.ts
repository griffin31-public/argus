import { ok, fail } from "@/lib/api";
import { usersDao, normalizeUsername } from "@/db/dao/users";
import { getEnv } from "@/config/env";
import { ensureFirstAdminLogged } from "@/services/auth/first-admin";
import { adminPasswordLogCommand } from "@/services/auth/host-commands";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/setup — first-run hint for the sign-in page (public). Creates the first
 * admin from the host's settings if there is no account yet (see first-admin.ts), then
 * says whether anyone has signed in, so the page can tell a new install where the
 * admin password is.
 */
export async function GET() {
  try {
    await ensureFirstAdminLogged();
    const env = getEnv();
    const firstRun = !usersDao.anyoneSignedIn();
    return ok({
      firstRun,
      // Only until someone signs in: the page fills in the username and says where the
      // password is (a command that reads the container log, or none outside Docker).
      ...(firstRun
        ? { adminUsername: normalizeUsername(env.ARGUS_ADMIN_USERNAME), logCommand: adminPasswordLogCommand() }
        : {}),
    });
  } catch (err) {
    return fail(err);
  }
}
