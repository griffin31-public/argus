import { moveDraftToCatalog } from "@/services/community/draft-move";
import { USER_HEADER } from "@/lib/auth/access";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * POST /api/catalog/drafts/:id/move — the draft's report is in the catalog now:
 * move its jobs to the catalog report (history kept) and delete the draft (admin).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return ok(moveDraftToCatalog(id, req.headers.get(USER_HEADER) ?? "unknown"));
  } catch (err) {
    return fail(err);
  }
}
