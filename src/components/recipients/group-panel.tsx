"use client";

import { useEffect, useState } from "react";
import { IconTrash } from "@/components/icons";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { PanelSection, SidePanel } from "@/components/ui/side-panel";
import { api, type EntraUserOption, type MemberChange, type Msg, type RecipientGroupItem } from "./types";

export type GroupKind = "local" | "create_entra" | "link_entra";

/** A report or automation that can send to groups ("Where to"). */
export interface SenderItem {
  key: string; // "job:<id>" | "automation:<id>"
  name: string;
  recipientGroupIds: string[];
}

const KIND_HINT: Record<GroupKind, string> = {
  local: "Kept in Argus. Add anyone by email, inside or outside your tenant.",
  link_entra: "Uses a group you already have in Entra ID; its people sync into Argus.",
  create_entra: "Argus creates the group in Entra ID and keeps it in sync.",
};
const EMAIL = /^\S+@\S+\.\S+$/;

const kindOf = (g: RecipientGroupItem | null): GroupKind =>
  !g?.entraGroupId ? "local" : g.managedByArgus ? "create_entra" : "link_entra";

/**
 * New group / edit group, in the side panel: name, type (changeable later), people
 * with an Entra lookup, and "Where to" (the reports and automations that email it).
 * On an existing group people save at once; name, type and Where to save with Save.
 */
/** Where the Entra group list stands, for the dropdown's empty label. */
export type DirectoryStatus = "loading" | "connected" | "disconnected" | "error";
const DIRECTORY_EMPTY_LABEL: Record<DirectoryStatus, string> = {
  loading: "Loading Entra groups…",
  connected: "No Entra groups found",
  disconnected: "Connect Microsoft 365 first",
  error: "Couldn't load Entra groups",
};

