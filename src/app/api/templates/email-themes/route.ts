import { ok, fail } from "@/lib/api";
import { listEmailThemes } from "@/services/report-engine/markdown";

export const dynamic = "force-dynamic";

/** Email themes for Markdown templates: the CSS files in email-themes/. */
export async function GET() {
  try {
    return ok(listEmailThemes());
  } catch (err) {
    return fail(err);
  }
}
