import { publicWebhook, webhooksDao } from "@/db/dao/webhooks";
import { ok, fail } from "@/lib/api";
import { parseBody, webhookUpdateSchema } from "@/lib/validation";
import { NotFoundError } from "@/lib/errors";
import { assertOutboundUrl } from "@/lib/outbound-url";
import { auditDao } from "@/db/dao/audit";
import { actorFrom } from "@/services/automations/safety";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string; id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { provider, id } = await params;
    const patch = await parseBody(req, webhookUpdateSchema);
    if (!webhooksDao.findForProvider(provider, id)) throw new NotFoundError(`Webhook ${id} not found`);
    if (patch.url) await assertOutboundUrl(patch.url, "public");
    const updated = webhooksDao.update(id, patch);
    if (!updated) throw new NotFoundError(`Webhook ${id} not found`);
    auditDao.record({
      action: "webhook.update",
      provider,
      outcome: "success",
      detail: { actor: actorFrom(req), name: updated.name, changed: Object.keys(patch) },
    });
    return ok(publicWebhook(updated));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const { provider, id } = await params;
    const existing = webhooksDao.findForProvider(provider, id);
    if (!existing) throw new NotFoundError(`Webhook ${id} not found`);
    webhooksDao.delete(id);
    auditDao.record({ action: "webhook.delete", provider, outcome: "success", detail: { actor: actorFrom(req), name: existing.name } });
    return ok({ deleted: id });
  } catch (err) {
    return fail(err);
  }
}
