"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Input, Select, Label, Skeleton } from "@/components/ui/primitives";
import { GraphConsent } from "@/components/graph-consent";
import { CoveringAlerts, addToAlerts } from "@/components/alerts/covering-alerts";
import { PRESET_KEYS, resolveScheduleCron, describeSchedule } from "@/lib/schedule";
import { nextRuns, formatInZone } from "@/lib/cron";

type ConditionMode = "always" | "count_gt" | "count_changed" | "anomaly" | "new_items" | "metric_delta";
type DeltaDirection = "drop" | "rise" | "either";
type ScheduleType = "preset" | "cron";


export interface JobFormValues {
  name: string;
  description: string;
  reportType: string;
  scheduleType: ScheduleType;
  schedulePreset: string;
  cronExpression: string;
  conditionMode: ConditionMode;
  threshold: string;
  metric: string;
  direction: DeltaDirection;
  delta: string;
  dormantDays: string; // report param (License Reclamation): inactivity threshold
  tags: string; // comma-separated in the UI
  status: "active" | "disabled";
  deliveryMode: "email" | "none";
}

const DEFAULTS: JobFormValues = {
  name: "",
  description: "",
  reportType: "",
  scheduleType: "preset",
  schedulePreset: "daily",
  cronExpression: "0 8 * * *",
  conditionMode: "always",
  threshold: "5",
  metric: "count",
  direction: "drop",
  delta: "5",
  dormantDays: "30",
  tags: "",
  status: "active",
  deliveryMode: "email",
};

interface JobFormProps {
  /** Edit/clone source job id to prefill from (GET /api/jobs/:id). */
  sourceJobId?: string;
  /** Edit target id (PUT). Omit for create/clone. */
  jobId?: string;
  /** Locked report type for create-from-catalog. */
  reportType?: string;
  /** Display name for the report (placeholder and fallback name). */
  reportName?: string;
  /** Message shown on load (e.g. why a just-created job was saved paused). */
  notice?: string;
  /** Append " (copy)" to the prefilled name (clone flow). */
  cloneName?: boolean;
  /**
   * The form's id. The side panel's footer (`PanelActions`) holds the buttons, so its
   * Save button submits with `form={formId}`.
   */
  formId: string;
  /** Saving started or ended, so the footer can disable its buttons. */
  onBusyChange?: (busy: boolean) => void;
  /** Called after a save. */
  onDone: () => void;
}

function safeNextRuns(cron: string | null, tz: string): Date[] {
  if (!cron) return [];
  try {
    return nextRuns(cron, 5, new Date(), tz);
  } catch {
    return [];
  }
}

