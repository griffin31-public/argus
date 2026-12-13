"use client";

import { useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { ModeTag } from "@/components/ui/bar-status";
import { CoveringAlerts, addToAlerts } from "@/components/alerts/covering-alerts";
import { useToast } from "@/components/ui/toast";
import type { AutomationCategory, AutomationParamField, AutomationRiskLevel } from "@/services/automations/types";
import type { PluginIconKey, RecommendedSchedule } from "@/services/reports/types";

export type CatalogAutomationItem = {
  id: string;
  version: string;
  name: string;
  category: AutomationCategory;
  riskLevel: AutomationRiskLevel;
  description: string;
  requiredPermissions: string[];
  recommendedSchedule: RecommendedSchedule;
  recommendedMode: "audit" | "enforce";
  service: string;
  icon: PluginIconKey;
  dataSource: "graph-v1" | "graph-beta";
  tags: string[];
  pairedReportId: string | null;
  paramSchema: AutomationParamField[];
  defaultParams: Record<string, unknown>;
};

export type AutomationIntegrationInfo = {
  configured: boolean;
  status: string;
  authMode: string | null;
  grantedScopes: string[];
  missingScopes: string[];
  tenantDisplayName: string | null;
  appDisplayName: string | null;
};

/** The automation catalog now lives in the unified /catalog, filtered to automations. */
export const AUTOMATION_CATALOG_HREF = "/catalog?type=automation";
export async function automationApi<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
  return body.data as T;
}

