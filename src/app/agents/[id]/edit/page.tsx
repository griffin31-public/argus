import { redirect } from "next/navigation";

/** Old page: an investigation is edited in the side panel on its own page (DESIGN.md: no edit pages). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/agents/${encodeURIComponent(id)}?edit=investigation`);
}
