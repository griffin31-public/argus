import { AppShell } from "@/components/app-shell";
import { LinkButton, EmptyState } from "@/components/ui/primitives";
import { TrendPanel } from "@/components/dashboard/trend-panel";
import { ComingUp, NeedsALook } from "@/components/dashboard/panels";
import { kpiTrends, comingUp, needsAttention } from "@/services/dashboard";
import { loadWorkItems } from "@/services/work-items-loader";
import { driftItemsDao, driftPacksDao } from "@/db/dao/drift";
import { humanizeDriftItem } from "@/lib/drift-human";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  const { items: cards } = loadWorkItems();

  const activeJobs = cards.filter((c) => c.status === "active").length;
  const attention = isBuild ? [] : needsAttention(cards);
  const drifts = isBuild ? [] : driftItemsDao.listOpen(10).map(humanizeDriftItem);
  const driftActive = isBuild ? false : driftPacksDao.enabled().length > 0;

  return (
    <AppShell
      title="Dashboard"
      description="What needs a look in your tenant, and what runs next."
      actions={
        cards.length > 0 ? (
          <LinkButton href="/jobs" variant="outline" size="sm" data-testid="manage-jobs-link">
            Manage jobs ({cards.length})
          </LinkButton>
        ) : (
          <LinkButton href="/catalog" variant="solid" size="sm">
            + Add from catalog
          </LinkButton>
        )
      }
    >
      {cards.length === 0 && drifts.length === 0 && !driftActive ? (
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
          <NeedsALook items={attention} activeJobs={activeJobs} drifts={drifts} driftActive={driftActive} />
          <TrendPanel trends={isBuild ? [] : kpiTrends(cards)} now={new Date().toISOString()} />
          <ComingUp items={comingUp(cards, 5)} />
        </div>
      )}
    </AppShell>
  );
}
