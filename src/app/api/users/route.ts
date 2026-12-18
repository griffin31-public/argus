import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { parseBody, roleSchema } from "@/lib/validation";
import { createUser, listUsers } from "@/services/auth/users";
import { actorFrom } from "@/services/automations/safety";
import { usersDao } from "@/db/dao/users";
import { decodeKeyCursor, pageOf, readListPage } from "@/lib/list-page";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  username: z.string().min(1).max(64),
  role: roleSchema,
  displayName: z.string().max(128).optional(),
  // Optional: where this person gets reports. Never used to sign in.
  email: z.string().max(254).optional(),
});

/**
 * GET /api/users — every account by username (no password hashes). Admin only (proxy).
 * `?limit=&cursor=` returns one page and `meta.nextCursor`.
 */
export async function GET(req: Request) {
  try {
    const paging = readListPage(req);
    if (!paging) return ok(listUsers());
    const after = paging.cursor ? decodeKeyCursor(paging.cursor, 1)[0] : null;
    const page = pageOf(usersDao.page(paging.limit + 1, after), paging.limit, (u) => [u.username]);
    return ok(page.items, { total: usersDao.count(), ...page.meta });
  } catch (err) {
    return fail(err);
  }
}

/**
 * POST /api/users — add a password account. The response carries its one-time password,
 * shown to the admin once. Admin only.
 */
export async function POST(req: Request) {
  try {
    const input = await parseBody(req, createSchema);
    return ok(await createUser(input, actorFrom(req)));
  } catch (err) {
    return fail(err);
  }
}
