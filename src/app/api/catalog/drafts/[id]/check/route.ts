import { getCommunityDraft } from "@/services/reports/registry";
import { liveGraphTransport } from "@/services/graph/client";
import { vaultService } from "@/services/vault/vault";
import { LiveCheckTimeoutError, runLiveCheck } from "@/services/community/live-check";
import { renderContext } from "@/services/report-engine/render-input";
import { ok, fail } from "@/lib/api";
import { NotFoundError, ValidationError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * POST /api/catalog/drafts/:id/check — run a report draft once against the
 * tenant with the Reporting app and explain every row (included, excluded or
 * uncertain, and why), and render the email a real run would send. Read-only:
 * it stores no run and sends no email, like
 * the Live tenant preview, so it runs here instead of through the run queue.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const draft = getCommunityDraft(id);
    if (!draft) throw new NotFoundError(`No draft "${id}" in the drafts folder`);
    if (!draft.spec) {
      throw new ValidationError(`Fix the draft first: ${draft.problems.length} problem(s) in ${draft.fileName}`);
    }
    if (!vaultService.isConfigured()) {
      throw new ValidationError("Connect Microsoft 365 in Settings → Integrations before checking a draft on live data.");
    }
    try {
      return ok(await runLiveCheck(draft.spec, liveGraphTransport, { context: renderContext() }));
    } catch (err) {
      if (err instanceof LiveCheckTimeoutError) throw new ValidationError(err.message);
      throw err;
    }
  } catch (err) {
    return fail(err);
  }
}
