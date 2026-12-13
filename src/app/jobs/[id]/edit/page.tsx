import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Old address of the report editor: it opens in the side panel on Jobs now. */
export default async function EditJobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paused?: string }>;
}) {
  const { id } = await params;
  const { paused } = await searchParams;
  const q = new URLSearchParams({ edit: `job:${id}` });
  if (paused) q.set("paused", paused);
  redirect(`/jobs?${q.toString()}`);
}
