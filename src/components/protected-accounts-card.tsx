"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Input, Select } from "@/components/ui/primitives";
import { PanelActions, PanelSection, SidePanel } from "@/components/ui/side-panel";
import { call } from "@/components/users/types";

type Kind = "user" | "group" | "app";
type Mode = "report" | "skip";

interface Entry {
  kind: Kind;
  value: string;
  note?: string;
  breakGlass?: boolean;
}

interface CheckResult {
  kind: Kind;
  value: string;
  ok: boolean;
  detail: string;
}

const PLACEHOLDER: Record<Kind, string> = {
  user: "bg01@contoso.onmicrosoft.com or object ID",
  group: "Group object ID",
  app: "Application (client) ID",
};

/** Error text from an Argus API response. */
async function errorOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? `Request failed (${res.status})`;
}

/**
 * The tenant-wide protected accounts list: users, groups and apps no automation changes,
 * and whether runs show them as skipped lines or only count them. Opens in the side panel.
 */
export function ProtectedAccountsPanel({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [mode, setMode] = useState<Mode>("report");
  // Only true with the saved list on screen: a save replaces the whole list.
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checks, setChecks] = useState<CheckResult[] | null>(null);

  const load = useCallback(() => call("/api/settings").then((r) => {
    setLoadError(r.ok ? null : r.message ?? "Request failed");
    if (!r.ok) return;
    const d = r.data as { protectedPrincipals?: Entry[]; protectedMode?: Mode };
    setEntries(d.protectedPrincipals ?? []);
    setMode(d.protectedMode ?? "report");
    setLoaded(true);
  }), []);

  useEffect(() => {
    void load();
  }, [load]);

  const clean = () =>
    entries
      .map((e) => ({
        kind: e.kind,
        value: e.value.trim(),
        ...(e.note?.trim() ? { note: e.note.trim() } : {}),
        ...(e.breakGlass && e.kind !== "app" ? { breakGlass: true } : {}),
      }))
      .filter((e) => e.value);

  const update = (i: number, patch: Partial<Entry>) => {
    setEntries((list) => list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
    setChecks(null);
    setMsg(null);
  };

  async function save() {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ protectedPrincipals: clean(), protectedMode: mode }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      setEntries(clean());
      setMsg("Saved");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/settings/protected-accounts/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entries: clean() }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      const body = (await res.json()) as { data: { results: CheckResult[] } };
      setChecks(body.data.results);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const resultFor = (e: Entry) => checks?.find((c) => c.kind === e.kind && c.value === e.value.trim());

  return (
    <SidePanel
      testId="protected-panel"
      title="Protected accounts"
      subtitle={`Never changed by an automation${loaded ? ` · ${entries.length} protected` : ""}`}
      onClose={onClose}
      wide
      footer={
        <>
          {msg && <span className="mr-auto text-xs text-fg-muted">{msg}</span>}
          {err && <span className="mr-auto text-xs text-danger" data-testid="protected-error">{err}</span>}
          <PanelActions onCancel={onClose} cancelLabel="Close">
            <Button variant="outline" onClick={() => void check()} disabled={busy || !loaded || clean().length === 0} data-testid="protected-check">
              Check against the tenant
            </Button>
            <Button variant="solid" onClick={() => void save()} disabled={busy || !loaded} data-testid="protected-save">
              {busy ? "Working…" : "Save"}
            </Button>
          </PanelActions>
        </>
      }
    >
      <div className="space-y-4" data-testid="protected-accounts-card">
        <p className="text-sm text-fg-muted">
          No automation changes these users, groups or apps. A group covers its members.
        </p>

        {loadError && (
          <div className="flex flex-wrap items-center gap-3" role="alert" data-testid="protected-load-error">
            <p className="text-sm text-danger">Could not load the protected accounts: {loadError}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>Retry</Button>
          </div>
        )}

        {entries.length > 0 && (
          <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface">
            {entries.map((e, i) => {
              const r = resultFor(e);
              return (
                <div key={i} className="space-y-2 px-3.5 py-3" data-testid={`protected-row-${i}`}>
                  <Select value={e.kind} onChange={(ev) => update(i, { kind: ev.target.value as Kind })} aria-label="Kind">
                    <option value="user">User</option>
                    <option value="group">Group</option>
                    <option value="app">App</option>
                  </Select>
                  <Input value={e.value} placeholder={PLACEHOLDER[e.kind]} onChange={(ev) => update(i, { value: ev.target.value })} aria-label="Account" />
                  <Input value={e.note ?? ""} placeholder="Note (optional)" onChange={(ev) => update(i, { note: ev.target.value })} aria-label="Note" />
                  <div className="flex flex-wrap items-center gap-3">
                    {e.kind !== "app" && (
                      <label className="flex items-center gap-2 text-xs text-fg-muted">
                        <input type="checkbox" checked={Boolean(e.breakGlass)} onChange={(ev) => update(i, { breakGlass: ev.target.checked })} />
                        Break-glass
                      </label>
                    )}
                    {r && (
                      <span className={`text-xs ${r.ok ? "text-success" : "text-danger"}`} data-testid={`protected-check-${i}`}>
                        {r.ok ? `Found: ${r.detail}` : r.detail}
                      </span>
                    )}
                    <Button variant="link" size="sm" className="ml-auto text-danger" onClick={() => setEntries((list) => list.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <Button variant="outline" size="sm" onClick={() => setEntries((list) => [...list, { kind: "user", value: "" }])} disabled={!loaded} data-testid="protected-add">
          + Add account
        </Button>

        <PanelSection title="When an automation would change a protected account">
          <Select
            value={mode}
            aria-label="When an automation would change a protected account"
            onChange={(e) => {
              setMode(e.target.value as Mode);
              setMsg(null);
            }}
            disabled={!loaded}
            data-testid="protected-mode"
          >
            <option value="report">Show it as skipped</option>
            <option value="skip">Skip quietly</option>
          </Select>
          <p className="text-xs text-fg-muted">
            {mode === "report"
              ? "Listed in the run as skipped."
              : "Only counted in the run summary."}
          </p>
        </PanelSection>
      </div>
    </SidePanel>
  );
}
