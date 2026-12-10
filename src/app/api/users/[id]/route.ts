import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { parseBody } from "@/lib/validation";
import { deleteUser, updateUser } from "@/services/auth/users";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    role: z.enum(["admin", "viewer"]).optional(),
    disabled: z.boolean().optional(),
    // Empty string clears the value.
    displayName: z.string().max(128).optional(),
    email: z.string().max(254).optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "Nothing to change" });

/** PATCH /api/users/:id — role, disable/enable, name, email. Admin only. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const patch = await parseBody(req, patchSchema);
    return ok(updateUser(id, patch, actorFrom(req)));
  } catch (err) {
    return fail(err);
  }
}

/** DELETE /api/users/:id — remove an account. Admin only; never yourself or the last admin. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    deleteUser(id, actorFrom(req));
    return ok({ deleted: true });
  } catch (err) {
    return fail(err);
  }
}
