"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, CardContent, EmptyState, Skeleton } from "@/components/ui/primitives";
import { BarStatus, ModeTag, type BarTone } from "@/components/ui/bar-status";
import { InvestigationsTabs } from "./agents-client";
import { RelativeTime } from "@/components/ui/relative-time";
import { useToast } from "@/components/ui/toast";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { agentApi, type AgentProposal } from "./shared";

type ProposalRow = AgentProposal & { agentName: string | null; automationName: string; riskLevel: "low" | "medium" | "high" };

const RISK_TONE: Record<ProposalRow["riskLevel"], BarTone> = { low: "ok", medium: "warn", high: "danger" };
const RISK_LABEL: Record<ProposalRow["riskLevel"], string> = { low: "Small changes", medium: "Medium changes", high: "Big changes" };

/** /agents/proposals — automations suggested by investigations, approved or rejected by an admin. */
export function ProposalsClient() {
  const toast = useToast();
  const me = useCurrentUser();
  const [rows, setRows] = useState<ProposalRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(await agentApi<ProposalRow[]>("/api/agents/proposals"));
  }, []);
  useEffect(() => {
    void load().catch(() => setRows([]));
  }, [load]);

  async function decide(p: ProposalRow, decision: "approve" | "reject") {
    setBusy(p.id);
    try {
      await agentApi(`/api/agents/proposals/${p.id}`, { method: "POST", body: JSON.stringify({ decision }) });
      toast.push(
        decision === "approve" ? "Approved. An audit run of the new automation has started." : "Suggestion rejected",
        "success",
      );
      await load();
    } catch (e) {
      toast.push(e instanceof Error ? e.message : "Failed", "danger");
    } finally {
      setBusy(null);
    }
  }

  const isAdmin = me?.role === "admin";
  const pending = rows?.filter((r) => r.status === "pending") ?? [];
  const decided = rows?.filter((r) => r.status !== "pending") ?? [];

  return (
    <div className="space-y-5" data-testid="proposals-page">
      <p className="text-sm text-fg-muted">
        Investigations can suggest an automation when they find something it fixes. Approving creates the automation in
        Audit mode and runs a what-if plan; nothing changes in the tenant until an admin turns on Enforce.
      </p>
      <InvestigationsTabs value="proposals" pending={pending.length} />

      {!rows ? (
        <Skeleton className="h-32" />
      ) : rows.length === 0 ? (
        <EmptyState title="No suggestions" hint="Give an investigation the Suggest automations tool to let it propose fixes." />
      ) : (
        <div className="space-y-3">
          {[...pending, ...decided].map((p) => (
            <Card key={p.id} className={cn(p.status !== "pending" && "opacity-70")} data-testid={`proposal-${p.id}`}>
              <CardContent className="flex flex-wrap items-start gap-4 py-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg">{p.automationName}</span>
                    <BarStatus tone={RISK_TONE[p.riskLevel]} className="text-xs">{RISK_LABEL[p.riskLevel]}</BarStatus>
                    {p.status !== "pending" && <BarStatus tone={p.status === "approved" ? "ok" : "muted"} className="text-xs">{p.status === "approved" ? "Approved" : "Rejected"}</BarStatus>}
                  </div>
                  <p className="text-sm text-fg-2">{p.reason}</p>
                  <p className="text-[12px] text-fg-muted">
                    From <Link href={`/agents/${p.agentId}`} className="text-primary-press hover:underline">{p.agentName ?? "an investigation"}</Link>{" "}
                    · <RelativeTime iso={p.createdAt} />
                    {Object.keys(p.params).length > 0 && <> · <code className="font-mono">{JSON.stringify(p.params)}</code></>}
                    {p.decidedBy && <> · {p.status} by {p.decidedBy}</>}
                    {p.policyId && (
                      <>
                        {" · "}
                        <Link href={`?edit=automation:${encodeURIComponent(p.policyId)}`} className="text-primary-press hover:underline">Open automation</Link>
                      </>
                    )}
                  </p>
                </div>
                {p.status === "pending" && isAdmin && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void decide(p, "reject")}>
                      Reject
                    </Button>
                    <Button size="sm" variant="primary" disabled={busy !== null} onClick={() => void decide(p, "approve")} data-testid={`proposal-approve-${p.id}`}>
                      Approve in <ModeTag mode="audit" className="ml-1" />
                    </Button>
                  </div>
                )}
                {p.status === "pending" && !isAdmin && <span className="text-[12px] text-fg-muted">Waiting for an admin</span>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
