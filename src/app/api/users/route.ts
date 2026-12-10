import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { parseBody } from "@/lib/validation";
import { createUser, listUsers } from "@/services/auth/users";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  username: z.string().min(1).max(64),
  role: z.enum(["admin", "viewer"]),
  displayName: z.string().max(128).optional(),
  // Optional: where this person gets reports. Never used to sign in.
  email: z.string().max(254).optional(),
});

/** GET /api/users — every account (no password hashes). Admin only (proxy). */
export async function GET() {
  try {
    return ok(listUsers());
  } catch (err) {
    return fail(err);
  }
}

/**
 * POST /api/users — add a password account. The response carries its one-time password,
 * shown to the admin once. Admin only.
 */
export async function POST(req: Request) {
  try {
    const input = await parseBody(req, createSchema);
    return ok(await createUser(input, actorFrom(req)));
  } catch (err) {
    return fail(err);
  }
}
