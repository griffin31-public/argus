import { AppShell } from "@/components/app-shell";
import { JobsClient } from "@/components/jobs-client";
import { EmptyState, LinkButton } from "@/components/ui/primitives";
import { loadWorkItems } from "@/services/work-items-loader";

export const dynamic = "force-dynamic";

/** Jobs: every configured report and automation in one full-width list; clicking a row opens its SidePanel. */
export default function JobsPage() {
  const { items } = loadWorkItems();

  return (
    <AppShell
      title="Jobs"
      description="Every report and automation in this tenant. Click a row to edit it."
      actions={
        <LinkButton href="/catalog" variant="solid" size="sm">
          + Add from catalog
        </LinkButton>
      }
    >
      {items.length === 0 ? (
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
        <JobsClient jobs={items} />
      )}
    </AppShell>
  );
}