export function JobForm({ sourceJobId, jobId, reportType, reportName, cloneName, notice, formId, onBusyChange, onDone }: JobFormProps) {
  const router = useRouter();
  const [v, setV] = useState<JobFormValues>({
    ...DEFAULTS,
    reportType: reportType ?? "",
    name: reportName ?? "",
  });
  const [permsByReport, setPermsByReport] = useState<Record<string, string[]>>({});
  const [permStatus, setPermStatus] = useState<string>("unknown");
  const [showPerms, setShowPerms] = useState(false);
  const [tz, setTz] = useState("UTC");
  const [loading, setLoading] = useState(Boolean(sourceJobId));
  const [busy, setBusyState] = useState(false);
  const [err, setErr] = useState<string | null>(notice ?? null);
  // Alerts ticked before the report exists; added to them right after it's created.
  const [alertIds, setAlertIds] = useState<string[]>([]);
  // Set when it was created but adding it to an alert failed: the panel stays on the saved report.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const savedId = jobId ?? createdId ?? undefined;
  const setBusy = useCallback(
    (b: boolean) => {
      setBusyState(b);
      onBusyChange?.(b);
    },
    [onBusyChange],
  );

  const set = useCallback(
    <K extends keyof JobFormValues>(key: K, value: JobFormValues[K]) =>
      setV((prev) => ({ ...prev, [key]: value })),
    [],
  );

  // Permission status — used to hide the permissions panel when everything is already granted.
  useEffect(() => {
    void fetch("/api/settings/permissions")
      .then((r) => r.json())
      .then((b) => b.success && setPermStatus(b.data.status));
  }, []);

  // Load catalog metadata so we can show the report's required Graph permissions.
  useEffect(() => {
    void fetch("/api/catalog")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        const map: Record<string, string[]> = {};
        for (const r of b.data) map[r.id] = r.requiredPermissions ?? [];
        setPermsByReport(map);
      });
  }, []);

  // Configured timezone.
  useEffect(() => {
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((b) => b.success && setTz(b.data.timezone ?? "UTC"));
  }, []);

  // Prefill from a source job (edit or clone).
  useEffect(() => {
    if (!sourceJobId) return;
    let active = true;
    void fetch(`/api/jobs/${sourceJobId}`)
      .then((r) => r.json())
      .then((b) => {
        if (!active || !b.success) return;
        const j = b.data;
        setV({
          name: cloneName ? `${j.name} (copy)` : j.name,
          description: j.description ?? "",
          reportType: j.reportType,
          scheduleType: j.scheduleType,
          schedulePreset: j.schedulePreset ?? "daily",
          cronExpression: j.cronExpression ?? "0 8 * * *",
          conditionMode: j.conditionalRules?.mode ?? "always",
          threshold: String(j.conditionalRules?.threshold ?? 5),
          metric: j.conditionalRules?.metric ?? "count",
          direction: j.conditionalRules?.direction ?? "drop",
          delta: String(j.conditionalRules?.delta ?? 5),
          dormantDays: String(j.params?.dormantDays ?? 30),
          tags: (j.tags ?? []).join(", "),
          status: j.status ?? "active",
          deliveryMode: j.deliveryMode ?? "email",
        });
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [sourceJobId, cloneName]);

  const cron = useMemo(
    () => resolveScheduleCron(v.scheduleType, v.schedulePreset, v.cronExpression),
    [v.scheduleType, v.schedulePreset, v.cronExpression],
  );
  const runs = useMemo(() => safeNextRuns(cron, tz), [cron, tz]);

  const requiredPermissions = permsByReport[v.reportType] ?? [];


  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    const body = {
      name: v.name.trim() || reportName || v.reportType,
      description: v.description.trim(),
      reportType: v.reportType,
      scheduleType: v.scheduleType,
      schedulePreset: v.scheduleType === "preset" ? v.schedulePreset : null,
      cronExpression: v.scheduleType === "cron" ? v.cronExpression.trim() : null,
      conditionalRules:
        v.conditionMode === "count_gt"
          ? { mode: v.conditionMode, threshold: Number(v.threshold) || 0 }
          : v.conditionMode === "metric_delta"
            ? {
                mode: v.conditionMode,
                metric: v.metric.trim() || "count",
                direction: v.direction,
                delta: Number(v.delta) > 0 ? Number(v.delta) : 1,
              }
            : { mode: v.conditionMode },
      // Report-specific params. License Reclamation reads params.dormantDays.
      params:
        v.reportType === "dormant-licensed-users"
          ? { dormantDays: Number(v.dormantDays) > 0 ? Number(v.dormantDays) : 30 }
          : {},
      tags: v.tags.split(",").map((s) => s.trim()).filter(Boolean),
      status: v.status,
      deliveryMode: v.deliveryMode,
    };
    try {
      const res = await fetch(savedId ? `/api/jobs/${savedId}` : "/api/jobs", {
        method: savedId ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.success) {
        const alertErr = savedId ? null : await addToAlerts("report", json.data.id as string, alertIds);
        setBusy(false);
        if (alertErr) {
          setCreatedId(json.data.id as string);
          setErr(alertErr);
          return;
        }
        onDone();
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Failed to save job");
        setBusy(false);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  // "Counts as found when" is one dropdown: every send rule, plus "Never" (compute-only delivery).
  const sendValue =
    v.deliveryMode === "none"
      ? "never"
      : v.conditionMode === "count_gt" && Number(v.threshold) === 0
        ? "found"
        : v.conditionMode;
  function setSend(value: string) {
    setV((prev) =>
      value === "never"
        ? { ...prev, deliveryMode: "none" }
        : value === "found"
          ? { ...prev, deliveryMode: "email", conditionMode: "count_gt", threshold: "0" }
          : { ...prev, deliveryMode: "email", conditionMode: value as ConditionMode, ...(value === "count_gt" && prev.threshold === "0" ? { threshold: "5" } : {}) },
    );
  }

  if (loading) return <Skeleton className="h-[640px]" />;

  const body = (
    <>
        {err && (
          <p className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger" data-testid="job-error" role="alert">
            {err}
          </p>
        )}
        <div>
          <Label>Name</Label>
          <Input value={v.name} onChange={(e) => set("name", e.target.value)} placeholder={reportName ?? "Report name"} data-testid="job-name" />
        </div>

        {requiredPermissions.length > 0 && (
          permStatus === "ok" && !showPerms ? (
            <p className="text-[12px] text-fg-muted" data-testid="permissions-ok-line">
              ✓ Microsoft Graph permissions for this report are granted.{" "}
              <button type="button" onClick={() => setShowPerms(true)} className="underline underline-offset-2 hover:text-fg">Show</button>
            </p>
          ) : (
            <div className="rounded-lg border border-info/25 bg-info/5 p-3.5" data-testid="required-permissions">
              <p className="text-xs font-semibold text-fg">Microsoft Graph permissions for this report</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {requiredPermissions.map((perm) => (
                  <span key={perm} className="rounded-md border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[11px] text-fg">{perm}</span>
                ))}
                <span className="rounded-md border border-warning/40 bg-warning/10 px-2 py-0.5 font-mono text-[11px] text-warning">Mail.Send</span>
              </div>
              <GraphConsent variant="compact" reportScopes={requiredPermissions} />
            </div>
          )
        )}

        {/* How often */}
        <div>
          <Label>How often</Label>
          <Select
            value={v.scheduleType === "cron" ? "custom" : v.schedulePreset}
            onChange={(e) =>
              setV((prev) => (e.target.value === "custom" ? { ...prev, scheduleType: "cron" } : { ...prev, scheduleType: "preset", schedulePreset: e.target.value }))
            }
            data-testid="job-preset"
          >
            {PRESET_KEYS.map((key) => (
              <option key={key} value={key}>{describeSchedule("preset", key, "")}</option>
            ))}
            <option value="custom">Custom (cron expression)</option>
          </Select>
          {v.scheduleType === "cron" && (
            <Input
              className="mt-2 font-mono text-xs"
              value={v.cronExpression}
              onChange={(e) => set("cronExpression", e.target.value)}
              placeholder="0 8 * * 1-5"
              aria-label="Cron expression"
              data-testid="job-cron"
            />
          )}
          <p className="mt-1 text-[12px] text-fg-muted" data-testid="schedule-summary">
            {runs.length > 0 ? `Next: ${runs.slice(0, 2).map((d) => formatInZone(d, tz)).join(" · ")} (${tz})` : "No upcoming runs: check the schedule."}
          </p>
        </div>

        {/* Counts as found when: the job's own rule; alerts decide who gets email (DESIGN.md → Alerts). */}
        <div>
          <Label>Counts as found when</Label>
          <Select value={sendValue} onChange={(e) => setSend(e.target.value)} data-testid="job-condition">
            <option value="always">Always (every run counts)</option>
            <option value="found">Something is found</option>
            <option value="count_gt">More than a number is found</option>
            <option value="count_changed">The count changed since last run</option>
            <option value="new_items">New items appear</option>
            <option value="anomaly">Something unusual is detected</option>
            <option value="metric_delta">A number rises or drops</option>
            <option value="never">Never (keep history only)</option>
          </Select>
          <p className="mt-1 text-[12px] text-fg-muted">Alerts set to &apos;Only when something is found&apos; email when this is true.</p>
          {sendValue === "count_gt" && (
            <div className="mt-2 w-40">
              <Label>More than</Label>
              <Input type="number" min={0} value={v.threshold} onChange={(e) => set("threshold", e.target.value)} data-testid="job-threshold" />
            </div>
          )}
          {sendValue === "metric_delta" && (
            <div className="mt-2 space-y-3">
              <div>
                <Label>Number</Label>
                <Input value={v.metric} onChange={(e) => set("metric", e.target.value)} placeholder="count" data-testid="job-metric" />
              </div>
              <div>
                <Label>When it</Label>
                <Select value={v.direction} onChange={(e) => set("direction", e.target.value as DeltaDirection)} data-testid="job-direction">
                  <option value="drop">Drops by at least</option>
                  <option value="rise">Rises by at least</option>
                  <option value="either">Moves by at least</option>
                </Select>
              </div>
              <div>
                <Label>Amount</Label>
                <Input type="number" min={0.01} step="any" value={v.delta} onChange={(e) => set("delta", e.target.value)} data-testid="job-delta" />
              </div>
            </div>
          )}
        </div>

        {v.reportType === "dormant-licensed-users" && (
          <div>
            <Label>Days without sign-in</Label>
            <Input type="number" min={1} value={v.dormantDays} onChange={(e) => set("dormantDays", e.target.value)} data-testid="job-dormant-days" className="w-32" />
          </div>
        )}

        <CoveringAlerts key={savedId ?? "new"} kind="report" id={savedId} picked={alertIds} onPickedChange={setAlertIds} />

    </>
  );

  return (
    <form id={formId} onSubmit={submit} className="space-y-5" noValidate>
      {body}
    </form>
  );
}
