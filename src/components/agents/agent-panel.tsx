"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { AgentForm } from "./agent-form";

/**
 * New / edit investigation in the side panel (DESIGN.md: every add and edit happens there).
 * Opened from the address: `/agents?new=investigation`, `/agents/<id>?edit=investigation`.
 */
export function AgentPanel({
  agentId,
  name,
  onClose,
  onSaved,
  onDelete,
  deleteBlocked,
}: {
  agentId?: string;
  /** The investigation's name for the title when editing. */
  name?: string;
  onClose: () => void;
  onSaved: (id: string) => void;
  /** Editing only: deletes the investigation. */
  onDelete?: () => Promise<void>;
  /** Editing only: why Delete is not possible right now (e.g. a run is going). */
  deleteBlocked?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <SidePanel
      testId="agent-panel"
      title={agentId ? name ?? "Edit investigation" : "New investigation"}
      subtitle={agentId ? "Investigation · read-only AI agent" : "Investigation"}
      onClose={onClose}
      wide
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form="agent-form" variant="solid" disabled={busy || deleting} data-testid="agent-save">
            {busy ? "Saving…" : agentId ? "Save" : "Create investigation"}
          </Button>
        </PanelActions>
      }
    >
      <AgentForm agentId={agentId} formId="agent-form" onBusyChange={setBusy} onSaved={onSaved} />

      {agentId && onDelete && (
        <PanelSection title="Danger zone" className="border-t border-border-subtle pt-5">
          <p className="text-xs text-fg-muted">{deleteBlocked ?? "Removes the investigation, its schedule and its run history."}</p>
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-fg-muted">Delete this investigation?</span>
              <Button type="button" variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={deleting}
                data-testid="agent-delete-confirm"
                onClick={() => {
                  setDeleting(true);
                  void onDelete().finally(() => setDeleting(false));
                }}
              >
                {deleting ? "Deleting…" : "Confirm delete"}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={Boolean(deleteBlocked)}
              onClick={() => setConfirmDelete(true)}
              data-testid="agent-delete"
            >
              Delete investigation
            </Button>
          )}
        </PanelSection>
      )}
    </SidePanel>
  );
}
