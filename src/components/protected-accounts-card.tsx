"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, Button, Input, Label, Segmented, Select } from "@/components/ui/primitives";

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
 * and whether runs show them as skipped lines or only count them.
 */
export function ProtectedAccountsCard() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [mode, setMode] = useState<Mode>("report");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checks, setChecks] = useState<CheckResult[] | null>(null);

  useEffect(() => {
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((b: { data?: { protectedPrincipals?: Entry[]; protectedMode?: Mode } }) => {
        setEntries(b.data?.protectedPrincipals ?? []);
        setMode(b.data?.protectedMode ?? "report");
        setLoaded(true);
      });
  }, []);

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
    <Card data-testid="protected-accounts-card">
      <CardHeader>
        <CardTitle>Protected accounts</CardTitle>
        <span className="font-mono text-[11px] uppercase tracking-wider text-fg-muted/60">{entries.length} protected</span>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-fg-muted/80 leading-relaxed">
          Users, groups and apps that no automation changes, such as break-glass and service accounts. A group protects all
          its members. Every run checks this list first; an entry Argus can&apos;t find in the tenant stops the run. Break-glass
          entries are also the default for the Conditional Access guardrails when their own break-glass setting is empty.
        </p>

        {entries.length > 0 && (
          <div className="divide-y divide-border/40 rounded-lg border border-border/50">
            {entries.map((e, i) => {
              const r = resultFor(e);
              return (
                <div key={i} className="space-y-2 px-3.5 py-2.5" data-testid={`protected-row-${i}`}>
                  <div className="grid gap-2 sm:grid-cols-[110px_1fr_1fr_auto]">
                    <Select value={e.kind} onChange={(ev) => update(i, { kind: ev.target.value as Kind })} aria-label="Kind">
                      <option value="user">User</option>
                      <option value="group">Group</option>
                      <option value="app">App</option>
                    </Select>
                    <Input value={e.value} placeholder={PLACEHOLDER[e.kind]} onChange={(ev) => update(i, { value: ev.target.value })} aria-label="Account" />
                    <Input value={e.note ?? ""} placeholder="Note (optional)" onChange={(ev) => update(i, { note: ev.target.value })} aria-label="Note" />
                    <Button variant="ghost" size="sm" onClick={() => setEntries((list) => list.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </div>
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
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <Button variant="outline" size="sm" onClick={() => setEntries((list) => [...list, { kind: "user", value: "" }])} disabled={!loaded} data-testid="protected-add">
          Add account
        </Button>

        <div className="space-y-2 border-t border-border/50 pt-4">
          <Label className="mb-0">When an automation would change a protected account</Label>
          <Segmented<Mode>
            value={mode}
            onChange={(v) => {
              setMode(v);
              setMsg(null);
            }}
            options={[
              { value: "report", label: "Show it as skipped" },
              { value: "skip", label: "Skip quietly" },
            ]}
          />
          <p className="text-xs text-fg-muted/80">
            {mode === "report"
              ? "The run lists a report-only \"skipped: protected\" line for it, so you can see the protection worked."
              : "The run leaves it out; only the run summary says how many were skipped."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button size="sm" onClick={() => void save()} disabled={busy || !loaded} data-testid="protected-save">
            {busy ? "Working…" : "Save"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void check()} disabled={busy || !loaded || clean().length === 0} data-testid="protected-check">
            Check against the tenant
          </Button>
          {msg && <span className="text-xs text-fg-muted">{msg}</span>}
          {err && <span className="text-xs text-danger" data-testid="protected-error">{err}</span>}
        </div>
      </CardContent>
    </Card>
  );
}
