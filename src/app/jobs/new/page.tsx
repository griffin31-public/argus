import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Old address for adding a report. Adding happens in the side panel now:
 * `?report=<id>` opens the new-report panel, `?clone=<id>` the duplicate panel,
 * and with neither the Catalog is where a report is picked.
 */
export default async function NewJobPage({ searchParams }: { searchParams: Promise<{ report?: string; clone?: string }> }) {
  const { report, clone } = await searchParams;
  if (clone) redirect(`/jobs?new=clone:${encodeURIComponent(clone)}`);
  if (report) redirect(`/jobs?new=report:${encodeURIComponent(report)}`);
  redirect("/catalog");
}
