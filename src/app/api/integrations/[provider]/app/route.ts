import { z } from "zod";
import { integrationsDao } from "@/db/dao/integrations";
import { auditDao } from "@/db/dao/audit";
import { DRIFT_APP_CHOICES, driftApp, driftAppChoice, givenUtcmRoles } from "@/services/graph/drift-client";
import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";
import { parseBody } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string }> };

const schema = z.object({ app: z.enum(DRIFT_APP_CHOICES) });

function assertDrift(provider: string): void {
  if (provider !== driftApp.profile.provider) {
    throw new ValidationError("Choosing the Entra app is only supported for Drift Monitoring");
  }
}

/** GET /api/integrations/:provider/app — which Entra app drift runs on, and the extra roles Argus gave for it. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    assertDrift((await params).provider);
    return ok({ app: driftAppChoice(), extraRoles: givenUtcmRoles() });
  } catch (err) {
    return fail(err);
  }
}

/** PUT /api/integrations/:provider/app — switch drift between the Reporting app and its own app. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { provider } = await params;
    assertDrift(provider);
    const { app } = await parseBody(req, schema);
    const before = driftAppChoice();
    // A new app means the last test result no longer applies: start from a clean, untested row.
    integrationsDao.upsert(provider, { config: { app }, status: "disconnected", errorMessage: null });
    if (before !== app) auditDao.record({ action: "drift_app_choice", provider, outcome: "success", detail: { from: before, to: app } });
    return ok({ app });
  } catch (err) {
    return fail(err);
  }
}
