"use client";

import { useState } from "react";
import { SidePanel, PanelActions } from "@/components/ui/side-panel";
import { BarStatus } from "@/components/ui/bar-status";
import { Button } from "@/components/ui/primitives";
import { Griffin31DriftLine } from "@/components/griffin31";
import { RelativeTime } from "@/components/ui/relative-time";
import type { HumanDriftItem } from "@/lib/drift-human";
import type { CurrentUser } from "@/lib/use-current-user";

export function DriftDrawer({
  item,
  me,
  busy,
  onClose,
  onTriage,
}: {
  item: HumanDriftItem;
  /** Null until the browser knows who is signed in. */
  me: CurrentUser | null;
  busy: boolean;
  onClose: () => void;
  onTriage: (id: string, status: "accepted" | "ignored" | "reverted") => void;
}) {
  const isAdmin = me?.role === "admin";
  const [techOpen, setTechOpen] = useState(false);

  return (
    <SidePanel
      title={item.headline}
      subtitle={
        <span className="inline-flex items-center gap-2">
          <BarStatus tone={item.barTone}>{item.urgencyLabel}</BarStatus>
          <span className="text-fg-muted">· {item.area}</span>
        </span>
      }
      onClose={onClose}
      testId="drift-detail-drawer"
      wide
      footer={
        isAdmin && item.status === "open" ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onTriage(item.id, "ignored")}
                data-testid="drift-action-ignore"
              >
                Ignore
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onTriage(item.id, "reverted")}
                data-testid="drift-action-fixed"
              >
                I fixed it
              </Button>
            </div>
            <PanelActions onCancel={onClose} cancelLabel="Close">
              <Button
                type="button"
                variant="solid"
                disabled={busy}
                onClick={() => onTriage(item.id, "accepted")}
                data-testid="drift-action-approve"
              >
                {busy ? "Saving…" : "Approve as new normal"}
              </Button>
            </PanelActions>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border-subtle bg-bg p-3.5">
          <div className="text-xs text-fg-muted">Before (Normal)</div>
          <div className="mt-1 text-sm text-fg">{item.beforeHuman}</div>
        </div>
        <div className="rounded-lg border border-border-subtle bg-bg p-3.5">
          <div className="text-xs text-fg-muted">Now (Live tenant)</div>
          <div className="mt-1 text-sm font-semibold text-fg">{item.nowHuman}</div>
        </div>
      </div>

      <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface p-3.5 text-sm">
        <p className="text-fg">{item.why}</p>
        <p className="text-xs text-fg-muted">
          Changed by {item.actor} · <RelativeTime iso={item.lastSeenAt} />
          {item.actorIp ? ` · IP ${item.actorIp}` : ""}
        </p>
        {item.status !== "open" && item.resolvedBy && (
          <p className="text-xs text-fg-muted">
            Marked {item.status} by {item.resolvedBy}
            {item.resolvedAt ? (
              <>
                {" "}
                · <RelativeTime iso={item.resolvedAt} />
              </>
            ) : null}
          </p>
        )}
      </div>

      {me && <Griffin31DriftLine userId={me.id} />}

      <div>
        <button
          type="button"
          onClick={() => setTechOpen((v) => !v)}
          className="text-xs font-medium text-fg-muted hover:text-fg"
          data-testid="drift-tech-toggle"
        >
          {techOpen ? "Technical details ▾" : "Technical details ▸"}
        </button>
        {techOpen && (
          <div
            className="mt-2 space-y-1 rounded-lg border border-border-subtle bg-bg p-3 font-mono text-xs text-fg-2"
            data-testid="drift-tech-box"
          >
            <div>Resource type: {item.technical.resourceType}</div>
            <div>Object: {item.technical.resourceName}</div>
            {item.technical.auditEvent && <div>Audit event: {item.technical.auditEvent}</div>}
            {item.technical.diffs.map((d, idx) => (
              <div key={`${d.property}-${idx}`} className="pt-1">
                {d.property}: {JSON.stringify(d.expected)} → {JSON.stringify(d.current)}
              </div>
            ))}
          </div>
        )}
      </div>
    </SidePanel>
  );
}
