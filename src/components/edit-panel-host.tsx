"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { JobForm } from "@/components/job-form";
import { pausedNotice } from "@/lib/paused-notice";
import { PolicyEditor, type PolicyEditorProps } from "@/components/automations/policy-editor";
import { Button, LinkButton, Skeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { isSnoozed } from "@/lib/snooze";

/**
 * Opens the edit side panel from the address, on any page:
 *   ?edit=job:<id>          edit a report
 *   ?edit=automation:<id>   edit an automation
 *   ?new=report:<type>      add a report from the catalog
 * Closing removes the parameter. Links just point at `?edit=…` (WorkItem.manageHref).
 */
export function EditPanelHost() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [kind, id] = (params.get("edit") ?? params.get("new") ?? "").split(":");
  const isNew = params.has("new");

  function close() {
    const next = new URLSearchParams(params.toString());
    next.delete("edit");
    next.delete("new");
    next.delete("paused");
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    router.refresh();
  }

  if (!id) return null;
  if (kind === "job") return <ReportPanel key={id} jobId={id} notice={pausedNotice(params.get("paused"))} onClose={close} />;
  if (kind === "report" && isNew) return <NewReportPanel key={id} reportType={id} onClose={close} />;
  if (kind === "automation") return <AutomationPanel key={id} id={id} onClose={close} />;
  return null;
}

interface JobMeta {
  name: string;
  reportType: string;
  status: "active" | "disabled";
  snoozedUntil: string | null;
}

function ReportPanel({ jobId, notice, onClose }: { jobId: string; notice?: string; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [meta, setMeta] = useState<JobMeta | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadMeta = useCallback(() => {
    void fetch(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((b) => {
        if (b.success) {
          setMeta({
            name: b.data.name,
            reportType: b.data.reportType,
            status: b.data.status,
            snoozedUntil: b.data.snoozedUntil ?? null,
          });
        }
      });
  }, [jobId]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  async function act(key: string, fn: () => Promise<Response>, doneMsg: string, after?: () => void) {
    setBusy(key);
    try {
      const res = await fn();
      const body = await res.json();
      if (!body.success) {
        toast.push(body.error?.message ?? "Request failed", "danger");
      } else {
        toast.push(doneMsg, key === "delete" ? "danger" : "success");
        loadMeta();
        if (after) after();
        else router.refresh();
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setBusy(null);
    }
  }

  const snoozed = isSnoozed(meta?.snoozedUntil);
  const paused = meta?.status === "disabled";

  return (
    <SidePanel
      testId="report-panel"
      title={meta?.name ?? "Edit report"}
      subtitle={meta ? `Report · ${meta.reportType}` : "Report"}
      onClose={onClose}
      wide
    >
      <JobForm mode="edit" sourceJobId={jobId} jobId={jobId} notice={notice} onDone={onClose} bare />

      <PanelSection title="Actions" className="border-t border-border-subtle pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            data-testid="panel-run-job"
            onClick={() => void act("run", () => fetch(`/api/jobs/${encodeURIComponent(jobId)}/run`, { method: "POST" }), "Run started")}
          >
            {busy === "run" ? "Running…" : "Run now"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            data-testid="test-send"
            onClick={() => void act("test-send", () => fetch(`/api/jobs/${encodeURIComponent(jobId)}/test-send`, { method: "POST" }), "Sample email sent")}
          >
            {busy === "test-send" ? "Sending…" : "Test-send"}
          </Button>
          {meta && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              data-testid="panel-toggle-job"
              onClick={() =>
                void act(
                  "toggle",
                  () =>
                    fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
                      method: "PUT",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ status: paused ? "active" : "disabled" }),
                    }),
                  paused ? "Report resumed" : "Report paused",
                )
              }
            >
              {paused ? "Resume" : "Pause"}
            </Button>
          )}
          {snoozed && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              data-testid="unsnooze-job"
              onClick={() => void act("unsnooze", () => fetch(`/api/jobs/${encodeURIComponent(jobId)}/snooze`, { method: "DELETE" }), "Snooze cleared")}
            >
              Un-snooze
            </Button>
          )}
          <LinkButton href={`/jobs/new?clone=${encodeURIComponent(jobId)}`} variant="outline" size="sm" data-testid="duplicate-job">
            Duplicate
          </LinkButton>
        </div>
      </PanelSection>

      <PanelSection title="Danger zone" className="border-t border-border-subtle pt-4">
        {confirmDelete ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg-muted">Delete this report and its run history?</span>
            <Button
              variant="danger"
              size="sm"
              disabled={busy !== null}
              data-testid="confirm-delete-job"
              onClick={() => void act("delete", () => fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }), "Report deleted", onClose)}
            >
              {busy === "delete" ? "Deleting…" : "Confirm delete"}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" className="border-danger/40 text-danger hover:bg-danger/10" onClick={() => setConfirmDelete(true)} data-testid="delete-job">
            Delete report
          </Button>
        )}
      </PanelSection>
    </SidePanel>
  );
}

function NewReportPanel({ reportType, onClose }: { reportType: string; onClose: () => void }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    void fetch("/api/catalog")
      .then((r) => r.json())
      .then((b) => setName(b.success ? (b.data as Array<{ id: string; name: string }>).find((r) => r.id === reportType)?.name ?? reportType : reportType));
  }, [reportType]);
  return (
    <SidePanel testId="report-panel" title={name ?? "Add report"} subtitle="New report" onClose={onClose} wide>
      {name ? <JobForm mode="create" reportType={reportType} reportName={name} onDone={onClose} bare /> : <Skeleton className="h-96" />}
    </SidePanel>
  );
}

type EditorData = PolicyEditorProps & { title: string; typeName: string };

function AutomationPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<EditorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      fetch(`/api/automations/${encodeURIComponent(id)}/editor`)
        .then((r) => r.json())
        .then((b) => (b.success ? setData(b.data) : setError(b.error?.message ?? "Could not load the automation."))),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <SidePanel
      testId="automation-panel"
      title={data?.title ?? "Automation"}
      subtitle={data ? `Automation · ${data.typeName}` : undefined}
      onClose={onClose}
      wide
      footer={
        data ? (
          <PanelActions onCancel={onClose}>
            <Button type="submit" form="policy-form" variant="solid" disabled={busy} data-testid="policy-save">
              {busy ? "Saving…" : "Save"}
            </Button>
          </PanelActions>
        ) : undefined
      }
    >
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : data ? (
        <PolicyEditor {...data} formId="policy-form" onBusyChange={setBusy} onDeleted={onClose} onChanged={() => void load()} />
      ) : (
        <Skeleton className="h-96" />
      )}
    </SidePanel>
  );
}
