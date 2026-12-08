import { ok, fail } from "@/lib/api";
import { ValidationError } from "@/lib/errors";
import { probeMailScope } from "@/services/graph/mail-scope";
import { mailSendsDao } from "@/db/dao/mail-sends";
import { vaultService } from "@/services/vault/vault";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ provider: string }> };

/** GET /api/integrations/microsoft365/mail-scope — is Argus limited to its sender mailbox(es), and the latest sends with their bounces. Admin only. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { provider } = await params;
    if (provider !== "microsoft365") throw new ValidationError("Mail scope applies to microsoft365 only");
    const recent = mailSendsDao.recent(10).map((s) => ({
      id: s.id,
      kind: s.kind,
      sender: s.sender,
      recipients: s.recipients,
      subject: s.subject,
      graphRequestId: s.graphRequestId,
      status: s.status,
      bounceCode: s.bounceCode,
      bounceDiagnostic: s.bounceDiagnostic,
      createdAt: s.createdAt,
    }));
    // When the probe fails, still show the local sends (and their bounces).
    const { scope, scopeError } = vaultService.isConfigured() ? await probeMailScope() : { scope: null, scopeError: null };
    return ok({ scope, scopeError, recent });
  } catch (err) {
    return fail(err);
  }
}
