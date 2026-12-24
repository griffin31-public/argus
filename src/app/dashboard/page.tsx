import { AppShell } from "@/components/app-shell";
import { LinkButton, EmptyState } from "@/components/ui/primitives";
import { TrendPanel } from "@/components/dashboard/trend-panel";
import { ComingUp, NeedsALook } from "@/components/dashboard/panels";
import { kpiTrends, comingUp, needsAttention } from "@/services/dashboard";
import { loadWorkItems } from "@/services/work-items-loader";
import { driftItemsDao } from "@/db/dao/drift";
import { humanizeDriftItem, isPackWatching, toJobsDriftState } from "@/lib/drift-human";
import { getDriftOverview } from "@/services/drift/overview";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  const { items: cards } = loadWorkItems();

  const driftOverview = isBuild ? null : await getDriftOverview();
  const driftJobPacks = driftOverview ? toJobsDriftState(driftOverview).packs : [];
  const activeDriftCount = driftJobPacks.filter(isPackWatching).length;
  const totalJobsCount = cards.length + driftJobPacks.length;

  const activeJobs = cards.filter((c) => c.status === "active").length + activeDriftCount;
  const attention = isBuild ? [] : needsAttention(cards);
  const drifts = isBuild ? [] : driftItemsDao.listOpen(10).map(humanizeDriftItem);
  const driftActive = activeDriftCount > 0;

  return (
    <AppShell
      title="Dashboard"
      description="What needs a look in your tenant, and what runs next."
      actions={
        totalJobsCount > 0 ? (
          <LinkButton href="/jobs" variant="outline" size="sm" data-testid="manage-jobs-link">
            Manage jobs ({totalJobsCount})
          </LinkButton>
        ) : (
          <LinkButton href="/catalog" variant="solid" size="sm">
            + Add from catalog
          </LinkButton>
        )
      }
    >
      {totalJobsCount === 0 && drifts.length === 0 ? (
        <EmptyState
          title="No jobs yet"
          hint="Add a report or an automation from the Catalog."
          action={
            <LinkButton href="/catalog" variant="solid" size="sm">
              Browse catalog
            </LinkButton>
          }
        />
      ) : (
        <div className="space-y-6" data-testid="dashboard-pulse">
          <NeedsALook items={attention} activeJobs={activeJobs} drifts={drifts} unmonitored={driftJobPacks.filter((p) => p.missingMonitor)} driftActive={driftActive} />
          <TrendPanel trends={isBuild ? [] : kpiTrends(cards)} now={new Date().toISOString()} />
          <ComingUp items={comingUp(cards, 5)} />
        </div>
      )}
    </AppShell>
  );
}
