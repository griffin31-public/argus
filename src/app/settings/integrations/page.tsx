import { Suspense } from "react";
import { redirect } from "next/navigation";
import { dedicatedConsentId, integrationPanelHref } from "@/lib/integration-settings";
import { IntegrationOverview } from "./_components/overview";

type Search = Record<string, string | string[] | undefined>;

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const query = await searchParams;
  // Legacy Entra consent redirect URI must stay registered; route its result straight to its panel.
  // `open` is set once the result has been routed to its panel.
  if (!query.open && (query.authorized || query.admin_consent || query.error)) {
    const id = query.authorized ? "reporting" : dedicatedConsentId(query.state) ?? "reporting";
    const params = new URLSearchParams({ open: id });
    for (const key of ["authorized", "partial", "reason", "admin_consent", "tenant", "error", "error_description"]) {
      const value = query[key];
      if (typeof value === "string") params.set(key, value);
    }
    redirect(`${integrationPanelHref(id).split("?")[0]}?${params}`);
  }
  return (
    <Suspense>
      <IntegrationOverview />
    </Suspense>
  );
}
