"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, CardContent, Select } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { automationApi, draftToBody, PolicyFields, type PolicyDraft } from "@/components/automations-client";
import type { AutomationParamField } from "@/services/automations/types";
import { MODE_HINT } from "@/lib/work-items";
import { cn } from "@/lib/utils";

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
  /** Inside the side panel: close it instead of going to the dashboard after Delete. */
  onDeleted?: () => void;
  /** Inside the side panel: reload the panel's data after a change (router.refresh() doesn't reach it). */
  onChanged?: () => void;
}

/** Edit one automation: settings, mode, run, pause, delete. */
export function PolicyEditor({ policy, initial, paramSchema, recipientGroups, auditedSinceChange, lastRun, onDeleted, onChanged }: PolicyEditorProps) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmRun, setConfirmRun] = useState(false);
  const base = `/api/automations/${encodeURIComponent(policy.id)}`;

  async function act(key: string, fn: () => Promise<unknown>, done: string, after?: () => void) {
    setBusy(key);
    try {
      const res = (await fn()) as { notice?: string } | undefined;
      toast.push(res?.notice ?? done, "success");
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className={cn("font-medium", policy.mode === "enforce" ? "text-warning" : "text-info")}>
          ● {policy.mode === "enforce" ? "Enforce" : "Audit"}
        </span>
        {policy.status === "disabled" && <span className="text-fg-muted">· Paused</span>}
        {lastRun ? (
          <Link href={lastRun.href} className="text-primary hover:underline" data-testid="policy-last-run">
            Last run: {lastRun.label} →
          </Link>
        ) : (
          <span className="text-fg-muted">Never run</span>
        )}
      </div>

      <Card>
        <CardContent className="space-y-4">
          <PolicyFields
            automationType={policy.automationType}
            paramSchema={paramSchema}
            recipientGroups={recipientGroups}
            draft={draft}
            onChange={setDraft}
            hasCron={policy.cronExpression !== null}
          />
          <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-4">
            <Button
              disabled={busy !== null || !draft.name.trim()}
              onClick={() => act("save", () => put(draftToBody(draft, policy.cronExpression)), "Saved")}
              data-testid="policy-save"
            >
              {busy === "save" ? "Saving…" : "Save"}
            </Button>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                act("audit", () => automationApi(`${base}/run`, { method: "POST", body: JSON.stringify({ mode: "audit" }) }), "Audit finished")
              }
            >
              {busy === "audit" ? "Running…" : "Run audit now"}
            </Button>
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() =>
                act("toggle", () => put({ status: policy.status === "active" ? "disabled" : "active" }), policy.status === "active" ? "Paused" : "Resumed")
              }
            >
              {policy.status === "active" ? "Pause" : "Resume"}
            </Button>
            <Button
              variant="ghost"
              className="ml-auto text-danger"
              disabled={busy !== null}
              onClick={() => act("delete", () => automationApi(base, { method: "DELETE" }), "Deleted", () => (onDeleted ? onDeleted() : router.push("/jobs")))}
            >
              Delete
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <h2 className="text-sm font-semibold text-fg">
            <label htmlFor="policy-mode">Mode</label>
          </h2>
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
            <option value="audit" data-testid="policy-mode-audit">Audit: only report</option>
            <option
              value="enforce"
              disabled={policy.mode !== "enforce" && !auditedSinceChange}
              data-testid="policy-mode-enforce"
            >
              Enforce: make changes
            </option>
          </Select>
          <p className="text-xs text-fg-muted">{MODE_HINT[policy.mode]}</p>
          {policy.mode === "audit" && !auditedSinceChange && (
            <p className="text-xs text-fg-muted">Run an audit first. Then you can enforce.</p>
          )}
          {policy.mode === "enforce" && !confirmRun && (
            <Button variant="outline" disabled={busy !== null} onClick={() => setConfirmRun(true)} data-testid="policy-run-enforce">
              {busy === "enforce" ? "Running…" : "Run enforce now"}
            </Button>
          )}
          {confirmRun && (
            <div className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
              <p>This run changes your tenant now.</p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirmRun(false);
                    void act("enforce", () => automationApi(`${base}/run`, { method: "POST", body: JSON.stringify({ mode: "enforce" }) }), "Enforce run finished");
                  }}
                  data-testid="policy-run-enforce-confirm"
                >
                  Run enforce
                </Button>
                <Button variant="ghost" onClick={() => setConfirmRun(false)}>Cancel</Button>
              </div>
            </div>
          )}
          {confirming && (
            <div className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
              <p>Enforce changes your tenant on every run.</p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirming(false);
                    void act("mode", () => put({ mode: "enforce", confirmEnforce: true }), "Enforce is on");
                  }}
                >
                  Turn on Enforce
                </Button>
                <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
