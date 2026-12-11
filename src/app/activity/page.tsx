import { AppShell } from "@/components/app-shell";
import { ActivityClient } from "@/components/activity-client";
import { ACTIVITY_AREAS, ACTIVITY_OUTCOMES, type ActivityAreaFilter, type ActivityOutcomeFilter } from "@/lib/activity";

export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function firstStr(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function ActivityPage({ searchParams }: PageProps) {
  const p = await searchParams;
  const rawArea = firstStr(p.area);
  const rawSource = firstStr(p.source);
  const rawTab = firstStr(p.tab);
  const rawOutcome = firstStr(p.outcome);

  // Support both `?area=` and legacy bookmarks (`?tab=logs`, `?source=automation`).
  let area: ActivityAreaFilter = ACTIVITY_AREAS.find((a) => a === rawArea) ?? "all";
  if (area === "all") {
    if (rawSource === "report" || rawSource === "automation") area = rawSource;
    else if (rawTab === "logs") area = "events";
    else if (rawTab === "runs") area = "runs";
  }

  const outcome: ActivityOutcomeFilter = ACTIVITY_OUTCOMES.find((o) => o === rawOutcome) ?? "all";

  return (
    <AppShell title="Activity" description="Every run, change and sign-in event in Argus, newest first.">
      <ActivityClient initialArea={area} initialOutcome={outcome} />
    </AppShell>
  );
}
