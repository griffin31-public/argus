"use client";

import { useEffect, useState } from "react";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { ModeTag } from "@/components/ui/bar-status";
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
  notifyOn: string;
  maxActions: number;
  groupId: string;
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
    notifyOn: d.notifyOn,
    maxActionsPerRun: d.maxActions,
    recipientGroupIds: d.groupId ? [d.groupId] : [],
  };
}

export function PolicyFields({
  automationType,
  paramSchema,
  recipientGroups,
  draft,
  onChange,
  hasCron = false,
}: {
  automationType: string;
  paramSchema: AutomationParamField[];
  recipientGroups: { id: string; name: string }[];
  draft: PolicyDraft;
  onChange: (next: PolicyDraft) => void;
  hasCron?: boolean;
}) {
  const set = (patch: Partial<PolicyDraft>) => onChange({ ...draft, ...patch });
  const setParam = (key: string, v: unknown) => onChange({ ...draft, params: { ...draft.params, [key]: v } });
  // Where a notification goes with no group picked: the default groups from Settings, same as reports.
  const [defaults, setDefaults] = useState<{ groupIds: string[]; emails: string[] }>({ groupIds: [], emails: [] });
  useEffect(() => {
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((b) => {
        if (!b.success) return;
        setDefaults({
          groupIds: Array.isArray(b.data.globalRecipientGroupIds) ? b.data.globalRecipientGroupIds : [],
          emails: Array.isArray(b.data.globalRecipients) ? b.data.globalRecipients : [],
        });
      })
      .catch(() => {});
  }, []);
  const defaultTargets = [
    ...defaults.groupIds.map((id) => recipientGroups.find((g) => g.id === id)?.name).filter((n): n is string => Boolean(n)),
    ...defaults.emails,
  ];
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
        <div>
          <Label htmlFor="policy-notify">Send the email</Label>
          <Select id="policy-notify" value={draft.notifyOn} onChange={(e) => set({ notifyOn: e.target.value })}>
            <option value="changes_only">Only when it finds or changes something</option>
            <option value="failures_only">Only when a run fails</option>
            <option value="always">After every run</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="policy-group">To</Label>
          <Select id="policy-group" value={draft.groupId} onChange={(e) => set({ groupId: e.target.value })}>
            <option value="">{defaultTargets.length > 0 ? `No group picked: goes to ${defaultTargets.join(", ")}` : "No group picked: goes to no one"}</option>
            {recipientGroups.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </Select>
        </div>
      </div>
    </>
  );
}

export function CreatePolicyDialog({
  item,
  recipientGroups,
  onClose,
  onCreate,
}: {
  item: CatalogAutomationItem;
  recipientGroups: { id: string; name: string }[];
  onClose: () => void;
  onCreate: (body: Record<string, unknown>) => void;
}) {
  const [draft, setDraft] = useState<PolicyDraft>({
    name: item.name,
    schedule: item.recommendedSchedule,
    notifyOn: "changes_only",
    maxActions: 25,
    groupId: "",
    params: item.defaultParams,
  });

  const ready = Boolean(draft.name.trim());
  const create = () =>
    onCreate({
      ...draftToBody(draft),
      description: item.description,
      automationType: item.id,
      mode: "audit",
      tags: item.tags.slice(0, 5),
    });

  return (
    <SidePanel
      testId="new-policy-panel"
      title={item.name}
      subtitle="New automation"
      onClose={onClose}
      wide
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form="new-policy-form" variant="solid" disabled={!ready} data-testid="new-policy-create">
            Create automation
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
          if (ready) create();
        }}
      >
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-info/25 bg-info/8 px-3 py-2 text-xs text-fg-2">
          <ModeTag mode="audit" />
          Starts in Audit mode: it reports what it would change and changes nothing. Turn on Enforce from the automation when ready.
        </p>
        <PolicyFields
          automationType={item.id}
          paramSchema={item.paramSchema}
          recipientGroups={recipientGroups}
          draft={draft}
          onChange={setDraft}
        />
      </form>
    </SidePanel>
  );
}
