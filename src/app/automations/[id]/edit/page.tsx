import { redirect } from "next/navigation";

/** Old edit page: automations are edited in the side panel on Jobs (DESIGN.md: no edit pages). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/jobs?edit=automation:${encodeURIComponent(id)}`);
}
