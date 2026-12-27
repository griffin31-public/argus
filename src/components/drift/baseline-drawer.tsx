"use client";

import { useState } from "react";
import { SidePanel, PanelActions } from "@/components/ui/side-panel";
import { Button } from "@/components/ui/primitives";
import type { BaselineResourceGroup } from "@/lib/drift-human";

export function BaselineDrawer({
  packName,
  resourceCount,
  groups,
  busy,
  onClose,
  onApprove,
}: {
  packName: string;
  resourceCount: number;
  groups: BaselineResourceGroup[];
  busy: boolean;
  onClose: () => void;
  onApprove: () => void;
}) {
  const [openGroups, setOpenGroups] = useState<Set<string>>(
    () => new Set(groups.filter((g) => g.defaultOpen).map((g) => g.id)),
  );

  function toggleGroup(id: string) {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <SidePanel
      title={`Save normal settings — ${packName}`}
      subtitle={`${resourceCount} settings read from your live Microsoft 365 tenant`}
      onClose={onClose}
      testId="drift-baseline-drawer"
      wide
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="button" variant="solid" disabled={busy} onClick={onApprove} data-testid="drift-approve-baseline">
            {busy ? "Saving…" : "Approve & start watching"}
          </Button>
        </PanelActions>
      }
    >
      <p className="text-sm text-fg-2">
        Review these settings grouped by area. Once approved, Argus will alert you whenever any of them change.
      </p>

      <div
        role="note"
        data-testid="drift-approve-warning"
        className="space-y-1.5 rounded-lg border border-warning/40 bg-bg px-3.5 py-3 text-sm leading-relaxed"
      >
        <div className="font-medium text-fg">Check these settings first</div>
        <div className="text-fg-2">
          Approving saves them as normal, including any that are already wrong. Argus reports only what changes after this.
        </div>
      </div>

      <div className="space-y-2">
        {groups.map((g) => {
          const isOpen = openGroups.has(g.id);
          return (
            <div key={g.id} className="overflow-hidden rounded-lg border border-border-subtle bg-surface">
              <button
                type="button"
                onClick={() => toggleGroup(g.id)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-medium text-fg hover:bg-bg-subtle"
              >
                <span>
                  {isOpen ? "▾" : "▸"} {g.title}
                </span>
                <span className="font-mono text-xs text-fg-muted">{g.count}</span>
              </button>
              {isOpen && (
                <div className="divide-y divide-border-subtle border-t border-border-subtle bg-bg px-4 py-1 text-xs text-fg-2">
                  {g.items.slice(0, 25).map((item, idx) => (
                    <div key={`${item.resourceType}-${idx}`} className="flex items-center justify-between py-1.5">
                      <span className="truncate">{item.displayName}</span>
                      <span className="ml-3 shrink-0 text-fg-muted">Included</span>
                    </div>
                  ))}
                  {g.items.length > 25 && (
                    <div className="py-2 text-fg-muted">… and {g.items.length - 25} more</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SidePanel>
  );
}
