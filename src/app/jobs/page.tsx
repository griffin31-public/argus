import { AppShell } from "@/components/app-shell";
import { JobsClient } from "@/components/jobs-client";
import { EmptyState, LinkButton } from "@/components/ui/primitives";
import { toJobsDriftState } from "@/lib/drift-human";
import { getDriftOverview } from "@/services/drift/overview";
import { loadWorkItems } from "@/services/work-items-loader";

export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Jobs: every configured report, automation, and drift monitor in one full-width list; clicking a row opens its SidePanel. */
export default async function JobsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const tabParam = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const initialTab = tabParam === "drift" ? "drift" : "all";

  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  const { items } = loadWorkItems();
  const driftOverview = isBuild ? null : await getDriftOverview();
  const drift = driftOverview ? toJobsDriftState(driftOverview) : null;

  return (
    <AppShell
      title="Jobs"
      description="Every report, automation, and drift monitor in this tenant. Click a row to manage it."
      actions={
        <LinkButton href="/catalog" variant="solid" size="sm">
          + Add from catalog
        </LinkButton>
      }
    >
      {items.length === 0 && (drift?.packs.length ?? 0) === 0 && initialTab !== "drift" ? (
        <EmptyState
          title="No jobs yet"
          hint="Add a report, automation, or drift pack from the Catalog."
          action={
            <LinkButton href="/catalog" variant="solid" size="sm">
              Browse catalog
            </LinkButton>
          }
        />
      ) : (
        <JobsClient jobs={items} drift={drift} initialTab={initialTab} />
      )}
    </AppShell>
  );
}
