import { redirect } from "next/navigation";

/** Old address of a report run; every run now lives at /runs/:id. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/runs/${encodeURIComponent(id)}`);
}
