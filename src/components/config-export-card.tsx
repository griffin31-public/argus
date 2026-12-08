"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, Button } from "@/components/ui/primitives";
import { BackupImportPreview, type ImportPreviewData } from "@/components/backup-import-preview";

/** Settings → Backups: export / import the configuration (jobs, templates, non-secret settings) as JSON. */
export function ConfigExportCard() {
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ text: string; preview: ImportPreviewData } | null>(null);
  const [importing, setImporting] = useState(false);

  async function doExport() {
    const res = await fetch("/api/backup");
    const body = await res.json();
    if (!body.success) {
      setImportMsg("Export failed.");
      return;
    }
    const blob = new Blob([JSON.stringify(body.data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `argus-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Step 1: dry-run preview (writes nothing). Step 2: explicit confirm (H6).
  async function previewImport(file: File) {
    setImportMsg(null);
    setPendingImport(null);
    const text = await file.text();
    const res = await fetch("/api/backup?mode=preview", { method: "POST", headers: { "content-type": "application/json" }, body: text });
    const body = await res.json();
    if (body.success) setPendingImport({ text, preview: body.data.preview });
    else setImportMsg(`Import error: ${body.error?.message ?? "failed"}`);
  }

  async function confirmImport() {
    if (!pendingImport) return;
    setImporting(true);
    const res = await fetch("/api/backup", { method: "POST", headers: { "content-type": "application/json" }, body: pendingImport.text });
    const body = await res.json();
    setImporting(false);
    setPendingImport(null);
    setImportMsg(
      body.success
        ? `Imported ${body.data.imported.jobs} job(s) (paused), ${body.data.imported.templates} template(s)${body.data.imported.maintenanceWindows ? `, ${body.data.imported.maintenanceWindows} window(s)` : ""}. Enable jobs from the dashboard when ready.`
        : `Import error: ${body.error?.message ?? "failed"}`,
    );
  }

  return (
    <Card data-testid="config-export-card">
      <CardHeader>
        <CardTitle>Export / import settings</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-fg-muted/80 leading-relaxed">
          Export jobs, templates, and non-secret settings as JSON. Credentials and the master key are never included. Import shows a preview first, upserts by id, keeps settings the file doesn&apos;t carry, and lands every job paused.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={doExport} data-testid="export-backup">Export</Button>
          <label className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-border bg-transparent px-4 text-sm font-medium text-fg transition-colors hover:bg-surface-2">
            Import
            <input
              type="file"
              accept="application/json"
              className="hidden"
              data-testid="import-backup"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void previewImport(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {pendingImport && (
          <BackupImportPreview
            preview={pendingImport.preview}
            busy={importing}
            onConfirm={() => void confirmImport()}
            onCancel={() => setPendingImport(null)}
          />
        )}
        {importMsg && (
          <p className="text-xs text-fg-muted" data-testid="import-result">
            {importMsg}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
