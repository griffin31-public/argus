import { redirect } from "next/navigation";

/** Old address of an automation run; every run now lives at /runs/:id. */
export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  redirect(`/runs/${encodeURIComponent(runId)}`);
}
