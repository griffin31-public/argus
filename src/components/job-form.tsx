"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Select,
  Label,
  Skeleton,
} from "@/components/ui/primitives";
import { GraphConsent } from "@/components/graph-consent";
import { GroupLookup } from "@/components/recipients/group-lookup";
import { PRESET_KEYS, resolveScheduleCron, describeSchedule } from "@/lib/schedule";
import { nextRuns, formatInZone } from "@/lib/cron";

type ConditionMode = "always" | "count_gt" | "count_changed" | "anomaly" | "new_items" | "metric_delta";
type DeltaDirection = "drop" | "rise" | "either";
type ScheduleType = "preset" | "cron";


export interface JobFormValues {
  name: string;
  description: string;
  reportType: string;
  recipients: string; // comma-separated in the UI
  recipientGroupIds: string[];
  scheduleType: ScheduleType;
  schedulePreset: string;
  cronExpression: string;
  conditionMode: ConditionMode;
  threshold: string;
  metric: string;
  direction: DeltaDirection;
  delta: string;
  dormantDays: string; // report param (License Reclamation): inactivity threshold
  templateId: string | null;
  tags: string; // comma-separated in the UI
  status: "active" | "disabled";
  deliveryMode: "email" | "none";
}

const DEFAULTS: JobFormValues = {
  name: "",
  description: "",
  reportType: "",
  recipients: "",
  recipientGroupIds: [],
  scheduleType: "preset",
  schedulePreset: "daily",
  cronExpression: "0 8 * * *",
  conditionMode: "always",
  threshold: "5",
  metric: "count",
  direction: "drop",
  delta: "5",
  dormantDays: "30",
  templateId: null,
  tags: "",
  status: "active",
  deliveryMode: "email",
};

interface JobFormProps {
  /** create → POST /api/jobs · edit → PUT /api/jobs/:id */
  mode: "create" | "edit";
  /** Edit/clone source job id to prefill from (GET /api/jobs/:id). */
  sourceJobId?: string;
  /** Edit target id (PUT). Omit for create/clone. */
  jobId?: string;
  /** Locked report type for create-from-catalog. */
  reportType?: string;
  /** Display name for the report (header). */
  reportName?: string;
  /** Selectable report types when not locked. */
  catalog?: { id: string; name: string }[];
  /** Message shown on load (e.g. why a just-created job was saved paused). */
  notice?: string;
  /** Initial overrides (e.g. from a quick-setup preset). Remount via `key` to apply. */
  initial?: Partial<JobFormValues>;
  /** Non-destructive preset patch (merges without wiping typed fields). */
  presetPatch?: Partial<JobFormValues>;
  presetSeq?: number;
  /** Append " (copy)" to the prefilled name (clone flow). */
  cloneName?: boolean;
  /** Inside the side panel: called after a save or Cancel instead of going to the dashboard. */
  onDone?: () => void;
  /** Inside the side panel: no card around the form (the panel has its own header). */
  bare?: boolean;
}

function safeNextRuns(cron: string | null, tz: string): Date[] {
  if (!cron) return [];
  try {
    return nextRuns(cron, 5, new Date(), tz);
  } catch {
    return [];
  }
}

