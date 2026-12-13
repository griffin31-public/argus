import { alertsDao } from "@/db/dao/alerts";
import { ok, fail } from "@/lib/api";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { parseBody, alertUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/alerts/:id — one alert. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const alert = alertsDao.findById(id);
    if (!alert) throw new NotFoundError(`Alert ${id} not found`);
    return ok(alert);
  } catch (err) {
    return fail(err);
  }
}

/** PUT /api/alerts/:id — change an alert; omitted fields are kept. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const patch = await parseBody(req, alertUpdateSchema);
    if (!alertsDao.findById(id)) throw new NotFoundError(`Alert ${id} not found`);
    const clash = patch.name === undefined ? undefined : alertsDao.findByName(patch.name);
    if (clash && clash.id !== id) throw new ConflictError(`An alert named "${patch.name}" already exists.`);
    return ok(alertsDao.update(id, patch));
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
