"use client";

import { IconPower } from "@/components/icons";
import { Badge, Button } from "@/components/ui/primitives";

/** Client mirror of `ImportPreview` from `@/services/backup` (kept local: client bundle). */
export interface ImportPreviewData {
  exportedAt: string | null;
  jobs: {
    create: number;
    update: number;
    scheduled: number;
    items: Array<{
      id: string;
      name: string;
      action: "create" | "update";
      scheduled: boolean;
      importedStatus: "active" | "disabled";
      catalog?: "moved" | "removed" | "unknown";
      reportType?: string;
    }>;
  };
  alerts: { create: number; update: number };
  maintenanceWindows: { create: number; update: number };
  settingsChanges: string[];
  integration: { provider: string; status: string; connected: boolean };
  activate: boolean;
}

/** Why a job's report changed or is missing on import (its report was deleted, or isn't in this catalog). */
const CATALOG_NOTE: Record<"moved" | "removed" | "unknown", (reportType: string) => string> = {
  moved: (reportType) => `report removed, moves to ${reportType}`,
  removed: () => "report removed, stays paused",
  unknown: () => "report not in this catalog, stays paused",
};

function CountRow({ label, c }: { label: string; c: { create: number; update: number } }) {
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-fg-muted">{label}</span>
      <span className="tabular-nums text-fg">
        {c.create} new · {c.update} updated
      </span>
    </div>
  );
}

/** Dry-run summary shown before a config import is confirmed (H6). */
export function BackupImportPreview({
  preview,
  busy,
  onConfirm,
  onCancel,
}: {
  preview: ImportPreviewData;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface-2/40 p-4" data-testid="import-preview">
      <div className="flex items-start gap-3 rounded-md border border-info/30 border-l-2 border-l-info bg-info/5 p-3">
        <IconPower className="mt-0.5 h-4 w-4 shrink-0 text-info" />
        <p className="text-xs leading-relaxed text-fg">
          <span className="font-semibold">All imported jobs land paused.</span>{" "}
          Nothing is scheduled, run, or emailed by this import. Review each job, then enable it from the dashboard.
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-fg-muted">Jobs</span>
          <span className="tabular-nums text-fg">
            {preview.jobs.create} new · {preview.jobs.update} updated · {preview.jobs.scheduled} with a schedule
          </span>
        </div>
        <CountRow label="Alerts" c={preview.alerts} />
        <CountRow label="Maintenance windows" c={preview.maintenanceWindows} />
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-fg-muted">Settings changed</span>
          <span className="text-right text-fg">{preview.settingsChanges.length ? preview.settingsChanges.join(", ") : "none"}</span>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-fg-muted">Microsoft 365 on this instance</span>
          <Badge className={preview.integration.connected ? "text-success" : "text-fg-muted"}>
            {preview.integration.connected ? "Connected" : preview.integration.status}
          </Badge>
        </div>
      </div>

      {preview.jobs.items.length > 0 && (
        <ul className="max-h-40 space-y-1 overflow-auto border-t border-border-subtle pt-2 text-xs" data-testid="import-preview-jobs">
          {preview.jobs.items.map((j) => (
            <li key={j.id} className="flex items-center justify-between gap-3">
              <span className="truncate text-fg">{j.name}</span>
              <span className="shrink-0 text-fg-muted">
                {j.action === "create" ? "new" : "update"} · {j.importedStatus === "active" ? "active" : "paused"}
                {j.catalog && <> · {CATALOG_NOTE[j.catalog](j.reportType ?? "")}</>}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" onClick={onConfirm} disabled={busy} data-testid="confirm-import">
          {busy ? "Importing…" : "Import (jobs paused)"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
