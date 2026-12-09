"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { IconPlus } from "@/components/icons";
import { GroupPanel, type DirectoryStatus, type SenderItem } from "@/components/recipients/group-panel";
import { api, type Msg, type RecipientGroupItem } from "@/components/recipients/types";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

type Sender = { id: string; name: string; recipientGroupIds?: string[] };

/** Groups: the list of groups; New group and every row open the side panel. */
export default function GroupsPage() {
  const [groups, setGroups] = useState<RecipientGroupItem[]>([]);
  const [senders, setSenders] = useState<SenderItem[]>([]);
  const [entraGroups, setEntraGroups] = useState<Array<{ id: string; displayName: string }>>([]);
  const [directoryStatus, setDirectoryStatus] = useState<DirectoryStatus>("loading");
  const [panel, setPanel] = useState<"new" | string | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<Msg>(null);

  const loadSenders = useCallback(async () => {
    // GET /api/automations returns { policies, recentRuns }, not a list.
    const [jobs, policies] = await Promise.all([api<Sender[]>("/api/jobs"), api<{ policies: Sender[] }>("/api/automations")]);
    setSenders([
      ...(jobs.ok ? jobs.data : []).map((j) => ({ key: `job:${j.id}`, name: j.name, recipientGroupIds: j.recipientGroupIds ?? [] })),
      ...(policies.ok ? policies.data.policies : []).map((p) => ({ key: `automation:${p.id}`, name: `${p.name} (automation)`, recipientGroupIds: p.recipientGroupIds ?? [] })),
    ]);
  }, []);

  useEffect(() => {
    void api<RecipientGroupItem[]>("/api/recipient-groups").then((r) => {
      if (r.ok) setGroups(r.data);
      setLoading(false);
    });
    void loadSenders();
  }, [loadSenders]);

  function openPanel(id: string) {
    setDirectoryStatus("loading");
    setPanel(id);
  }

  // Entra groups are read again each time the panel opens: Microsoft 365 may have been
  // connected since this page loaded (the setup card works on every page).
  useEffect(() => {
    if (!panel) return;
    void api<{ connected: boolean; items: Array<{ id: string; displayName: string }> }>("/api/directory?kind=groups").then((r) => {
      if (!r.ok) return setDirectoryStatus("error");
      setDirectoryStatus(r.data.connected ? "connected" : "disconnected");
      setEntraGroups(r.data.items ?? []);
    });
  }, [panel]);

  const usedBy = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of senders) for (const id of s.recipientGroupIds) map.set(id, [...(map.get(id) ?? []), s.name]);
    return map;
  }, [senders]);

  function upsert(g: RecipientGroupItem) {
    setGroups((prev) => {
      const next = prev.some((x) => x.id === g.id) ? prev.map((x) => (x.id === g.id ? g : x)) : [...prev, g];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  const open = panel && panel !== "new" ? groups.find((g) => g.id === panel) ?? null : null;

  return (
    <div className="space-y-5" data-testid="recipients-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">Groups of people who get reports, in Entra ID or kept in Argus. Click a group to change it.</p>
        <Button variant="solid" onClick={() => openPanel("new")} data-testid="toggle-create-group">
          <IconPlus className="h-3.5 w-3.5" /> New group
        </Button>
      </div>

      {msg && (
        <p
          role="status"
          className={cn("rounded-md border px-3 py-2 text-xs", msg.ok ? "border-success/30 bg-success/5 text-success" : "border-warning/30 bg-warning/5 text-warning")}
          data-testid="recipient-groups-msg"
        >
          {msg.ok ? "✓" : "!"} {msg.text}
        </p>
      )}

      {loading ? (
        <p className="text-xs text-fg-muted">Loading groups…</p>
      ) : groups.length === 0 ? (
        <EmptyState title="No groups yet" hint="Create a group, or link one you already have in Entra ID." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface shadow-sm">
          <table className="w-full text-sm" data-testid="groups-table">
            <thead className="border-b border-border-subtle text-left text-xs text-fg-muted">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium">People</th>
                <th className="px-4 py-2.5 font-medium">Where to</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {groups.map((g) => {
                const uses = usedBy.get(g.id) ?? [];
                return (
                  <tr key={g.id} onClick={() => openPanel(g.id)} className="cursor-pointer transition-colors hover:bg-bg-subtle/70" data-testid={`group-row-${g.id}`}>
                    <td className="px-4 py-3">
                      <button type="button" className="text-left font-medium text-fg hover:underline">{g.name}</button>
                    </td>
                    <td className="px-4 py-3 text-fg-muted">
                      {g.entraGroupId ? (
                        <BarStatus tone={g.lastSyncError ? "warn" : "ok"} title={g.lastSyncError ?? undefined}>
                          {g.lastSyncError ? "Entra group · sync problem" : "Entra group"}
                        </BarStatus>
                      ) : (
                        "List"
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-fg" data-testid={`group-people-count-${g.id}`}>{g.memberCount}</td>
                    <td className="px-4 py-3 text-fg-muted">{uses.length === 0 ? "—" : uses.length === 1 ? uses[0] : `${uses.length} reports`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {panel && (
        <GroupPanel
          key={panel}
          group={open}
          entraGroups={entraGroups}
          directoryStatus={directoryStatus}
          senders={senders}
          onSaved={(g) => {
            upsert(g);
            void loadSenders();
          }}
          onDeleted={() => {
            setGroups((prev) => prev.filter((g) => g.id !== panel));
            setPanel(null);
            void loadSenders();
          }}
          onClose={() => setPanel(null)}
          setMsg={setMsg}
        />
      )}
    </div>
  );
}
