import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { DriftClient } from "@/components/drift/drift-client";
import { getDriftOverview } from "@/services/drift/overview";

export const dynamic = "force-dynamic";

export default async function DriftPage() {
  const initial = await getDriftOverview("all");

  return (
    <AppShell
      title="Security Drift"
      description="Unexpected changes to your Microsoft 365 security setup."
    >
      <Suspense fallback={null}>
        <DriftClient initial={initial} />
      </Suspense>
    </AppShell>
  );
}
