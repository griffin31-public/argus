import { integrationsDao } from "@/db/dao/integrations";
import { ok, fail } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { auditDao } from "@/db/dao/audit";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

/** POST /api/integrations/:provider/disconnect — mark disconnected. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    if (!integrationsDao.findByProvider(provider)) {
      throw new NotFoundError(`Integration ${provider} not found`);
    }
    const updated = integrationsDao.upsert(provider, { status: "disconnected" });
    auditDao.record({ action: "integration.disconnect", provider, outcome: "success", detail: { actor: actorFrom(req) } });
    return ok(updated);
  } catch (err) {
    return fail(err);
  }
}
