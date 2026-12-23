import { ok, fail } from "@/lib/api";
import { USER_HEADER } from "@/lib/auth/access";
import { requestRole } from "@/services/auth/identity";
import { usersDao } from "@/db/dao/users";

export const dynamic = "force-dynamic";

/** GET /api/auth/me — the signed-in identity and role (set by the proxy), plus display details. */
export async function GET(req: Request) {
  try {
    const role = requestRole(req);
    const username = req.headers.get(USER_HEADER);
    const user = username ? usersDao.findByUsername(username) : undefined;
    return ok({
      id: user?.id ?? null,
      username,
      role,
      displayName: user?.displayName ?? null,
      email: user?.email ?? null,
      mustChangePassword: user?.mustChangePassword ?? false,
    });
  } catch (err) {
    return fail(err);
  }
}
