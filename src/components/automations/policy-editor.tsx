"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Label, Select } from "@/components/ui/primitives";
import { PanelSection } from "@/components/ui/side-panel";
import { BarStatus, ModeTag } from "@/components/ui/bar-status";
import { useToast } from "@/components/ui/toast";
import { automationApi, draftToBody, PolicyFields, type PolicyDraft } from "@/components/automations-client";
import type { AutomationParamField } from "@/services/automations/types";
import { MODE_HINT } from "@/lib/work-items";

export interface PolicyEditorProps {
  policy: {
    id: string;
    automationType: string;
    mode: "audit" | "enforce";
    status: "active" | "disabled";
    cronExpression: string | null;
  };
  initial: PolicyDraft;
  paramSchema: AutomationParamField[];
  recipientGroups: { id: string; name: string }[];
  /** An audit of the current settings finished, so Enforce may be turned on. */
  auditedSinceChange: boolean;
  lastRun: { href: string; label: string } | null;
  /** Inside the side panel: close it instead of going to Jobs after Delete. */
  onDeleted?: () => void;
  /** Inside the side panel: reload the panel's data after a change (router.refresh() doesn't reach it). */
  onChanged?: () => void;
  /** The panel footer's Save button submits this form (`<Button form={formId} type="submit">`). */
  formId?: string;
  /** Tells the panel footer when a save or action is running, so it can disable its buttons. */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * Edit one automation inside the side panel: settings (saved by the panel's Save), then mode,
 * run, pause and the danger zone, which act at once. Enforce keeps its two safety steps: it
 * can only be picked after an audit of the current settings, and it asks before it turns on
 * or runs.
 */
export function PolicyEditor({
  policy,
  initial,
  paramSchema,
  recipientGroups,
  auditedSinceChange,
  lastRun,
  onDeleted,
  onChanged,
  formId = "policy-form",
  onBusyChange,
}: PolicyEditorProps) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const base = `/api/automations/${encodeURIComponent(policy.id)}`;

  useEffect(() => onBusyChange?.(busy !== null), [busy, onBusyChange]);

  async function act(key: string, fn: () => Promise<unknown>, done: string, after?: () => void) {
    setBusy(key);
    try {
      const res = (await fn()) as { notice?: string } | undefined;
      toast.push(res?.notice ?? done, key === "delete" ? "danger" : "success");
      if (after) after();
      else {
        router.refresh();
        onChanged?.();
      }
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "danger");
    } finally {
      setBusy(null);
    }
  }

  const put = (body: Record<string, unknown>) => automationApi(base, { method: "PUT", body: JSON.stringify(body) });
  const enforceLocked = policy.mode !== "enforce" && !auditedSinceChange;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="policy-meta">
        <ModeTag mode={policy.mode} testId="policy-mode-tag" />
        {policy.status === "disabled" && <BarStatus tone="muted">Paused</BarStatus>}
        {lastRun ? (
          <Link href={lastRun.href} className="text-primary-press hover:underline" data-testid="policy-last-run">
            Last run: {lastRun.label} →
          </Link>
        ) : (
          <span className="text-fg-muted">Never run</span>
        )}
      </div>


      <PanelSection title="Mode">
        <div className="space-y-2">
          <Label htmlFor="policy-mode" className="sr-only">Mode</Label>
          {/* While the Enforce confirm is open the select shows "enforce"; Cancel puts it back. */}
          <Select
            id="policy-mode"
            value={confirming ? "enforce" : policy.mode}
            disabled={busy !== null}
            onChange={(e) => {
              const m = e.target.value as "audit" | "enforce";
              if (m === policy.mode) return setConfirming(false);
              if (m === "enforce") return setConfirming(true);
              void act("mode", () => put({ mode: "audit" }), "Back in Audit mode");
            }}
            data-testid="policy-mode"
          >
            <option value="audit" data-testid="policy-mode-audit">Audit: list what it would change, change nothing</option>
            <option value="enforce" disabled={enforceLocked} data-testid="policy-mode-enforce">
              Enforce: make the changes
            </option>
          </Select>
          <p className="text-xs text-fg-muted">{MODE_HINT[policy.mode]}</p>
          {enforceLocked && (
            <p className="text-xs text-fg-muted" data-testid="policy-enforce-locked">
              Run an audit of these settings first. Then you can switch to Enforce.
            </p>
          )}
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-fg-muted">
            <ModeTag mode="audit" />
            <span aria-hidden>→</span>
            <ModeTag mode="enforce" />
            <span aria-hidden>→</span>
            <ModeTag mode="rollback" />
            <span className="ml-1">Every change can be rolled back from Activity.</span>
          </p>
        </div>
        {confirming && (
          <div className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="policy-enforce-confirm">
            <p>Enforce changes your tenant on every run.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setConfirming(false);
                  void act("mode", () => put({ mode: "enforce", confirmEnforce: true }), "Enforce is on");
                }}
              >
                Turn on Enforce
              </Button>
            </div>
          </div>
        )}
      </PanelSection>

      <form
        id={formId}
        className="space-y-4 border-t border-border-subtle pt-5"
        aria-label="Automation settings"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy !== null || !draft.name.trim()) return;
          void act("save", () => put(draftToBody(draft, policy.cronExpression)), "Saved");
        }}
      >
        <PolicyFields
          automationType={policy.automationType}
          paramSchema={paramSchema}
          recipientGroups={recipientGroups}
          draft={draft}
          onChange={setDraft}
          hasCron={policy.cronExpression !== null}
        />
      </form>
      <PanelSection title="Run" className="border-t border-border-subtle pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            data-testid="policy-run-audit"
            onClick={() => act("audit", () => automationApi(`${base}/run`, { method: "POST", body: JSON.stringify({ mode: "audit" }) }), "Audit finished")}
          >
            {busy === "audit" ? "Running…" : "Run audit now"}
          </Button>
          {policy.mode === "enforce" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null || confirmRun}
              onClick={() => setConfirmRun(true)}
              data-testid="policy-run-enforce"
            >
              {busy === "enforce" ? "Running…" : "Run enforce now"}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            data-testid="policy-toggle"
            onClick={() =>
              act("toggle", () => put({ status: policy.status === "active" ? "disabled" : "active" }), policy.status === "active" ? "Paused" : "Resumed")
            }
          >
            {policy.status === "active" ? "Pause" : "Resume"}
          </Button>
        </div>
        {confirmRun && (
          <div className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
            <p>This run changes your tenant now.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirmRun(false)}>Cancel</Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setConfirmRun(false);
                  void act("enforce", () => automationApi(`${base}/run`, { method: "POST", body: JSON.stringify({ mode: "enforce" }) }), "Enforce run finished");
                }}
                data-testid="policy-run-enforce-confirm"
              >
                Run enforce
              </Button>
            </div>
          </div>
        )}
      </PanelSection>

      <PanelSection title="Danger zone" className="border-t border-border-subtle pt-5">
        <p className="text-xs text-fg-muted">Removes the automation and its schedule. Run history stays in Activity.</p>
        {confirmDelete ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg-muted">Delete this automation?</span>
            <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busy !== null}
              data-testid="policy-delete-confirm"
              onClick={() => act("delete", () => automationApi(base, { method: "DELETE" }), "Automation deleted", () => (onDeleted ? onDeleted() : router.push("/jobs")))}
            >
              {busy === "delete" ? "Deleting…" : "Confirm delete"}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="danger" size="sm" disabled={busy !== null} onClick={() => setConfirmDelete(true)} data-testid="policy-delete">
            Delete automation
          </Button>
        )}
      </PanelSection>
    </>
  );
}
