import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { USER_HEADER } from "@/lib/auth/access";
import { parseBody } from "@/lib/validation";
import { toggleDriftPack } from "@/services/drift/baseline";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ enabled: z.boolean() });

/** POST /api/drift/packs/:id/toggle — enable or disable a drift pack. Admin only (proxy). */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { enabled } = await parseBody(req, schema);
    const actor = req.headers.get(USER_HEADER) ?? "unknown";
    return ok(await toggleDriftPack(id, enabled, actor));
  } catch (err) {
    return fail(err);
  }
}