function ProvisionButton({
  automationType,
  field,
  value,
  onChange,
}: {
  automationType: string;
  field: AutomationParamField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!field.provision) return null;
  const { displayName } = field.provision;

  async function create() {
    setBusy(true);
    try {
      const g = await automationApi<{ id: string; displayName: string; created: boolean }>("/api/automations/provision", {
        method: "POST",
        body: JSON.stringify({ automationType, paramKey: field.key }),
      });
      const list = Array.isArray(value) ? (value as string[]) : [];
      onChange(field.type === "string_list" ? (list.includes(g.id) ? list : [...list, g.id]) : g.id);
      toast.push(`${g.created ? "Created" : "Using existing"} group "${g.displayName}"`, "success");
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" size="sm" variant="outline" className="mt-1.5" disabled={busy} onClick={() => void create()}>
      {busy ? "Creating…" : `Create group "${displayName}"`}
    </Button>
  );
}

function ParamInput({
  field,
  value,
  onChange,
}: {
  field: AutomationParamField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  if (field.type === "boolean") {
    return <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />;
  }
  if (field.type === "select") {
    return (
      <Select value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
        {(field.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </Select>
    );
  }
  if (field.type === "number") {
    return <Input type="number" value={String(value ?? "")} onChange={(e) => onChange(Number(e.target.value))} />;
  }
  if (field.type === "string_list") {
    return (
      <Input
        placeholder={field.placeholder ?? "comma separated"}
        value={Array.isArray(value) ? value.join(", ") : ""}
        onChange={(e) => onChange(e.target.value.split(",").map((s) => s.trim()).filter(Boolean))}
      />
    );
  }
  return <Input placeholder={field.placeholder} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
}

/** Editable policy settings shared by the "New policy" dialog and the edit page. */
export type PolicyDraft = {
  name: string;
  /** A schedule preset, "manual", or "cron" for a custom expression kept as-is. */
  schedule: string;
  maxActions: number;
  params: Record<string, unknown>;
};

export function draftToBody(d: PolicyDraft, cronExpression?: string | null): Record<string, unknown> {
  const schedule =
    d.schedule === "manual"
      ? { scheduleType: "manual", schedulePreset: null }
      : d.schedule === "cron"
        ? { scheduleType: "cron", schedulePreset: null, cronExpression }
        : { scheduleType: "preset", schedulePreset: d.schedule };
  return {
    name: d.name.trim(),
    params: d.params,
    ...schedule,
    maxActionsPerRun: d.maxActions,
  };
}

export function PolicyFields({
  automationType,
  paramSchema,
  policyId,
  draft,
  onChange,
  hasCron = false,
  alertIds,
  onAlertIdsChange,
}: {
  automationType: string;
  paramSchema: AutomationParamField[];
  /** The saved automation's id; undefined while creating one. */
  policyId?: string;
  draft: PolicyDraft;
  onChange: (next: PolicyDraft) => void;
  hasCron?: boolean;
  /** Alerts ticked while creating; the dialog adds the new automation to them. */
  alertIds?: string[];
  onAlertIdsChange?: (ids: string[]) => void;
}) {
  const set = (patch: Partial<PolicyDraft>) => onChange({ ...draft, ...patch });
  const setParam = (key: string, v: unknown) => onChange({ ...draft, params: { ...draft.params, [key]: v } });
  return (
    <>
      <div>
        <Label htmlFor="policy-name">Name</Label>
        <Input id="policy-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} data-testid="policy-name" />
      </div>
      {paramSchema.map((f) => (
        <div key={f.key}>
          <Label>
            {f.label}
            {f.required && <span className="text-danger"> *</span>}
          </Label>
          <ParamInput field={f} value={draft.params[f.key]} onChange={(v) => setParam(f.key, v)} />
          <ProvisionButton automationType={automationType} field={f} value={draft.params[f.key]} onChange={(v) => setParam(f.key, v)} />
          <p className="mt-1 text-[12px] text-fg-muted">{f.description}</p>
        </div>
      ))}
      <div className="flex flex-col gap-3">
        <div>
          <Label htmlFor="policy-schedule">Schedule</Label>
          <Select id="policy-schedule" value={draft.schedule} onChange={(e) => set({ schedule: e.target.value })}>
            <option value="manual">Manual only</option>
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="business_days">Business days</option>
            {hasCron && <option value="cron">Custom (cron)</option>}
          </Select>
        </div>
        <div>
          <Label htmlFor="policy-max-actions">Max changes per run</Label>
          <Input id="policy-max-actions" type="number" min={1} max={500} value={draft.maxActions} onChange={(e) => set({ maxActions: Number(e.target.value) })} className="w-32" />
          <p className="mt-1 text-[12px] text-fg-muted">A safety limit: an Enforce run that would change more than this stops without changing anything.</p>
        </div>
      </div>
      <CoveringAlerts key={policyId ?? "new"} kind="automation" id={policyId} picked={alertIds} onPickedChange={onAlertIdsChange} />
    </>
  );
}

export function CreatePolicyDialog({
  item,
  onClose,
  onCreate,
  onCreated,
}: {
  item: CatalogAutomationItem;
  onClose: () => void;
  /** POSTs the automation; returns its id, or null when that failed (the caller says why). */
  onCreate: (body: Record<string, unknown>) => Promise<string | null>;
  /** It exists now (and is in its alerts, or the error was shown): close and refresh. */
  onCreated: () => void;
}) {
  const [draft, setDraft] = useState<PolicyDraft>({
    name: item.name,
    schedule: item.recommendedSchedule,
    maxActions: 25,
    params: item.defaultParams,
  });

  const [alertIds, setAlertIds] = useState<string[]>([]);
  // Set when it was created but adding it to an alert failed: the panel stays on the saved one.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ready = Boolean(draft.name.trim()) && !busy;
  async function create() {
    if (createdId) return onCreated();
    setBusy(true);
    setError(null);
    const id = await onCreate({
      ...draftToBody(draft),
      description: item.description,
      automationType: item.id,
      mode: "audit",
      tags: item.tags.slice(0, 5),
    });
    const alertErr = id ? await addToAlerts("automation", id, alertIds) : null;
    setBusy(false);
    if (!id) return;
    if (alertErr) {
      setCreatedId(id);
      setError(alertErr);
      return;
    }
    onCreated();
  }

  return (
    <SidePanel
      testId="new-policy-panel"
      title={item.name}
      subtitle="New automation"
      onClose={createdId ? onCreated : onClose}
      wide
      footer={
        <PanelActions onCancel={createdId ? onCreated : onClose}>
          <Button type="submit" form="new-policy-form" variant="solid" disabled={!ready} data-testid="new-policy-create">
            {createdId ? "Done" : "Create automation"}
          </Button>
        </PanelActions>
      }
    >
      <form
        id="new-policy-form"
        className="space-y-4"
        aria-label="New automation"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void create();
        }}
      >
        {error && (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger" data-testid="new-policy-error">
            {error}
          </p>
        )}
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-info/25 bg-info/8 px-3 py-2 text-xs text-fg-2">
          <ModeTag mode="audit" />
          Starts in Audit mode: it reports what it would change and changes nothing. Turn on Enforce from the automation when ready.
        </p>
        <PolicyFields
          automationType={item.id}
          paramSchema={item.paramSchema}
          policyId={createdId ?? undefined}
          draft={draft}
          onChange={setDraft}
          alertIds={alertIds}
          onAlertIdsChange={setAlertIds}
        />
      </form>
    </SidePanel>
  );
}
