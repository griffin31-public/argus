import { requestRole } from "@/services/auth/identity";
import { alertsDao } from "@/db/dao/alerts";
import { ok, fail } from "@/lib/api";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { parseBody, alertUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/alerts/:id — one alert. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const role = requestRole(req);
    const { id } = await params;
    const alert = alertsDao.findById(id);
    if (!alert) throw new NotFoundError(`Alert ${id} not found`);
    if (role !== "admin") alert.pendingEmails = [];
    return ok(alert);
  } catch (err) {
    return fail(err);
  }
}

/** PUT /api/alerts/:id — change an alert; omitted fields are kept. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { reviewedEmails, ...patch } = await parseBody(req, alertUpdateSchema);
    const current = alertsDao.findById(id);
    if (!current) throw new NotFoundError(`Alert ${id} not found`);
    const clash = patch.name === undefined ? undefined : alertsDao.findByName(patch.name);
    if (clash && clash.id !== id) throw new ConflictError(`An alert named "${patch.name}" already exists.`);
    const reviewed = new Set(reviewedEmails);
    const pendingEmails = current.pendingEmails.filter((address) => !reviewed.has(address));
    if (patch.emails?.some((address) => pendingEmails.includes(address))) {
      throw new ConflictError("Review the held address before adding it to this alert.");
    }
    return ok(alertsDao.update(id, reviewed.size ? { ...patch, pendingEmails } : patch));
  } catch (err) {
    return fail(err);
  }
}

/** DELETE /api/alerts/:id — delete an alert. The jobs it covered keep running. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    if (!alertsDao.delete(id)) throw new NotFoundError(`Alert ${id} not found`);
    return ok({ deleted: id });
  } catch (err) {
    return fail(err);
  }
}
