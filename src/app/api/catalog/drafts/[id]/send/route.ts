import { z } from "zod";
import { getCommunityDraft } from "@/services/reports/registry";
import { liveGraphTransport } from "@/services/graph/client";
import { vaultService } from "@/services/vault/vault";
import { LiveCheckTimeoutError, runLiveCheck } from "@/services/community/live-check";
import { renderContext } from "@/services/report-engine/render-input";
import { assertMailSendGranted, effectiveSender } from "@/services/graph/capabilities";
import { settingsDao } from "@/db/dao/settings";
import { integrationsDao } from "@/db/dao/integrations";
import { liveEmailTransport } from "@/services/dispatch/email";
import { buildTestSendEmail } from "@/services/dispatch/alerts";
import { auditDao } from "@/db/dao/audit";
import { USER_HEADER } from "@/lib/auth/access";
import { parseBody } from "@/lib/validation";
import { ok, fail } from "@/lib/api";
import { NotFoundError, ValidationError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ to: z.string().trim().email("Enter one email address") });

/**
 * POST /api/catalog/drafts/:id/send — run the live check again and email its
 * preview to one address, marked [TEST]. The email is rendered here, never
 * taken from the browser, so this can only send what the draft produces.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { to } = await parseBody(req, bodySchema);
    const draft = getCommunityDraft(id);
    if (!draft) throw new NotFoundError(`No draft "${id}" in the drafts folder`);
    if (!draft.spec) {
      throw new ValidationError(`Fix the draft first: ${draft.problems.length} problem(s) in ${draft.fileName}`);
    }
    if (!vaultService.isConfigured()) {
      throw new ValidationError("Connect Microsoft 365 in Integrations before sending a draft's email.");
    }
    const settings = settingsDao.get();
    assertMailSendGranted(settings, integrationsDao.findByProvider("microsoft365")?.config ?? {});
    let email;
    let counts;
    try {
      ({ email, counts } = await runLiveCheck(draft.spec, liveGraphTransport, { context: renderContext() }));
    } catch (err) {
      if (err instanceof LiveCheckTimeoutError) throw new ValidationError(err.message);
      throw err;
    }
    await liveEmailTransport.send(
      buildTestSendEmail({
        subject: email.subject,
        html: email.html,
        recipients: [to],
        from: effectiveSender(settings).address ?? "",
        replyTo: settings.replyTo ?? undefined,
      }),
    );
    auditDao.record({
      action: "community.draft_test_send",
      outcome: "success",
      detail: { actor: req.headers.get(USER_HEADER) ?? "unknown", report: id, recipientCount: 1, counts },
    });
    return ok({ sent: true, to });
  } catch (err) {
    return fail(err);
  }
}
