"use client";

import { useEffect, useState } from "react";
import { api, type MemberChange, type RecipientGroupItem } from "@/components/recipients/types";
import type { Notice, UserRow } from "./types";

/**
 * User panel, "Gets reports": which recipient groups this person is in. Ticking a
 * group adds them at once (as an Entra member when both sides are Entra, else by email).
 */
export function UserGroups({ user: u, setNotice }: { user: UserRow; setNotice: (n: Notice) => void }) {
  const [groups, setGroups] = useState<RecipientGroupItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const email = u.email?.toLowerCase() ?? null;

  useEffect(() => {
    void api<RecipientGroupItem[]>("/api/recipient-groups").then((r) => setGroups(r.ok ? r.data : []));
  }, []);

  if (!email) return <p className="text-xs text-fg-muted">Add an email above first.</p>;
  if (!groups) return <p className="text-xs text-fg-muted">Loading groups…</p>;
  if (groups.length === 0) return <p className="text-xs text-fg-muted">No recipient groups yet (Settings → Recipients).</p>;

  async function toggle(g: RecipientGroupItem, on: boolean) {
    const entraMember = g.cachedEntraMembers.find((m) => m.email.toLowerCase() === email || (u.entraOid && m.id === u.entraOid));
    const change: MemberChange = on
      ? g.entraGroupId && g.managedByArgus && u.entraOid
        ? { addEntraUserIds: [u.entraOid] }
        : { addStaticEmails: [u.email!] }
      : entraMember?.id && g.managedByArgus
        ? { removeEntraUserIds: [entraMember.id] }
        : { removeStaticEmails: g.staticMembers.filter((e) => e.toLowerCase() === email) };
    setBusy(g.id);
    const r = await api<RecipientGroupItem>(`/api/recipient-groups/${g.id}/members`, { method: "PUT", body: JSON.stringify(change) });
    setBusy(null);
    if (r.ok) {
      setGroups((prev) => prev?.map((x) => (x.id === g.id ? r.data : x)) ?? null);
      setNotice({ tone: "ok", text: `${u.displayName ?? u.username} ${on ? "added to" : "removed from"} ${g.name}.` });
    } else setNotice({ tone: "error", text: r.error });
  }

  return (
    <ul className="space-y-1.5" data-testid="user-groups">
      {groups.map((g) => {
        const member = g.resolvedEmails.some((e) => e.toLowerCase() === email);
        return (
          <li key={g.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border/60 bg-surface-2/30 px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={member}
                disabled={busy !== null}
                onChange={(e) => void toggle(g, e.target.checked)}
                className="h-4 w-4 accent-primary"
                data-testid={`user-group-${g.id}`}
              />
              <span className="flex-1 text-fg">{g.name}</span>
              <span className="text-[12px] text-fg-muted">{g.entraGroupId ? "Entra group" : "List"}</span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}
