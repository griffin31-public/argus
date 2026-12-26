"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { BarStatus, type BarTone } from "@/components/ui/bar-status";
import { RelativeTime } from "@/components/ui/relative-time";
import { ROLES, ROLE_DESCRIPTION, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { ROW_ACTIONS } from "@/components/ui/table";

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  role: Role;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: "active" | "expired" | "revoked" | "creator_inactive";
  roleLowered: boolean;
}

type Notice = { tone: "ok" | "error"; text: string } | null;

const STATUS_META: Record<TokenRow["status"], { label: string; tone: BarTone }> = {
  active: { label: "Active", tone: "ok" },
  expired: { label: "Expired", tone: "warn" },
  revoked: { label: "Revoked", tone: "muted" },
  creator_inactive: { label: "Stopped", tone: "warn" },
};

const EXPIRY_OPTIONS: { value: string; label: string }[] = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "180 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "No expiry" },
];

async function call(url: string, init?: RequestInit): Promise<{ ok: boolean; data?: unknown; message?: string }> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const b = await res.json().catch(() => ({}));
  if (b.success) return { ok: true, data: b.data };
  const field = b.error?.fields ? (Object.values(b.error.fields)[0] as string) : undefined;
  return { ok: false, message: field ?? b.error?.message ?? `Request failed (${res.status})` };
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** Settings → API (admin): create, list and revoke API tokens; link to the OpenAPI spec. */
export function ApiTokensAdmin() {
  const me = useCurrentUser();
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ token: string; name: string } | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

  const load = useCallback(() => call("/api/api-tokens").then((r) => {
    if (r.ok) setTokens(r.data as TokenRow[]);
    else setNotice({ tone: "error", text: r.message ?? "Could not load API tokens" });
  }), []);

  const isAdmin = me?.role === "admin";
  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!me) return <p className="text-sm text-fg-muted">Loading…</p>;
  if (!isAdmin) {
    return (
      <Card data-testid="api-tokens-not-admin">
        <CardContent className="py-6 text-sm text-fg-muted">
          Only admins can manage API tokens. Your role is <span className="font-medium text-fg">{ROLE_LABEL[me.role]}</span>.
        </CardContent>
      </Card>
    );
  }

  const active = (tokens ?? []).filter((t) => t.status === "active");
  const inactive = (tokens ?? []).filter((t) => t.status !== "active");

  return (
    <div className="space-y-6">
      <Card data-testid="api-tokens-admin">
        <CardHeader>
          <CardTitle>API tokens</CardTitle>
          <Button
            size="sm"
            variant="solid"
            className="shrink-0 whitespace-nowrap"
            onClick={() => {
              setAdding((v) => !v);
              setCreated(null);
            }}
            data-testid="api-token-add-toggle"
          >
            {adding ? "Cancel" : "Create token"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-fg-muted">
            Tokens let scripts and other systems call the Argus API at <code className="font-mono">/api/v1</code>. Each token
            has its own role and can be revoked at any time. Send it as{" "}
            <code className="font-mono">Authorization: Bearer argus_pat_…</code>.
          </p>

          {adding && (
            <CreateToken
              onCreated={async (token, name) => {
                setAdding(false);
                setCreated({ token, name });
                setNotice(null);
                await load();
              }}
            />
          )}

          {created && <NewTokenReveal token={created.token} name={created.name} onDone={() => setCreated(null)} />}

          {notice && (
            <div
              role="status"
              data-testid="api-tokens-notice"
              className={cn(
                "rounded-lg border px-3 py-2 text-xs",
                notice.tone === "ok" && "border-success/30 bg-success/5 text-fg",
                notice.tone === "error" && "border-danger/30 bg-danger/5 text-danger",
              )}
            >
              {notice.text}
            </div>
          )}

          {tokens && tokens.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-subtle px-3 py-6 text-center text-xs text-fg-muted" data-testid="api-tokens-empty">
              No API tokens yet.
            </p>
          ) : (
            <div className="relative overflow-x-auto rounded-lg border border-border-subtle bg-surface">
              <table className="w-full text-sm" data-testid="api-tokens-table">
                <thead className="whitespace-nowrap border-b border-border-subtle text-left text-xs text-fg-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Token</th>
                    <th className="px-3 py-2 font-medium">Role</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Expires</th>
                    <th className="px-3 py-2 font-medium">Last used</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {[...active, ...inactive].map((t) => (
                    <tr key={t.id} data-testid={`api-token-row-${t.id}`} className={cn("group transition-colors hover:bg-bg-subtle/70", t.status !== "active" && "opacity-70")}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-fg">{t.name}</div>
                        <div className="text-[12px] text-fg-muted">
                          <span className="font-mono">{t.prefix}…</span> · created {fmtDate(t.createdAt)}
                          {t.createdBy ? ` by ${t.createdBy}` : ""}
                        </div>
                        {t.status === "active" && t.roleLowered && (
                          <div className="text-[12px] text-fg-muted">Lowered with the account that created it, now a {ROLE_LABEL[t.role]}.</div>
                        )}
                        {t.status === "creator_inactive" && (
                          <div className="text-[12px] text-fg-muted">Stopped because the account that created it is disabled or removed.</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-fg" title={ROLE_DESCRIPTION[t.role]}>
                        {ROLE_LABEL[t.role]}
                      </td>
                      <td className="px-3 py-2.5">
                        <BarStatus tone={STATUS_META[t.status].tone} testId={`api-token-status-${t.id}`}>
                          {STATUS_META[t.status].label}
                        </BarStatus>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-fg-muted">
                        {t.revokedAt ? "—" : t.expiresAt ? fmtDate(t.expiresAt) : "Never"}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-fg-muted">
                        {t.lastUsedAt ? <RelativeTime iso={t.lastUsedAt} /> : "Never"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end whitespace-nowrap text-xs">
                          {(t.status === "active" || t.status === "creator_inactive") &&
                            (confirmRevoke === t.id ? (
                              <button
                                type="button"
                                className="font-medium text-danger"
                                data-testid={`api-token-revoke-confirm-${t.id}`}
                                onClick={async () => {
                                  setConfirmRevoke(null);
                                  const r = await call(`/api/api-tokens/${t.id}`, { method: "DELETE" });
                                  setNotice(
                                    r.ok
                                      ? { tone: "ok", text: `${t.name} was revoked. It stops working right away.` }
                                      : { tone: "error", text: r.message ?? "Could not revoke the token" },
                                  );
                                  if (r.ok) await load();
                                }}
                              >
                                Confirm revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={`text-fg-muted hover:text-danger ${ROW_ACTIONS}`}
                                data-testid={`api-token-revoke-${t.id}`}
                                onClick={() => setConfirmRevoke(t.id)}
                              >
                                Revoke
                              </button>
                            ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card data-testid="api-docs-card">
        <CardHeader>
          <CardTitle>API reference</CardTitle>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="shrink-0 whitespace-nowrap text-xs font-medium text-primary hover:underline"
            data-testid="api-openapi-link"
          >
            openapi.json
          </a>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-fg-muted">
          <p>
            The OpenAPI 3.1 description lists every endpoint under <code className="font-mono">/api/v1</code>, its request
            body and the minimum token role. Import it into Postman, Insomnia or a client generator.
          </p>
          <pre className="overflow-x-auto rounded-lg border border-border-subtle bg-surface-2/40 p-3 font-mono text-[12px] text-fg">
            {`curl -H "Authorization: Bearer $ARGUS_TOKEN" \\\n  ${typeof window === "undefined" ? "" : window.location.origin}/api/v1/jobs`}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

function CreateToken({ onCreated }: { onCreated: (token: string, name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [expiry, setExpiry] = useState("90");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await call("/api/api-tokens", {
      method: "POST",
      body: JSON.stringify({ name, role, expiresInDays: expiry === "never" ? null : Number(expiry) }),
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.message ?? "Could not create the token");
      return;
    }
    await onCreated((r.data as { token: string }).token, name.trim());
  }

  return (
    <form onSubmit={submit} data-testid="api-token-form" className="space-y-3 rounded-lg border border-border-subtle bg-surface-2/30 p-3">
      <div className="space-y-3">
        <div>
          <Label htmlFor="token-name">Name</Label>
          <Input
            id="token-name"
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Monitoring script"
            data-testid="api-token-name"
          />
        </div>
        <div>
          <Label htmlFor="token-role">Role</Label>
          <Select id="token-role" value={role} onChange={(e) => setRole(e.target.value as Role)} data-testid="api-token-role">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="token-expiry">Expires</Label>
          <Select id="token-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)} data-testid="api-token-expiry">
            {EXPIRY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="solid" disabled={busy || !name.trim()} data-testid="api-token-submit">
          {busy ? "Creating…" : "Create"}
        </Button>
      </div>
      <p className="text-[12px] text-fg-muted" data-testid="api-token-role-hint">
        {ROLE_LABEL[role]}: {ROLE_DESCRIPTION[role]}
        {expiry === "never" && " A token without expiry works until you revoke it."}
      </p>
      {error && <p className="text-xs text-danger">{error}</p>}
    </form>
  );
}

function NewTokenReveal({ token, name, onDone }: { token: string; name: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-success/30 bg-success/5 p-3" data-testid="api-token-created">
      <p className="text-xs text-fg">
        <span className="font-medium">{name}</span>{" "}is ready. Copy it now: Argus keeps only a hash, so you won&apos;t see it
        again.
      </p>
      <div className="flex gap-2">
        <Input readOnly value={token} className="font-mono text-xs" data-testid="api-token-value" onFocus={(e) => e.target.select()} />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-auto shrink-0"
          onClick={() => {
            void navigator.clipboard?.writeText(token).then(() => setCopied(true)).catch(() => undefined);
          }}
          data-testid="api-token-copy"
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-auto shrink-0" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
