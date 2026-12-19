"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { JobForm } from "@/components/job-form";
import { PolicyEditor, type PolicyEditorProps } from "@/components/automations/policy-editor";
import { Button, LinkButton, Skeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { isSnoozed } from "@/lib/snooze";
import { Notice } from "@/components/ui/notice";
import { draftIdOf } from "@/lib/catalog-drafts";

/**
 * Opens the edit side panel from the address, on any page:
 *   ?edit=job:<id>          edit a report
 *   ?edit=automation:<id>   edit an automation
 *   ?new=report:<type>      add a report from the catalog (`report:draft:<id>` runs a draft)
 *   ?new=clone:<id>         add a copy of a report
 * Closing removes the parameter. Links just point at `?edit=…` (WorkItem.manageHref).
 */
export function EditPanelHost() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Split on the first ":" only: a draft's report id is itself `draft:<id>`.
  const raw = params.get("edit") ?? params.get("new") ?? "";
  const cut = raw.indexOf(":");
  const kind = cut < 0 ? raw : raw.slice(0, cut);
  const id = cut < 0 ? "" : raw.slice(cut + 1);
  const isNew = params.has("new");

  function close() {
    const next = new URLSearchParams(params.toString());
    next.delete("edit");
    next.delete("new");
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    router.refresh();
  }

  if (!id) return null;
  if (kind === "job") return <ReportPanel key={id} jobId={id} onClose={close} />;
  if (kind === "report" && isNew) return <NewReportPanel key={id} reportType={id} onClose={close} />;
  if (kind === "clone" && isNew) return <CloneReportPanel key={id} sourceId={id} onClose={close} />;
  if (kind === "automation") return <AutomationPanel key={id} id={id} onClose={close} />;
  return null;
}

interface JobMeta {
  name: string;
  reportType: string;
  status: "active" | "disabled";
  snoozedUntil: string | null;
  catalogMessage: string | null;
}

const REPORT_FORM_ID = "report-form";

/** The panel footer for a report form: Cancel, then the solid main action. */
function ReportFormActions({ busy, label, onCancel }: { busy: boolean; label: string; onCancel: () => void }) {
  return (
    <PanelActions onCancel={onCancel}>
      <Button type="submit" form={REPORT_FORM_ID} variant="solid" disabled={busy} data-testid="submit-job">
        {busy ? "Saving…" : label}
      </Button>
    </PanelActions>
  );
}

function ReportPanel({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const [saving, setSaving] = useState(false);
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
            catalogMessage: b.data.catalogMessage ?? null,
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
  // Its report was removed: running, sending or resuming it can only fail.
  const gone = Boolean(meta?.catalogMessage);

  return (
    <SidePanel
      testId="report-panel"
      title={meta?.name ?? "Edit report"}
      subtitle={meta ? `Report · ${meta.reportType}` : "Report"}
      onClose={onClose}
      wide
      footer={<ReportFormActions busy={saving} label="Save changes" onCancel={onClose} />}
    >
      {gone && (
        <Notice tone="warn" title="This job can't run" testId="job-report-removed">
          {meta?.catalogMessage}
        </Notice>
      )}
      <JobForm sourceJobId={jobId} jobId={jobId} formId={REPORT_FORM_ID} onBusyChange={setSaving} onDone={onClose} />

      {!gone && (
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
            <LinkButton href={`${pathname}?new=clone:${encodeURIComponent(jobId)}`} scroll={false} variant="outline" size="sm" data-testid="duplicate-job">
              Duplicate
            </LinkButton>
          </div>
        </PanelSection>
      )}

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
          <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)} data-testid="delete-job">
            Delete report
          </Button>
        )}
      </PanelSection>
    </SidePanel>
  );
}

/** Jobs that already run this report, so adding a second one is a choice, not an accident. */
function useJobsForReport(reportType: string | null): Array<{ id: string; name: string }> {
  const [jobs, setJobs] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!reportType) return;
    void fetch("/api/jobs")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        setJobs(
          (b.data as Array<{ id: string; name: string; reportType: string }>)
            .filter((j) => j.reportType === reportType)
            .map((j) => ({ id: j.id, name: j.name })),
        );
      })
      .catch(() => {});
  }, [reportType]);
  return jobs;
}

/** "Already in Jobs: …" at the top of an add panel, with a link to each existing job. */
function AlreadyInJobs({ jobs }: { jobs: Array<{ id: string; name: string }> }) {
  if (jobs.length === 0) return null;
  return (
    <Notice tone="warn" title="Already in Jobs" testId="report-already-in-jobs" className="mb-4">
      This report already runs as{" "}
      {jobs.map((j, i) => (
        <span key={j.id}>
          {i > 0 && ", "}
          <Link href={`/jobs?edit=job:${encodeURIComponent(j.id)}`} className="font-medium underline">
            {j.name}
          </Link>
        </span>
      ))}
      . Add another only if you want it on a different schedule or with other settings.
    </Notice>
  );
}

/** After a new report is saved: say so, with a way to open it in Jobs. */
function useAddedToast() {
  const toast = useToast();
  return (saved: { id: string; name: string }) =>
    toast.push(`Added "${saved.name}" to Jobs.`, "success", { label: "Open in Jobs", href: `/jobs?edit=job:${encodeURIComponent(saved.id)}` });
}

function NewReportPanel({ reportType, onClose }: { reportType: string; onClose: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const existing = useJobsForReport(reportType);
  const added = useAddedToast();
  useEffect(() => {
    const draftId = draftIdOf(reportType);
    if (draftId !== null) {
      // A draft is not in the catalog: take its title from the drafts list.
      void fetch("/api/catalog/drafts")
        .then((r) => r.json())
        .then((b) => {
          const d = b.success ? (b.data.drafts as Array<{ id: string; title?: string }>).find((x) => x.id === draftId) : undefined;
          setName(`Draft: ${d?.title ?? draftId}`);
        })
        .catch(() => setName(`Draft: ${draftId}`));
      return;
    }
    void fetch("/api/catalog")
      .then((r) => r.json())
      .then((b) => setName(b.success ? (b.data as Array<{ id: string; name: string }>).find((r) => r.id === reportType)?.name ?? reportType : reportType));
  }, [reportType]);
  return (
    <SidePanel
      testId="report-panel"
      title={name ?? "Add report"}
      subtitle="New report"
      onClose={onClose}
      wide
      footer={<ReportFormActions busy={saving || !name} label={existing.length > 0 ? "Add another" : "Add report"} onCancel={onClose} />}
    >
      <AlreadyInJobs jobs={existing} />
      {name ? (
        <JobForm
          reportType={reportType}
          reportName={name}
          formId={REPORT_FORM_ID}
          onBusyChange={setSaving}
          onDone={(saved) => {
            added(saved);
            onClose();
          }}
        />
      ) : (
        <Skeleton className="h-96" />
      )}
    </SidePanel>
  );
}

/** Duplicate: the report's settings with " (copy)" on the name, saved as a new report. */
function CloneReportPanel({ sourceId, onClose }: { sourceId: string; onClose: () => void }) {
  const [saving, setSaving] = useState(false);
  const added = useAddedToast();
  return (
    <SidePanel
      testId="report-panel"
      title="Duplicate report"
      subtitle="New report"
      onClose={onClose}
      wide
      footer={<ReportFormActions busy={saving} label="Add report" onCancel={onClose} />}
    >
      <JobForm
        sourceJobId={sourceId}
        cloneName
        formId={REPORT_FORM_ID}
        onBusyChange={setSaving}
        onDone={(saved) => {
          added(saved);
          onClose();
        }}
      />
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
