import { redirect } from "next/navigation";
import { INTEGRATIONS_SETTINGS } from "@/lib/integration-settings";

type Search = Record<string, string | string[] | undefined>;

/**
 * Integrations open in the side panel on the Integrations page (owner decision, DESIGN.md).
 * The old per-integration addresses stay valid, including Microsoft's consent returns:
 * they redirect to the panel and keep their query.
 */
export async function redirectToPanel(id: string, searchParams: Promise<Search>): Promise<never> {
  const params = new URLSearchParams({ open: id });
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string" && key !== "open") params.set(key, value);
  }
  redirect(`${INTEGRATIONS_SETTINGS}?${params}`);
}
