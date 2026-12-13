import { notFound, redirect } from "next/navigation";
import { INTEGRATIONS_SETTINGS, isIntegrationId } from "@/lib/integration-settings";

type Search = Record<string, string | string[] | undefined>;

/**
 * Integrations open in the side panel on the Integrations page (owner decision, DESIGN.md).
 * The old `/settings/integrations/<id>` addresses stay valid and redirect to the panel,
 * keeping any query parameters (such as Microsoft's consent returns).
 */
export default async function IntegrationRedirectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const { id } = await params;
  if (!isIntegrationId(id)) notFound();
  const next = new URLSearchParams({ open: id });
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string" && key !== "open") next.set(key, value);
  }
  redirect(`${INTEGRATIONS_SETTINGS}?${next}`);
}
