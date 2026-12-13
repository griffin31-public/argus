"use client";

import { useEffect, useMemo, useState } from "react";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { IconSearch } from "@/components/icons";
import { useCurrentUser } from "@/lib/use-current-user";
import { call, type UserRow } from "@/components/users/types";
import { KINDS, KIND_PLURAL, WHEN_HINT, WHEN_LABEL, coversLabel, type Alert, type AlertCovers, type AlertKind, type AlertWhen } from "./types";

type Item = { id: string; name: string };

const NO_IDS: AlertCovers["ids"] = { report: [], automation: [], investigation: [] };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORM_ID = "alert-form";

const GROUP_TITLE: Record<AlertKind, string> = { report: "Reports", automation: "Automations", investigation: "Investigations" };

async function list(url: string, pick: (data: unknown) => unknown): Promise<Item[]> {
  const r = await call(url);
  if (!r.ok) return [];
  const rows = pick(r.data);
  return Array.isArray(rows) ? rows.map((x: Item) => ({ id: x.id, name: x.name })) : [];
}

/** Add or edit one alert: name, when, what it covers and its people (DESIGN.md → Alerts). */
export function AlertPanel({ alert, onClose, onSaved }: { alert: Alert | null; onClose: () => void; onSaved: () => void }) {
  const readOnly = useCurrentUser()?.role !== "admin";
  const [name, setName] = useState(alert?.name ?? "");
  const [when, setWhen] = useState<AlertWhen>(alert?.when ?? "found");
  const [cov, setCov] = useState<AlertCovers>(
    alert ? { ...alert.covers, ids: { ...NO_IDS, ...alert.covers.ids } } : { all: true, kinds: [], ids: NO_IDS },
  );
  const [userIds, setUserIds] = useState<string[]>(alert?.userIds ?? []);
  const [emails, setEmails] = useState<string[]>(alert?.emails ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [users, setUsers] = useState<UserRow[] | null>(null);

  useEffect(() => {
    void call("/api/users").then((r) => setUsers(r.ok ? (r.data as UserRow[]) : []));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Give the alert a name.");
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), when, covers: cov, userIds, emails };
    const r = alert
      ? await call(`/api/alerts/${alert.id}`, { method: "PUT", body: JSON.stringify(body) })
      : await call("/api/alerts", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setError(r.message ?? "Could not save the alert.");
    onSaved();
  }

  async function remove() {
    if (!alert) return;
    setBusy(true);
    const r = await call(`/api/alerts/${alert.id}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return setError(r.message ?? "Could not delete the alert.");
    onSaved();
  }

  return (
    <SidePanel
      testId="alert-panel"
      onClose={onClose}
      title={alert ? alert.name : "New alert"}
      subtitle={alert ? `Alert · ${WHEN_LABEL[alert.when]}` : "Alert"}
      footer={
        <PanelActions onCancel={onClose}>
          <Button type="submit" form={FORM_ID} variant="solid" disabled={busy} data-testid="alert-save">
            {alert ? "Save" : "Create alert"}
          </Button>
        </PanelActions>
      }
    >
      <form id={FORM_ID} className="space-y-6" onSubmit={(e) => void save(e)}>
        {error && (
          <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger" data-testid="alert-error">
            {error}
          </p>
        )}

        <PanelSection title="Name">
          <Input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Security team" data-testid="alert-name" />
        </PanelSection>

        <PanelSection title="When">
          <Select aria-label="When" value={when} onChange={(e) => setWhen(e.target.value as AlertWhen)} data-testid="alert-when">
            {(Object.keys(WHEN_LABEL) as AlertWhen[]).map((w) => (
              <option key={w} value={w}>
                {WHEN_LABEL[w]}
              </option>
            ))}
          </Select>
          <p className="text-[12px] text-fg-muted">{WHEN_HINT[when]}</p>
        </PanelSection>

        <PanelSection title="Covers">
          <CoversList covers={cov} onChange={setCov} disabled={readOnly} />
        </PanelSection>

        <PanelSection title="People">
          <UserPicker users={users} selected={userIds} onChange={setUserIds} />
          <EmailList emails={emails} onChange={setEmails} />
        </PanelSection>
      </form>

      {alert && (
        <PanelSection title="Danger zone" className="border-t border-danger/20 pt-5">
          {confirmDelete ? (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="flex-1" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" className="flex-1" disabled={busy} onClick={() => void remove()} data-testid="alert-delete-confirm">
                Delete alert
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="danger" className="w-full" onClick={() => setConfirmDelete(true)} data-testid="alert-delete">
              Delete alert
            </Button>
          )}
        </PanelSection>
      )}
    </SidePanel>
  );
}

/** Lowercase first letter: "All reports" → "all reports" inside a sentence. */
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/**
 * Covers as one checklist (DESIGN.md → Alerts): every job, then each kind with "All …" and its
 * items. A ticked "all" locks what's under it but keeps the item ticks as they were.
 */
function CoversList({ covers: c, onChange, disabled }: { covers: AlertCovers; onChange: (c: AlertCovers) => void; disabled: boolean }) {
  const [items, setItems] = useState<Record<AlertKind, Item[]> | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void Promise.all([
      list("/api/jobs", (d) => d),
      list("/api/automations", (d) => (d as { policies?: unknown }).policies),
      list("/api/agents", (d) => (d as { agents?: unknown }).agents),
    ]).then(([report, automation, investigation]) => setItems({ report, automation, investigation }));
  }, []);

  const term = query.trim().toLowerCase();
  const shown = useMemo(
    () => KINDS.map((k) => ({ kind: k, all: items?.[k] ?? [], rows: (items?.[k] ?? []).filter((i) => i.name.toLowerCase().includes(term)) })),
    [items, term],
  );

  const toggleKind = (kind: AlertKind) =>
    onChange({ ...c, kinds: c.kinds.includes(kind) ? c.kinds.filter((k) => k !== kind) : [...c.kinds, kind] });
  function toggleItem(kind: AlertKind, id: string) {
    const cur = c.ids[kind];
    onChange({ ...c, ids: { ...c.ids, [kind]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] } });
  }

  const row = "flex cursor-pointer items-center gap-2 py-1 text-sm text-fg has-[:disabled]:cursor-default";
  return (
    <div className="space-y-2">
      <p className="text-[12px] text-fg-muted" data-testid="alert-cover-summary">
        Covers {lower(coversLabel(c))}
      </p>
      <div className="rounded-md border border-border bg-surface" data-testid="alert-job-picker">
        <label className={`${row} border-b border-border-subtle px-3 py-2`}>
          <input type="checkbox" checked={c.all} disabled={disabled} onChange={() => onChange({ ...c, all: !c.all })} data-testid="alert-cover-all" />
          Every job, including new ones
        </label>
        <label className="relative flex items-center border-b border-border-subtle p-2">
          <IconSearch className="pointer-events-none absolute left-4 h-3.5 w-3.5 text-fg-muted" />
          <Input type="search" aria-label="Search jobs" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-8" data-testid="alert-cover-search" />
        </label>
        {!items ? (
          <p className="p-3 text-sm text-fg-muted">Loading…</p>
        ) : (
          <div className="max-h-80 space-y-3 overflow-y-auto p-3">
            {shown.map(({ kind, all, rows }) => {
              const kindOn = c.all || c.kinds.includes(kind);
              return (
                <fieldset key={kind}>
                  <legend className="mb-1 text-xs font-medium text-fg-muted">{GROUP_TITLE[kind]}</legend>
                  <label className={row}>
                    <input type="checkbox" checked={kindOn} disabled={disabled || c.all} onChange={() => toggleKind(kind)} data-testid={`alert-cover-kind-${kind}`} />
                    All {KIND_PLURAL[kind]} ({all.length}), including new ones
                  </label>
                  {all.length === 0 ? (
                    <p className="py-1 text-sm text-fg-muted">No {KIND_PLURAL[kind]} yet.</p>
                  ) : rows.length === 0 ? (
                    <p className="py-1 text-sm text-fg-muted">Nothing matches.</p>
                  ) : (
                    rows.map((i) => (
                      <label key={i.id} className={`${row} pl-5`}>
                        <input
                          type="checkbox"
                          checked={kindOn || c.ids[kind].includes(i.id)}
                          disabled={disabled || kindOn}
                          onChange={() => toggleItem(kind, i.id)}
                          data-testid={`alert-cover-item-${kind}-${i.id}`}
                        />
                        {i.name}
                      </label>
                    ))
                  )}
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Argus users as a checkbox list; people without an email can't get one. */
function UserPicker({ users, selected, onChange }: { users: UserRow[] | null; selected: string[]; onChange: (ids: string[]) => void }) {
  if (!users) return <p className="text-sm text-fg-muted">Loading…</p>;
  if (users.length === 0) return null;
  return (
    <div className="space-y-1" data-testid="alert-users">
      {users.map((u) => {
        const usable = Boolean(u.email) && !u.disabledAt;
        return (
          <label key={u.id} className={`flex items-start gap-2 py-1 text-sm ${usable ? "cursor-pointer text-fg" : "text-fg-muted"}`}>
            <input
              type="checkbox"
              className="mt-1"
              disabled={!usable && !selected.includes(u.id)}
              checked={selected.includes(u.id)}
              onChange={() => onChange(selected.includes(u.id) ? selected.filter((x) => x !== u.id) : [...selected, u.id])}
            />
            <span>
              {u.displayName ?? u.username}
              <span className="block text-[12px] text-fg-muted">
                {!u.email ? "No email — add one in Users" : u.disabledAt ? `${u.email} · Disabled` : u.email}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** Any email address: type it and press Enter. */
function EmailList({ emails, onChange }: { emails: string[]; onChange: (e: string[]) => void }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);

  function add() {
    const v = text.trim().toLowerCase();
    if (!v) return;
    if (!EMAIL.test(v)) return setBad(true);
    if (!emails.includes(v)) onChange([...emails, v]);
    setText("");
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="alert-email">Other email addresses</Label>
      <Input
        id="alert-email"
        type="email"
        placeholder="name@contoso.com, then Enter"
        value={text}
        aria-invalid={bad}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
        data-testid="alert-email-input"
      />
      {bad && <p className="text-[12px] text-danger">That isn&apos;t an email address.</p>}
      {emails.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" data-testid="alert-emails">
          {emails.map((m) => (
            <li key={m} className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-fg">
              {m}
              <button type="button" aria-label={`Remove ${m}`} className="text-fg-muted hover:text-danger" onClick={() => onChange(emails.filter((x) => x !== m))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
