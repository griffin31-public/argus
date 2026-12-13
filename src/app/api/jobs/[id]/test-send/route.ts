import { assertMailSendGranted, effectiveSender } from "@/services/graph/capabilities";
import { z } from "zod";
import { jobsDao } from "@/db/dao/jobs";
import { settingsDao } from "@/db/dao/settings";
import { integrationsDao } from "@/db/dao/integrations";
import { renderReport, renderSubject } from "@/services/report-engine/default-template";
import { buildSampleRenderInput } from "@/services/report-engine/preview-samples";
import { liveEmailTransport } from "@/services/dispatch/email";
import { buildTestSendEmail } from "@/services/dispatch/alerts";
import { anyAlertRecipients } from "@/services/alerts/recipients";
import { resolveOrganizationName } from "@/lib/org-name";
import { ok, fail } from "@/lib/api";
import { NotFoundError, ValidationError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ to: z.array(z.string().email()).optional() }).optional();

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/jobs/:id/test-send — email a rendered sample of this job to yourself. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const job = jobsDao.findById(id);
    if (!job) throw new NotFoundError(`Job ${id} not found`);

    const parsed = bodySchema.safeParse(await req.json().catch(() => undefined));
    const settings = settingsDao.get();
    const recipients = parsed.success && parsed.data?.to?.length ? parsed.data.to : anyAlertRecipients("report", job.id);
    if (recipients.length === 0) throw new ValidationError("No alert covers this job. Add it to an alert, or enter an address.");
    const m365 = integrationsDao.findByProvider("microsoft365");
    assertMailSendGranted(settings, m365?.config ?? {});

    const orgName = resolveOrganizationName({
      settingsOrgName: settings.organizationDisplayName,
      tenantDisplayName: m365?.config?.tenantDisplayName,
      primaryDomain: m365?.config?.primaryDomain,
    });
    const { input } = await buildSampleRenderInput({
      reportType: job.reportType,
      organizationName: orgName,
      jobName: job.name,
      executionId: "test-send-0000",
      timezone: settings.timezone,
      organizationLogo: settings.organizationLogo,
    });
    const html = renderReport(input);
    const subject = renderSubject(input);

    await liveEmailTransport.send(
      buildTestSendEmail({
        subject,
        html,
        recipients,
        from: effectiveSender(settings).address ?? "",
        replyTo: settings.replyTo ?? undefined,
      }),
    );
    return ok({ sent: true, recipients });
  } catch (err) {
    return fail(err);
  }
}
