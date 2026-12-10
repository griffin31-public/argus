import { ok, fail } from "@/lib/api";
import { usersDao } from "@/db/dao/users";
import { getEnv } from "@/config/env";
import { ensureFirstAdmin } from "@/services/auth/first-admin";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/setup — first-run hint for the sign-in page (public). Creates the first
 * admin from the host's settings if there is no account yet (see first-admin.ts), then
 * says whether anyone has signed in, so the page can tell a new install where the
 * admin password is.
 */
export async function GET() {
  try {
    await ensureFirstAdmin().catch((err) =>
      console.error(`[argus] Could not create the admin account: ${err instanceof Error ? err.message : err}`),
    );
    const env = getEnv();
    return ok({
      firstRun: !usersDao.anyoneSignedIn(),
      // For the host commands the page shows (docker logs / docker exec).
      containerName: env.ARGUS_CONTAINER_NAME,
    });
  } catch (err) {
    return fail(err);
  }
}
