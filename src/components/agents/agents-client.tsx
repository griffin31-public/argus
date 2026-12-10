"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Card, CardContent, EmptyState, LinkButton, Skeleton } from "@/components/ui/primitives";
import { BarStatus } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { TabBar } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useCurrentUser } from "@/lib/use-current-user";
import { AgentPanel } from "./agent-panel";
import { agentApi, RunStatus, scheduleLabel, SeverityCounts, type AgentListItem, type AgentsIndex } from "./shared";
import { ROW_ACTIONS } from "@/components/ui/table";

export type InvestigationsTab = "investigations" | "proposals";

/** Investigations / Suggested changes: switches what the list shows (DESIGN.md: tabs only for that). */
export function InvestigationsTabs({ value, investigations, pending }: { value: InvestigationsTab; investigations?: number; pending?: number }) {
  const router = useRouter();
  return (
    <TabBar<InvestigationsTab>
      label="Investigations sections"
      value={value}
      testIdPrefix="agents-tab"
      onChange={(id) => router.push(id === "proposals" ? "/agents/proposals" : "/agents")}
      tabs={[
        { id: "investigations", label: "Investigations", count: investigations },
        { id: "proposals", label: "Suggested changes", count: pending },
      ]}
    />
  );
}

/** /agents: every AI investigation with its last result. New ones open in the side panel. */
export function AgentsClient() {
  const toast = useToast();
  const me = useCurrentUser();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const creating = params.get("new") === "investigation";
  const [data, setData] = useState<AgentsIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await agentApi<AgentsIndex>("/api/agents"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // While something runs, refresh every few seconds.
  const anyRunning = Boolean(data?.agents.some((a) => a.running || a.latestRun?.status === "running"));
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [anyRunning, load]);

  async function run(a: AgentListItem) {
    setBusy(a.id);
    try {
      await agentApi(`/api/agents/${a.id}/run`, { method: "POST" });
      toast.push(`"${a.name}" started`, "success");
      await load();
    } catch (e) {
      toast.push(e instanceof Error ? e.message : "Could not start", "danger");
    } finally {
      setBusy(null);
    }
  }

  const closePanel = () => router.replace(pathname, { scroll: false });
  const panel = creating ? (
    <AgentPanel onClose={closePanel} onSaved={(id) => router.push(`/agents/${id}`)} />
  ) : null;

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!data) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        {panel}
      </div>
    );
  }

  const canEdit = me?.role === "admin" || me?.role === "operator";

  return (
    <div className="space-y-5" data-testid="agents-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          AI agents that run reports and read-only Graph queries, then report what they found.
          {data.ai.enabled && data.ai.model && (
            <>
              {" "}Using <span className="font-mono text-xs text-fg">{data.ai.model}</span> ({data.ai.provider}).
            </>
          )}
        </p>
        {data.ai.enabled && (
          <div className="flex items-center gap-2">
            <LinkButton href="/catalog?type=agent" size="sm" variant="outline" data-testid="agents-catalog-link">
              Browse built-in investigations
            </LinkButton>
            {canEdit && (
              <LinkButton href="/agents?new=investigation" size="sm" variant="solid" data-testid="agents-new" scroll={false}>
                New investigation
              </LinkButton>
            )}
          </div>
        )}
      </div>

      <InvestigationsTabs value="investigations" investigations={data.agents.length} pending={data.pendingProposals} />

      {!data.ai.enabled && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <BarStatus tone="warn">
              <span className="font-medium">AI investigations are turned off.</span>{" "}
              <span className="text-fg-muted">An admin turns them on in the AI Agents integration after verifying a model provider.</span>
            </BarStatus>
            <LinkButton href="/settings/ai" size="sm" variant="outline" data-testid="agents-enable-link">
              Open AI settings
            </LinkButton>
          </CardContent>
        </Card>
      )}

      {data.agents.length === 0 ? (
        <EmptyState
          title="No investigations yet"
          hint="An investigation is an AI agent that runs reports and read-only Graph queries on a schedule, then reports what it found here and by email."
          action={
            data.ai.enabled ? (
              <LinkButton href="/catalog?type=agent" variant="solid" size="sm">
                Add a built-in investigation
              </LinkButton>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface shadow-sm">
          <table className="w-full text-sm" data-testid="agents-table">
            <thead className="border-b border-border-subtle text-left text-xs text-fg-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Schedule</th>
                <th className="px-4 py-2.5 font-medium">Last result</th>
                <th className="px-4 py-2.5 font-medium">Last run</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {data.agents.map((a) => {
                const running = a.running || a.latestRun?.status === "running";
                return (
                  <tr
                    key={a.id}
                    data-testid={`agent-${a.id}`}
                    onClick={() => router.push(`/agents/${a.id}`)}
                    className="group cursor-pointer transition-colors hover:bg-bg-subtle/70"
                  >
                    <td className="px-4 py-3">
                      <Link href={`/agents/${a.id}`} className="font-medium text-fg hover:underline" onClick={(e) => e.stopPropagation()}>
                        {a.name}
                      </Link>
                      <div className="mt-0.5 max-w-xl truncate text-xs text-fg-muted">{a.description || a.instructions.split("\n")[0]}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {a.status === "disabled" ? <BarStatus tone="muted">Paused</BarStatus> : <span className="text-fg">{scheduleLabel(a)}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {!a.latestRun ? (
                        <span className="text-fg-muted/70">Never</span>
                      ) : a.latestRun.status === "success" ? (
                        <SeverityCounts findings={a.latestRun.findings} />
                      ) : (
                        <RunStatus status={a.latestRun.status} />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-fg-muted">
                      {a.latestRun ? <RelativeTime iso={a.latestRun.startedAt} /> : "–"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className={ROW_ACTIONS}
                          disabled={!data.ai.enabled || running || busy !== null}
                          onClick={() => void run(a)}
                          data-testid={`agent-run-${a.id}`}
                        >
                          {running || busy === a.id ? "Running…" : "Run now"}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {panel}
    </div>
  );
}
