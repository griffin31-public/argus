import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { parseBody, protectedPrincipalsSchema } from "@/lib/validation";
import { checkProtectedAccounts } from "@/services/automations/protected-accounts";
import { liveAutomationGraphTransport } from "@/services/graph/automation-client";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ entries: protectedPrincipalsSchema });

/** POST /api/settings/protected-accounts/check: resolve the list against the tenant (reads only). */
export async function POST(req: Request) {
  try {
    const { entries } = await parseBody(req, bodySchema);
    const t = liveAutomationGraphTransport;
    // Reads only: the check never gets a write method.
    const results = await checkProtectedAccounts(
      {
        get: (p) => t.get(p),
        getOne: (p) => t.getOne(p),
        post: () => Promise.reject(new Error("read only")),
        patch: () => Promise.reject(new Error("read only")),
        delete: () => Promise.reject(new Error("read only")),
      },
      entries,
    );
    return ok({ results });
  } catch (err) {
    return fail(err);
  }
}
