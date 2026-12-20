import { ok, fail } from "@/lib/api";
import { runAllEnabledDriftChecks } from "@/services/drift/sync";

export const dynamic = "force-dynamic";

/** POST /api/drift/check — run immediate Argus-native checks and TCM drift sync. Admin only (proxy). */
export async function POST() {
  try {
    return ok(await runAllEnabledDriftChecks({ includeTcm: true }));
  } catch (err) {
    return fail(err);
  }
}
