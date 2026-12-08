import { ok, fail } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { policyEditorProps } from "@/services/automations/editor-props";

export const dynamic = "force-dynamic";

/** GET /api/automations/:id/editor — what the automation side panel needs to render. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const props = policyEditorProps(id);
    if (!props) throw new NotFoundError(`Automation policy ${id} not found`);
    return ok(props);
  } catch (err) {
    return fail(err);
  }
}
