"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { RunStatus, SeverityBadge, SeverityCounts, sortFindings, type AgentFinding, type AgentProposal, type AgentRun } from "./shared";

function FindingCard({ f, i }: { f: AgentFinding; i: number }) {
  return (
    <div className="space-y-2 px-5 py-4" data-testid={`finding-${i}`}>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        <span className="text-sm font-semibold text-fg">{f.title}</span>
      </div>
      {f.detail && <p className="text-xs leading-relaxed text-fg-muted">{f.detail}</p>}
      {f.evidence.length > 0 && (
        <div>
          <p className="text-xs font-medium text-fg-2">Evidence</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-fg">
            {f.evidence.map((e, k) => (
              <li key={k}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {f.affected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {f.affected.slice(0, 20).map((a, k) => (
            <span key={k} className="rounded-md border border-border-subtle bg-surface-2/60 px-1.5 py-0.5 font-mono text-[11px] text-fg-muted">
              {a}
            </span>
          ))}
          {f.affected.length > 20 && <span className="text-[11px] text-fg-muted">+{f.affected.length - 20} more</span>}
        </div>
      )}
      {f.recommendation && (
        <p className="text-xs text-fg">
          <span className="font-semibold">Recommendation: </span>
          {f.recommendation}
        </p>
      )}
    </div>
  );
}

const PROPOSAL_TONE: Record<AgentProposal["status"], BarTone> = { pending: "warn", approved: "ok", rejected: "muted" };
const PROPOSAL_LABEL: Record<AgentProposal["status"], string> = { pending: "Waiting for review", approved: "Approved", rejected: "Rejected" };

/** One investigation run: summary, findings by severity, suggested changes and every tool call. */
export function RunView({ run, proposals }: { run: AgentRun; proposals: AgentProposal[] }) {
  const [showSteps, setShowSteps] = useState(false);
  const findings = sortFindings(run.findings);
  return (
    <div className="space-y-4" data-testid="agent-run">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Result</CardTitle>
            <RunStatus status={run.status} />
            {run.status === "success" && <SeverityCounts findings={run.findings} />}
          </div>
          <span className="text-[12px] text-fg-muted">
            {new Date(run.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            {run.model ? ` · ${run.model}` : ""}
          </span>
        </CardHeader>
        <CardContent className="space-y-2">
          {run.status === "running" ? (
            <p className="text-sm text-fg-muted">The agent is working. This page updates on its own.</p>
          ) : run.errorMessage && run.status !== "success" ? (
            <p className="text-sm text-danger" data-testid="agent-run-error">{run.errorMessage}</p>
          ) : (
            <p className="text-sm leading-relaxed text-fg" data-testid="agent-run-summary">{run.summary}</p>
          )}
          <p className="text-[12px] text-fg-muted/70">
            {run.steps.length} tool call{run.steps.length === 1 ? "" : "s"} · {(run.inputTokens + run.outputTokens).toLocaleString()} tokens
            {run.emailSent ? " · emailed" : ""} · AI findings can be wrong, so check them before acting.
          </p>
        </CardContent>
      </Card>

      {findings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Findings ({findings.length})</CardTitle>
          </CardHeader>
          <div className="divide-y divide-border-subtle">
            {findings.map((f, i) => (
              <FindingCard key={i} f={f} i={i} />
            ))}
          </div>
        </Card>
      )}

      {proposals.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Suggested changes</CardTitle>
            <Link href="/agents/proposals" className="text-[12px] font-medium text-primary-press hover:underline">
              Review suggestions →
            </Link>
          </CardHeader>
          <CardContent className="space-y-2">
            {proposals.map((p) => (
              <div key={p.id} className="text-xs">
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span className="font-mono text-fg">{p.automationType}</span>
                  <BarStatus tone={PROPOSAL_TONE[p.status]} className="text-xs">{PROPOSAL_LABEL[p.status]}</BarStatus>
                </span>
                <p className="mt-0.5 text-fg-muted">{p.reason}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {run.steps.length > 0 && (
        <Card>
          <button
            type="button"
            onClick={() => setShowSteps((s) => !s)}
            className="flex w-full items-center justify-between px-5 py-4 text-left"
            data-testid="agent-steps-toggle"
          >
            <span className="flex items-center gap-2">
              <span className={`text-fg-muted transition-transform ${showSteps ? "rotate-90" : ""}`}>›</span>
              <span className="text-sm font-semibold text-fg">How the agent got there</span>
            </span>
            <span className="text-[12px] text-fg-muted">{run.steps.length} steps</span>
          </button>
          {showSteps && (
            <ol className="divide-y divide-border-subtle border-t border-border-subtle">
              {run.steps.map((s, i) => (
                <li key={i} className="space-y-1 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-fg-muted">{i + 1}.</span>
                    <span className="font-mono font-semibold text-fg">{s.tool}</span>
                    <span className={s.ok ? "text-success" : "text-danger"}>{s.ok ? "ok" : "failed"}</span>
                    <span className="text-fg-muted/70">{s.ms} ms</span>
                  </div>
                  {Object.keys(s.input).length > 0 && (
                    <code className="block break-all font-mono text-[12px] text-fg-muted">{JSON.stringify(s.input)}</code>
                  )}
                  <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface-2/60 p-2 font-mono text-[11px] text-fg-muted">
                    {s.output}
                  </pre>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}
    </div>
  );
}
