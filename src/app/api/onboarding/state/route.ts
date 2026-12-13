import { ok, fail } from "@/lib/api";
import { loadSetupState } from "@/services/setup-state";

export const dynamic = "force-dynamic";

/** GET /api/onboarding/state — first-run setup progress, for the setup pill on every page (admin). */
export async function GET() {
  try {
    return ok(loadSetupState());
  } catch (err) {
    return fail(err);
  }
}
