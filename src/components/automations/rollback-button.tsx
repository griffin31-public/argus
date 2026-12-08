"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { automationApi } from "@/components/automations-client";

/** Undo one applied automation change, then reload the run page. */
export function RollbackButton({ actionId }: { actionId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function rollback() {
    if (!window.confirm("Roll back this change?")) return;
    setBusy(true);
    try {
      await automationApi(`/api/automations/actions/${encodeURIComponent(actionId)}/rollback`, { method: "POST" });
      toast.push("Change rolled back", "success");
      router.refresh();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void rollback()} data-testid="action-rollback">
      {busy ? "Rolling back…" : "Roll back"}
    </Button>
  );
}
