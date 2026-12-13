import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";
import { integrationsDao } from "@/db/dao/integrations";
import { scopeGroups, type CapabilityReport } from "@/services/graph/capabilities";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string }> };

/** GET /api/integrations/:provider/capabilities — scopes and last verified readiness per capability. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    if ((await params).provider !== "microsoft365") throw new ValidationError("Only supported for microsoft365");
    const cfg = (integrationsDao.findByProvider("microsoft365")?.config ?? {}) as Record<string, unknown>;
    return ok({
      groups: scopeGroups(),
      lastVerified: (cfg.capabilities as CapabilityReport | undefined) ?? null,
    });
  } catch (err) {
    return fail(err);
  }
}
