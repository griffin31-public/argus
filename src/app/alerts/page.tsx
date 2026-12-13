import { AppShell } from "@/components/app-shell";
import { AlertsClient, NewAlertButton } from "@/components/alerts/alerts-client";

export const dynamic = "force-dynamic";

/** Alerts: who gets email, and when (DESIGN.md → Alerts). Add and edit in the side panel. */
export default function AlertsPage() {
  return (
    <AppShell title="Alerts" description="Who gets email, and when. Click a row to edit it." actions={<NewAlertButton />}>
      <AlertsClient />
    </AppShell>
  );
}
