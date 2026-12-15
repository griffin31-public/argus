import { ok, fail } from "@/lib/api";
import { USER_HEADER } from "@/lib/auth/access";
import { bootstrapPackBaseline } from "@/services/drift/baseline";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/drift/packs/:id/enable — enable pack and auto-baseline in background if needed. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const actor = req.headers.get(USER_HEADER) ?? "unknown";
    const result = await bootstrapPackBaseline(id, actor);
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
