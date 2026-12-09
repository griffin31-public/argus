"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Card, CardContent, EmptyState, LinkButton, Skeleton } from "@/components/ui/primitives";
import { BarStatus } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { SidePanel } from "@/components/ui/side-panel";
import { useToast } from "@/components/ui/toast";
import { useCurrentUser } from "@/lib/use-current-user";
import { AgentPanel } from "./agent-panel";
import { RunView } from "./run-view";
import {
  agentApi,
  RunStatus,
  scheduleLabel,
  SeverityCounts,
  type Agent,
  type AgentProposal,
  type AgentRun,
  type AgentRunSummary,
} from "./shared";

const TOOL_LABEL: Record<string, string> = {
  run_report: "Reports",
  graph_get: "Graph (read)",
  propose_automation: "Suggest automations",
};

const EMAIL_LABEL: Record<Agent["notifyOn"], string> = {
  findings_only: "when something is found",
  always: "after every run",
  never: "never",
};

interface DetailData {
  agent: Agent;
  running: boolean;
  runs: AgentRunSummary[];
}

type LoadedRun = { run: AgentRun; proposals: AgentProposal[] };

function useRun(id: string | null, reloadKey: unknown): LoadedRun | null {
  const [run, setRun] = useState<LoadedRun | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void agentApi<LoadedRun>(`/api/agents/runs/${id}`)
      .then((r) => active && setRun(r))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, reloadKey]);
  return run && run.run.id === id ? run : null;
}

/**
 * /agents/:id, one column: what it is and its actions, the latest result, then every run.
 * A run opens in the side panel; Edit opens the investigation's side panel (`?edit=investigation`).
 */
export function AgentDetail({ id }: { id: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const editing = params.get("edit") === "investigation";
  const toast = useToast();
  const me = useCurrentUser();
  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await agentApi<DetailData>(`/api/agents/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const latestId = data?.runs[0]?.id ?? null;
  const latest = useRun(latestId, data);
  const opened = useRun(openRun, data);

  const running = Boolean(data?.running || data?.runs.some((r) => r.status === "running"));
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [running, load]);

  async function act(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      if (done) toast.push(done, "success");
      await load();
    } catch (e) {
      toast.push(e instanceof Error ? e.message : "Failed", "danger");
    } finally {
      setBusy(null);
    }
  }

  const closeEdit = () => router.replace(pathname, { scroll: false });

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const { agent } = data;
  const canEdit = me?.role === "admin" || me?.role === "operator";

  return (
    <div className="space-y-6" data-testid="agent-detail">
      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-4 py-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold text-fg">{agent.name}</h2>
              {agent.status === "disabled" && <BarStatus tone="muted">Paused</BarStatus>}
            </div>
            {agent.description && <p className="text-sm text-fg-2">{agent.description}</p>}
            <p className="text-xs text-fg-muted">
              {scheduleLabel(agent)} · Tools: {agent.tools.map((t) => TOOL_LABEL[t] ?? t).join(", ")} · Email: {EMAIL_LABEL[agent.notifyOn] ?? agent.notifyOn}
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                data-testid="agent-toggle"
                onClick={() =>
                  void act(
                    "toggle",
                    () =>
                      agentApi(`/api/agents/${agent.id}`, {
                        method: "PUT",
                        body: JSON.stringify({ status: agent.status === "active" ? "disabled" : "active" }),
                      }),
                    agent.status === "active" ? "Schedule paused" : "Schedule resumed",
                  )
                }
              >
                {agent.status === "active" ? "Pause" : "Resume"}
              </Button>
              <LinkButton href={`/agents/${agent.id}?edit=investigation`} size="sm" variant="outline" scroll={false} data-testid="agent-edit">
                Edit
              </LinkButton>
              <Button
                size="sm"
                variant="solid"
                disabled={running || busy !== null}
                onClick={() =>
                  void act("run", () => agentApi(`/api/agents/${agent.id}/run`, { method: "POST" }), "Investigation started")
                }
                data-testid="agent-run-now"
              >
                {running ? "Running…" : "Run now"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {data.runs.length === 0 ? (
        <EmptyState title="No runs yet" hint="Run it now, or wait for its schedule. Results show up here and by email." />
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-fg">Latest result</h2>
            {latest ? <RunView run={latest.run} proposals={latest.proposals} /> : <Skeleton className="h-48" />}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-fg">All runs</h2>
            <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface shadow-sm">
              <table className="w-full text-sm" data-testid="agent-runs">
                <thead className="border-b border-border-subtle text-left text-xs text-fg-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Started</th>
                    <th className="px-4 py-2.5 font-medium">Started by</th>
                    <th className="px-4 py-2.5 font-medium">Result</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {data.runs.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setOpenRun(r.id)}
                      className="group cursor-pointer transition-colors hover:bg-bg-subtle/70"
                      data-testid={`agent-run-row-${r.id}`}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-fg">
                        <RelativeTime iso={r.startedAt} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-fg-2">{r.trigger === "schedule" ? "Schedule" : r.triggeredBy ?? "Manual"}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {r.status === "success" ? <SeverityCounts findings={r.findings} /> : <RunStatus status={r.status} />}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <span className="text-sm text-primary-press opacity-0 transition-opacity group-hover:opacity-100">Open</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {openRun && (
        <SidePanel
          testId="agent-run-panel"
          title={agent.name}
          subtitle={
            opened ? `Investigation run · ${new Date(opened.run.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Investigation run"
          }
          onClose={() => setOpenRun(null)}
          wide
        >
          {opened ? <RunView run={opened.run} proposals={opened.proposals} /> : <Skeleton className="h-64" />}
        </SidePanel>
      )}

      {editing && canEdit && (
        <AgentPanel
          agentId={agent.id}
          name={agent.name}
          onClose={closeEdit}
          onSaved={() => {
            closeEdit();
            void load();
          }}
          deleteBlocked={running ? "Wait for the current run to finish before deleting." : undefined}
          onDelete={async () => {
            try {
              await agentApi(`/api/agents/${agent.id}`, { method: "DELETE" });
              toast.push("Investigation deleted", "danger");
              router.push("/agents");
            } catch (e) {
              toast.push(e instanceof Error ? e.message : "Failed", "danger");
            }
          }}
        />
      )}
    </div>
  );
}
