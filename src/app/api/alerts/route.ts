import { requestRole } from "@/services/auth/identity";
import { alertsDao } from "@/db/dao/alerts";
import { ok, fail } from "@/lib/api";
import { ConflictError } from "@/lib/errors";
import { parseBody, alertInputSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** GET /api/alerts — every alert: what it covers, its people, and when. */
export async function GET(req: Request) {
  try {
    const role = requestRole(req);
    const rows = alertsDao.list();
    if (role !== "admin") for (const row of rows) row.pendingEmails = [];
    return ok(rows, { total: rows.length });
  } catch (err) {
    return fail(err);
  }
}

/** POST /api/alerts — create an alert (names are unique, case-insensitive). */
export async function POST(req: Request) {
  try {
    const input = await parseBody(req, alertInputSchema);
    if (alertsDao.findByName(input.name)) throw new ConflictError(`An alert named "${input.name}" already exists.`);
    return ok(alertsDao.create(input));
  } catch (err) {
    return fail(err);
  }
}
