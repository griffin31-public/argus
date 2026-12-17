import { listCommunityDrafts } from "@/services/reports/registry";
import { draftsFolderLabel } from "@/plugins/community";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/** GET /api/catalog/drafts — report drafts in `data/community-drafts/`, with what to fix in each. */
export async function GET() {
  try {
    const drafts = listCommunityDrafts().map(({ spec, ...d }) => ({
      ...d,
      ready: !!spec,
      ...(spec ? { title: spec.title, summary: spec.summary, product: spec.product, author: spec.author } : {}),
    }));
    return ok({ folder: draftsFolderLabel(), drafts }, { total: drafts.length });
  } catch (err) {
    return fail(err);
  }
}
