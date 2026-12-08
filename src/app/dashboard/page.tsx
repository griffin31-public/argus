import { AppShell } from "@/components/app-shell";
import { LinkButton, EmptyState } from "@/components/ui/primitives";
import { TrendPanel } from "@/components/dashboard/trend-panel";
import { ComingUp, NeedsALook } from "@/components/dashboard/panels";
import { kpiTrends, comingUp, needsAttention } from "@/services/dashboard";
import { loadWorkItems } from "@/services/work-items-loader";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  const { items: cards } = loadWorkItems();

  const activeJobs = cards.filter((c) => c.status === "active").length;
  const attention = isBuild ? [] : needsAttention(cards);

  return (
    <AppShell
      title="Dashboard"
      actions={
        cards.length > 0 ? (
          <LinkButton href="/jobs" variant="outline" size="sm" data-testid="manage-jobs-link">
            Manage jobs ({cards.length}) →
          </LinkButton>
        ) : (
          <LinkButton href="/catalog" variant="primary" size="sm">
            + Add from catalog
          </LinkButton>
        )
      }
    >
      {cards.length === 0 ? (
        <EmptyState
          title="No jobs yet"
          hint="Add a report or an automation from the Catalog."
          action={
            <LinkButton href="/catalog" variant="primary" size="sm">
              Browse catalog
            </LinkButton>
          }
        />
      ) : (
        <div className="space-y-6" data-testid="dashboard-pulse">
          <NeedsALook items={attention} totalJobs={cards.length} activeJobs={activeJobs} />
          <TrendPanel trends={isBuild ? [] : kpiTrends(cards)} now={new Date().toISOString()} />
          <ComingUp items={comingUp(cards, 5)} totalJobs={cards.length} />
        </div>
      )}
    </AppShell>
  );
}