export function JobForm({
  mode,
  sourceJobId,
  jobId,
  reportType,
  reportName,
  catalog,
  initial,
  presetPatch,
  presetSeq = 0,
  cloneName,
  notice,
  onDone,
  bare = false,
}: JobFormProps) {
  const router = useRouter();
  const [v, setV] = useState<JobFormValues>({
    ...DEFAULTS,
    reportType: reportType ?? catalog?.[0]?.id ?? "",
    name: reportName ?? "",
    ...initial,
  });
  const [permsByReport, setPermsByReport] = useState<Record<string, string[]>>({});
  const [permStatus, setPermStatus] = useState<string>("unknown");
  const [globalRecipients, setGlobalRecipients] = useState<string[]>([]);
  const [globalGroupIds, setGlobalGroupIds] = useState<string[]>([]);
  const [recipientGroups, setRecipientGroups] = useState<Array<{ id: string; name: string; memberCount: number; entraGroupId: string | null }>>([]);
  const [showPerms, setShowPerms] = useState(false);
  const [tz, setTz] = useState("UTC");
  const [loading, setLoading] = useState(Boolean(sourceJobId));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(notice ?? null);

  useEffect(() => {
    if (presetSeq > 0 && presetPatch) {
      setV((prev) => ({ ...prev, ...presetPatch }));
    }
  }, [presetSeq, presetPatch]);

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

  // Where a report with no group of its own goes (the executor's fallback), by name.
  const defaultTargets = [
    ...globalGroupIds.map((id) => recipientGroups.find((g) => g.id === id)?.name).filter((n): n is string => Boolean(n)),
    ...globalRecipients,
  ];

  // Configured timezone, global recipients, and recipient groups.
  useEffect(() => {
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        setTz(b.data.timezone ?? "UTC");
        setGlobalRecipients(Array.isArray(b.data.globalRecipients) ? b.data.globalRecipients : []);
        const groupIds: string[] = Array.isArray(b.data.globalRecipientGroupIds) ? b.data.globalRecipientGroupIds : [];
        setGlobalGroupIds(groupIds);
        // A new report starts with the default group picked, so who gets it is visible here.
        if (!sourceJobId && groupIds.length > 0) {
          setV((prev) => (prev.recipientGroupIds.length > 0 ? prev : { ...prev, recipientGroupIds: groupIds }));
        }
      });
    void fetch("/api/recipient-groups")
      .then((r) => r.json())
      .then((b) => b.success && setRecipientGroups(b.data));
  }, [sourceJobId]);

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
          recipients: (j.recipients ?? []).join(", "),
          recipientGroupIds: Array.isArray(j.recipientGroupIds) ? j.recipientGroupIds : [],
          scheduleType: j.scheduleType,
          schedulePreset: j.schedulePreset ?? "daily",
          cronExpression: j.cronExpression ?? "0 8 * * *",
          conditionMode: j.conditionalRules?.mode ?? "always",
          threshold: String(j.conditionalRules?.threshold ?? 5),
          metric: j.conditionalRules?.metric ?? "count",
          direction: j.conditionalRules?.direction ?? "drop",
          delta: String(j.conditionalRules?.delta ?? 5),
          dormantDays: String(j.params?.dormantDays ?? 30),
          templateId: j.templateId ?? null,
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


  async function submit() {
    setBusy(true);
    setErr(null);
    const recipients = v.recipients.split(",").map((s) => s.trim()).filter(Boolean);
    const body = {
      name: v.name.trim() || reportName || v.reportType,
      description: v.description.trim(),
      reportType: v.reportType,
      scheduleType: v.scheduleType,
      schedulePreset: v.scheduleType === "preset" ? v.schedulePreset : null,
      cronExpression: v.scheduleType === "cron" ? v.cronExpression.trim() : null,
      templateId: v.templateId,
      recipients,
      recipientGroupIds: v.recipientGroupIds,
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
      const res = await fetch(jobId ? `/api/jobs/${jobId}` : "/api/jobs", {
        method: jobId ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      const blockers = (json.data?.blockers ?? []) as Array<{ code: string; message: string }>;
      if (json.success && blockers.length > 0) {
        // H4: saved, but paused until it can deliver. Stay on the job so it can be fixed.
        set("status", "disabled");
        setErr(`Saved as paused — ${blockers[0].message}`);
        setBusy(false);
        // The edit page remounts this form, so pass the reason along by code (not free text).
        if (!jobId && json.data?.id && !onDone) router.replace(`/jobs/${json.data.id}/edit?paused=${blockers[0].code}`);
        if (onDone && !jobId && json.data?.id) {
          // Created inside the side panel: reopen it on the saved job, so the next Save edits it instead of creating another.
          const url = new URL(window.location.href);
          url.searchParams.delete("new");
          url.searchParams.set("edit", `job:${json.data.id}`);
          // The panel remounts on the new id, so carry the reason by code like the full-page path.
          url.searchParams.set("paused", blockers[0].code);
          router.replace(`${url.pathname}?${url.searchParams.toString()}`, { scroll: false });
        }
        if (onDone) router.refresh();
      } else if (json.success) {
        if (onDone) onDone();
        else router.push("/jobs");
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

  // "Send the email" is one dropdown: every send rule, plus "Never" (compute-only delivery).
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
  const legacyEmails = v.recipients.split(",").map((x) => x.trim()).filter(Boolean);

  if (loading) return <Skeleton className="h-[640px]" />;

  const body = (
    <>
        {/* Report type — locked when launched from catalog, selectable otherwise */}
        {catalog && !reportType ? (
          <div>
            <Label>Report</Label>
            <Select value={v.reportType} onChange={(e) => set("reportType", e.target.value)}>
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </div>
        ) : null}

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

        {/* Send to: pick from your groups */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <Label className="mb-0">Send to</Label>
            <Link href="/settings/recipients" className="text-[12px] font-medium text-primary hover:underline">Groups →</Link>
          </div>
          <div className="mt-1.5">
            <GroupLookup groups={recipientGroups} value={v.recipientGroupIds} onChange={(ids) => set("recipientGroupIds", ids)} />
          </div>
          {legacyEmails.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-fg-muted" data-testid="job-legacy-emails">
              Also sends to:
              {legacyEmails.map((e) => (
                <span key={e} className="inline-flex items-center gap-1 rounded-md border border-border-subtle px-2 py-0.5 text-fg">
                  {e}
                  <button type="button" aria-label={`Remove ${e}`} className="hover:text-danger" onClick={() => set("recipients", legacyEmails.filter((x) => x !== e).join(", "))}>×</button>
                </span>
              ))}
            </div>
          )}
          {v.recipientGroupIds.length === 0 && legacyEmails.length === 0 && (
            <p className="mt-1 text-[12px] text-fg-muted/70">
              {defaultTargets.length > 0
                ? `No group picked: goes to ${defaultTargets.join(", ")}.`
                : "Pick a group, or the report goes to no one."}
            </p>
          )}
        </div>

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

        {/* Send the email */}
        <div>
          <Label>Send the email</Label>
          <Select value={sendValue} onChange={(e) => setSend(e.target.value)} data-testid="job-condition">
            <option value="always">Every time</option>
            <option value="found">Only when something is found</option>
            <option value="count_gt">When more than a number is found</option>
            <option value="count_changed">When the count changed since last run</option>
            <option value="new_items">When new items appear</option>
            <option value="anomaly">When something unusual is detected</option>
            <option value="metric_delta">When a number rises or drops</option>
            <option value="never">Never (keep history only)</option>
          </Select>
          {sendValue === "count_gt" && (
            <div className="mt-2 w-40">
              <Label>More than</Label>
              <Input type="number" min={0} value={v.threshold} onChange={(e) => set("threshold", e.target.value)} data-testid="job-threshold" />
            </div>
          )}
          {sendValue === "metric_delta" && (
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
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


        {/* Actions */}
        {/* DESIGN.md: Cancel first, the main action last on the right. */}
        <div className="flex items-center justify-end gap-2 pt-1">
          {err && <span className="mr-auto text-xs text-danger" data-testid="job-error">{err}</span>}
          <Button variant="outline" onClick={() => (onDone ? onDone() : router.push("/jobs"))} disabled={busy}>Cancel</Button>
          <Button variant="solid" onClick={submit} disabled={busy} data-testid="submit-job">
            {busy ? "Saving…" : mode === "edit" ? "Save changes" : "Add report"}
          </Button>
        </div>
    </>
  );

  if (bare) return <div className="space-y-5">{body}</div>;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{mode === "edit" ? "Edit report" : "Set up report"}</CardTitle>
        {reportName && <span className="text-[11px] uppercase tracking-wider text-fg-muted/60">{reportName}</span>}
      </CardHeader>
      <CardContent className="space-y-5">{body}</CardContent>
    </Card>
  );
}
