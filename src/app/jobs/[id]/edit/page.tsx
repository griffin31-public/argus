import { AppShell } from "@/components/app-shell";
import { JobForm } from "@/components/job-form";
import { LinkButton } from "@/components/ui/primitives";
import { pausedNotice } from "@/lib/paused-notice";

export const dynamic = "force-dynamic";

/** Edit a job (UX-E2). Reuses the creation form, pre-populated from GET /api/jobs/:id. */
export default async function EditJobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paused?: string }>;
}) {
  const { id } = await params;
  const { paused } = await searchParams;
  return (
    <AppShell title="Edit job">
      <div className="space-y-4">
        <div className="flex justify-end">
          <LinkButton href={`/jobs/new?clone=${id}`} variant="outline" size="sm" data-testid="duplicate-job">
            Duplicate
          </LinkButton>
        </div>
        <JobForm mode="edit" jobId={id} sourceJobId={id} notice={pausedNotice(paused)} />
      </div>
    </AppShell>
  );
}
