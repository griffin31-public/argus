import { integrationsDao } from "@/db/dao/integrations";
import { publicWebhook, webhooksDao } from "@/db/dao/webhooks";
import { ok, fail } from "@/lib/api";
import { parseBody, webhookInputSchema } from "@/lib/validation";
import { assertOutboundUrl } from "@/lib/outbound-url";
import { NotFoundError } from "@/lib/errors";
import { auditDao } from "@/db/dao/audit";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

/** GET — list webhooks for an integration (none when it does not exist; reading never creates it). */
export async function GET(_req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    const integration = integrationsDao.findByProvider(provider);
    return ok(integration ? webhooksDao.forIntegration(integration.id).map(publicWebhook) : []);
  } catch (err) {
    return fail(err);
  }
}

/** POST — add a webhook URL to an integration. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    const input = await parseBody(req, webhookInputSchema);
    await assertOutboundUrl(input.url, "public");
    const integration = integrationsDao.findByProvider(provider);
    if (!integration) throw new NotFoundError(`Integration ${provider} not found`);
    const created = webhooksDao.create({ ...input, integrationId: integration.id });
    // Never the URL itself: chat webhook URLs carry their own access token.
    auditDao.record({ action: "webhook.create", provider, outcome: "success", detail: { actor: actorFrom(req), name: created.name } });
    return ok(publicWebhook(created));
  } catch (err) {
    return fail(err);
  }
}
