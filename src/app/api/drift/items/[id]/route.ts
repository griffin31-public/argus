import { z } from "zod";
import { auditDao } from "@/db/dao/audit";
import { driftItemsDao } from "@/db/dao/drift";
import { ok, fail } from "@/lib/api";
import { USER_HEADER } from "@/lib/auth/access";
import { NotFoundError } from "@/lib/errors";
import { humanizeDriftItem } from "@/lib/drift-human";
import { parseBody } from "@/lib/validation";
import { acceptDriftIntoBaseline } from "@/services/drift/baseline";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ status: z.enum(["accepted", "ignored", "reverted"]) });

/** PATCH /api/drift/items/:id — triage a drift item (accept into baseline, ignore, or mark fixed). Admin only (proxy). */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { status } = await parseBody(req, schema);
    const actor = req.headers.get(USER_HEADER) ?? "unknown";

    if (status === "accepted") {
      const { item, baselineVersion } = await acceptDriftIntoBaseline(id, actor);
      return ok({ item: humanizeDriftItem(item), baselineVersion });
    }

    const updated = driftItemsDao.triage(id, status, actor);
    if (!updated) throw new NotFoundError(`Drift item "${id}" not found`);
    auditDao.record({
      action: "drift.item_triaged",
      provider: "microsoft365-drift",
      outcome: "success",
      detail: { itemId: id, packId: updated.packId, status, actor },
    });
    return ok({ item: humanizeDriftItem(updated), baselineVersion: null });
  } catch (err) {
    return fail(err);
  }
}
