import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { PolicyEditor } from "@/components/automations/policy-editor";
import { policyEditorProps } from "@/services/automations/editor-props";

export const dynamic = "force-dynamic";

/** /automations/:id/edit — the same editor the side panel shows, as a page (for links and bookmarks). */
export default async function EditAutomationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const props = policyEditorProps(id);
  if (!props) notFound();
  return (
    <AppShell title={props.title}>
      <PolicyEditor {...props} />
    </AppShell>
  );
}
