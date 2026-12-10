"use client";

import { cn } from "@/lib/utils";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import type { Agent, AgentFinding, AgentProposal, AgentRun, AgentStep } from "@/db/schema";
import type { AgentRunSummary } from "@/db/dao/agents";
import type { AgentTemplate } from "@/services/agents/templates";

export type { Agent, AgentFinding, AgentProposal, AgentRun, AgentStep, AgentRunSummary, AgentTemplate };

export type AgentToolId = "run_report" | "graph_get" | "propose_automation";

export interface AgentListItem extends Agent {
  running: boolean;
  latestRun: AgentRunSummary | null;
}

export interface AgentsIndex {
  ai: { enabled: boolean; provider: string | null; model: string | null };
  modelConnections: { id: string; name: string; provider: string; model: string; status: string; baseUrl: string | null }[];
  defaultConnectionId: string | null;
  agents: AgentListItem[];
  pendingProposals: number;
  templates: AgentTemplate[];
  tools: Record<AgentToolId, { label: string; description: string }>;
  reports: { id: string; name: string; category: string }[];
}

export async function agentApi<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
  return body.data as T;
}

export const SEVERITIES: AgentFinding["severity"][] = ["critical", "high", "medium", "low", "info"];

/** DESIGN.md: a status is a 2px coloured bar plus a word, not a filled pill. */
export const SEVERITY_TONE: Record<AgentFinding["severity"], BarTone> = {
  critical: "danger",
  high: "danger",
  medium: "warn",
  low: "info",
  info: "muted",
};

const SEVERITY_LABEL: Record<AgentFinding["severity"], string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export function SeverityBadge({ severity, count }: { severity: AgentFinding["severity"]; count?: number }) {
  return (
    <BarStatus tone={SEVERITY_TONE[severity]} testId={`severity-${severity}`} className={cn(severity === "critical" && "font-semibold")}>
      {count !== undefined ? (
        <>
          <span className="font-mono">{count}</span> {SEVERITY_LABEL[severity].toLowerCase()}
        </>
      ) : (
        SEVERITY_LABEL[severity]
      )}
    </BarStatus>
  );
}

/** One status per severity that has findings, highest first; "Clear" when there are none. */
export function SeverityCounts({ findings }: { findings: AgentFinding[] }) {
  if (findings.length === 0) return <BarStatus tone="ok">Clear</BarStatus>;
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      {SEVERITIES.map((s) => {
        const n = findings.filter((f) => f.severity === s).length;
        return n > 0 ? <SeverityBadge key={s} severity={s} count={n} /> : null;
      })}
    </span>
  );
}

const RUN_STATUS: Record<AgentRun["status"], { tone: BarTone; label: string }> = {
  running: { tone: "info", label: "Running…" },
  success: { tone: "ok", label: "Done" },
  failed: { tone: "danger", label: "Failed" },
  interrupted: { tone: "warn", label: "Interrupted" },
};

export function RunStatus({ status }: { status: AgentRun["status"] }) {
  return <BarStatus tone={RUN_STATUS[status].tone}>{RUN_STATUS[status].label}</BarStatus>;
}

export function scheduleLabel(a: Pick<Agent, "scheduleType" | "schedulePreset" | "cronExpression">): string {
  if (a.scheduleType === "manual") return "Run on demand";
  if (a.scheduleType === "cron") return `Cron ${a.cronExpression}`;
  return (a.schedulePreset ?? "").replace("_", " ").replace(/^\w/u, (c) => c.toUpperCase());
}

export function sortFindings(findings: AgentFinding[]): AgentFinding[] {
  return [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}
