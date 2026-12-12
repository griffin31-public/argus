import { ok, fail } from "@/lib/api";
import { resetUserPassword } from "@/services/auth/users";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/users/:id/password — give the user a new one-time password (returned once,
 * for the admin to pass on) and sign them out everywhere. Admin only.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    return ok(await resetUserPassword(id, actorFrom(req)));
  } catch (err) {
    return fail(err);
  }
}