export function GroupPanel({
  group,
  entraGroups,
  directoryStatus,
  senders,
  onSaved,
  onDeleted,
  onClose,
  setMsg,
}: {
  group: RecipientGroupItem | null;
  entraGroups: Array<{ id: string; displayName: string }>;
  directoryStatus: DirectoryStatus;
  senders: SenderItem[];
  onSaved: (g: RecipientGroupItem) => void;
  onDeleted: () => void;
  onClose: () => void;
  setMsg: (m: Msg) => void;
}) {
  const [current, setCurrent] = useState<RecipientGroupItem | null>(group);
  const [name, setName] = useState(group?.name ?? "");
  const [kind, setKind] = useState<GroupKind>(kindOf(group));
  const [entraId, setEntraId] = useState(group?.entraGroupId ?? "");
  // A new group's people are kept here until Create.
  const [newPeople, setNewPeople] = useState<Array<{ id?: string; name: string; email: string }>>([]);
  const [where, setWhere] = useState<string[]>(() => (group ? senders.filter((s) => s.recipientGroupIds.includes(group.id)).map((s) => s.key) : []));
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<EntraUserOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Look people up in Entra ID as you type.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const t = window.setTimeout(() => {
      void api<{ items: EntraUserOption[] }>(`/api/directory?kind=users&q=${encodeURIComponent(q)}`).then((r) => setMatches(r.ok ? (r.data.items ?? []).slice(0, 8) : []));
    }, 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const people = current
    ? [
        // A linked Entra group is changed in Entra ID, not here: its synced people can't be removed.
        ...current.cachedEntraMembers.map((m) => ({ key: `e:${m.email}`, name: m.displayName, email: m.email, change: m.id && current.managedByArgus ? ({ removeEntraUserIds: [m.id] } as MemberChange) : null })),
        ...current.staticMembers.map((e) => ({ key: `s:${e}`, name: e, email: "", change: { removeStaticEmails: [e] } as MemberChange })),
      ]
    : newPeople.map((p) => ({ key: p.email, name: p.name, email: p.name === p.email ? "" : p.email, change: null }));
  const known = new Set((current ? current.resolvedEmails : newPeople.map((p) => p.email)).map((e) => e.toLowerCase()));
  const q = query.trim();
  const suggestions = q.length < 2 ? [] : matches.filter((u) => !known.has(u.email.toLowerCase()));
  const canAddAddress = EMAIL.test(q) && !known.has(q.toLowerCase()) && !suggestions.some((u) => u.email.toLowerCase() === q.toLowerCase());

  async function changeMembers(c: MemberChange) {
    if (!current) return;
    setBusy(true);
    const r = await api<RecipientGroupItem>(`/api/recipient-groups/${current.id}/members`, { method: "PUT", body: JSON.stringify(c) });
    setBusy(false);
    if (r.ok) {
      setCurrent(r.data);
      onSaved(r.data);
    } else setError(r.error);
  }

  function addPerson(u: { id?: string; name: string; email: string }) {
    setQuery("");
    setMatches([]);
    if (!current) return setNewPeople((prev) => [...prev, u]);
    // Only groups Argus created get people added in Entra ID; anyone else is added as an email in Argus.
    void changeMembers(u.id && current.entraGroupId && current.managedByArgus ? { addEntraUserIds: [u.id] } : { addStaticEmails: [u.email] });
  }

  async function saveWhere(groupId: string) {
    for (const s of senders) {
      const on = where.includes(s.key);
      const had = s.recipientGroupIds.includes(groupId);
      if (on === had) continue;
      const [type, id] = s.key.split(":");
      const recipientGroupIds = on ? [...s.recipientGroupIds, groupId] : s.recipientGroupIds.filter((x) => x !== groupId);
      const r = await api(type === "job" ? `/api/jobs/${id}` : `/api/automations/${id}`, { method: "PUT", body: JSON.stringify({ recipientGroupIds }) });
      if (!r.ok) throw new Error(`${s.name}: ${r.error}`);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      let saved: RecipientGroupItem;
      if (current) {
        const kindChanged = kind !== kindOf(current) || (kind === "link_entra" && entraId !== current.entraGroupId);
        const r = await api<RecipientGroupItem>(`/api/recipient-groups/${current.id}`, {
          method: "PUT",
          body: JSON.stringify({ name: name.trim(), ...(kindChanged ? { mode: kind, entraGroupId: kind === "link_entra" ? entraId : undefined } : {}) }),
        });
        if (!r.ok) throw new Error(r.error);
        saved = r.data;
      } else {
        const entraPeople = newPeople.filter((p) => p.id);
        const r = await api<RecipientGroupItem>("/api/recipient-groups", {
          method: "POST",
          body: JSON.stringify({
            action: "create",
            mode: kind,
            name: name.trim() || entraGroups.find((g) => g.id === entraId)?.displayName || "",
            entraGroupId: kind === "link_entra" ? entraId : undefined,
            // A list or a linked group keeps them by email; a group Argus creates gets directory people as members below.
            staticMembers: newPeople.filter((p) => kind !== "create_entra" || !p.id).map((p) => p.email),
          }),
        });
        if (!r.ok) throw new Error(r.error);
        saved = r.data;
        if (kind === "create_entra" && entraPeople.length) {
          const m = await api<RecipientGroupItem>(`/api/recipient-groups/${saved.id}/members`, {
            method: "PUT",
            body: JSON.stringify({ addEntraUserIds: entraPeople.map((p) => p.id) }),
          });
          if (m.ok) saved = m.data;
        }
      }
      await saveWhere(saved.id);
      onSaved(saved);
      setMsg({ ok: true, text: current ? `Saved "${saved.name}".` : `Created group "${saved.name}".` });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current) return;
    const r = await api(`/api/recipient-groups/${current.id}`, { method: "DELETE" });
    if (!r.ok) return setError(r.error);
    setMsg({ ok: true, text: `Deleted "${current.name}".` });
    onDeleted();
  }

  const whereItems = senders.filter((s) => where.includes(s.key));
  const whereOptions = senders.filter((s) => !where.includes(s.key));

  return (
    <SidePanel
      testId="group-panel"
      onClose={onClose}
      title={current ? current.name : "New group"}
      subtitle={`${kind === "local" ? "List" : "Entra group"} · ${people.length} ${people.length === 1 ? "person" : "people"}`}
    >
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      <div>
        <Label htmlFor="group-name">Name</Label>
        <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Security team" data-testid="new-group-name" />
      </div>

      <div>
        <Label htmlFor="group-kind">Type</Label>
        <Select id="group-kind" value={kind} onChange={(e) => setKind(e.target.value as GroupKind)} data-testid="new-group-kind">
          <option value="local">List of addresses, kept in Argus</option>
          <option value="link_entra">Existing Entra group (synced)</option>
          <option value="create_entra">New Entra group, made by Argus</option>
        </Select>
        <p className="mt-1 text-xs text-fg-muted">
          {KIND_HINT[kind]}
          {current ? " You can change the type later; the people stay." : ""}
        </p>
      </div>

      {kind === "link_entra" && (
        <div>
          <Label htmlFor="group-entra">Entra group</Label>
          <Select id="group-entra" value={entraId} onChange={(e) => setEntraId(e.target.value)} disabled={!entraGroups.length} data-testid="link-entra-select">
            <option value="">{entraGroups.length ? "Pick a group…" : DIRECTORY_EMPTY_LABEL[directoryStatus]}</option>
            {entraGroups.map((g) => (
              <option key={g.id} value={g.id}>{g.displayName}</option>
            ))}
          </Select>
        </div>
      )}

      <PanelSection title={`People · ${people.length}`}>
        <div className="relative">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (suggestions[0]) addPerson({ id: suggestions[0].id, name: suggestions[0].displayName, email: suggestions[0].email });
              else if (canAddAddress) addPerson({ name: q, email: q });
            }}
            placeholder="Add someone: type a name or email"
            aria-label="Add someone by name or email"
            aria-autocomplete="list"
            disabled={busy}
            data-testid="group-people-lookup"
          />
          {(suggestions.length > 0 || canAddAddress) && (
            <ul role="listbox" className="absolute z-10 mt-1 w-full divide-y divide-border-subtle overflow-hidden rounded-md border border-border-subtle bg-surface shadow-lg">
              {suggestions.map((u) => (
                <li key={u.id}>
                  <button type="button" role="option" aria-selected={false} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2/60" onClick={() => addPerson({ id: u.id, name: u.displayName, email: u.email })}>
                    <span className="text-fg">{u.displayName}</span>
                    <span className="text-xs text-fg-muted">{u.email}</span>
                  </button>
                </li>
              ))}
              {canAddAddress && (
                <li>
                  <button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left text-sm text-fg-muted hover:bg-surface-2/60" onClick={() => addPerson({ name: q, email: q })} data-testid="group-add-address">
                    Add <span className="text-fg">{q}</span> as an email address
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
        {people.length === 0 ? (
          <p className="text-xs text-fg-muted">No one yet.</p>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle" data-testid="group-people">
            {people.map((p) => (
              <li key={p.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-fg">
                  {p.name} {p.email && <span className="text-xs text-fg-muted">{p.email}</span>}
                </span>
                <button
                  type="button"
                  disabled={busy || (Boolean(current) && !p.change)}
                  title={current && !p.change ? "Change members in Entra ID" : undefined}
                  className="text-xs text-fg-muted hover:text-danger disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => (current ? p.change && void changeMembers(p.change) : setNewPeople((prev) => prev.filter((x) => x.email !== p.key)))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>

      <PanelSection title={`Where to · ${whereItems.length}`}>
        <p className="text-xs text-fg-muted">Reports and automations that email this group.</p>
        {whereItems.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="group-where">
            {whereItems.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-fg">
                {s.name}
                <button type="button" aria-label={`Remove ${s.name}`} className="text-fg-muted hover:text-danger" onClick={() => setWhere((w) => w.filter((k) => k !== s.key))}>×</button>
              </span>
            ))}
          </div>
        )}
        <Select value="" onChange={(e) => e.target.value && setWhere((w) => [...w, e.target.value])} aria-label="Add a report or automation" data-testid="group-where-add">
          <option value="">{whereOptions.length ? "Add a report or automation…" : "Every report and automation already sends here"}</option>
          {whereOptions.map((s) => (
            <option key={s.key} value={s.key}>{s.name}</option>
          ))}
        </Select>
      </PanelSection>

      <div className="flex gap-2 border-t border-border-subtle pt-4">
        <Button onClick={() => void save()} disabled={busy || (kind === "link_entra" && !entraId) || (!current && !name.trim() && kind !== "link_entra")} data-testid="submit-create-group">
          {busy ? "Saving…" : current ? "Save" : "Create group"}
        </Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>

      {current && (
        <PanelSection title="Danger zone" className="border-t border-danger/20 pt-5">
          {confirmDelete ? (
            <span className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-fg-muted">{whereItems.length ? `Still used by ${whereItems.length}. ` : ""}Delete this group?</span>
              <Button size="sm" variant="danger" onClick={() => void remove()} data-testid="confirm-delete-group">Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </span>
          ) : (
            <Button size="sm" variant="outline" className="text-danger" onClick={() => setConfirmDelete(true)} data-testid="delete-group-btn">
              <IconTrash className="h-3.5 w-3.5" /> Delete group
            </Button>
          )}
        </PanelSection>
      )}
    </SidePanel>
  );
}
