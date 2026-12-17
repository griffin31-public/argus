import { deleteCommunityDraft } from "@/plugins/community";
import { ok, fail } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** DELETE /api/catalog/drafts/:id — remove a draft's files from the drafts folder (admin). */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const removed = deleteCommunityDraft(id);
    if (removed.length === 0) throw new NotFoundError(`No draft "${id}" in the drafts folder`);
    return ok({ deleted: id, files: removed });
  } catch (err) {
    return fail(err);
  }
}
