"use client";

import { useCallback, useEffect, useState } from "react";
import { IconPlus } from "@/components/icons";
import { Button, Card, CardContent, Input } from "@/components/ui/primitives";
import { ROLE_LABEL } from "@/lib/auth/roles";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { AddUser } from "./users/add-user";
import { NoticeBanner } from "./users/notice-banner";
import { UserPanel } from "./users/user-panel";
import { STATUS_META, call, statusOf, type CallResult, type Notice, type UserRow } from "./users/types";
import { ROW_ACTIONS } from "@/components/ui/table";
import { ShowMoreFooter, useShowMore } from "@/components/ui/show-more";

type SortKey = "user" | "role" | "joined" | "login" | "status";

const SORTS: Record<SortKey, (u: UserRow) => string> = {
  user: (u) => u.username,
  role: (u) => u.role,
  joined: (u) => u.createdAt,
  login: (u) => u.lastLoginAt ?? "",
  status: (u) => statusOf(u),
};

const STATUS_BAR: Record<ReturnType<typeof statusOf>, string> = {
  active: "bg-success",
  pending: "bg-warning",
  disabled: "bg-fg-muted/50",
};

/** Users (admin): who can sign in. Click a person to manage them in the side panel. */
export function UsersAdmin() {
  const me = useCurrentUser();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "user", dir: "asc" });

  const load = useCallback(() => call("/api/users").then((r) => {
    if (r.ok) setUsers(r.data as UserRow[]);
    setLoadError(r.ok ? null : r.message ?? "Request failed");
  }), []);

  const isAdmin = me?.role === "admin";
  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  const all = users ?? [];
  const term = query.trim().toLowerCase();
  const shown = all.filter(
    (u) =>
      [u.username, u.displayName, u.email].some((v) => v?.toLowerCase().includes(term)),
  );
  const open = all.find((u) => u.id === selected);

  const sortKey = SORTS[sort.key];
  const rows = [...shown].sort((x, y) => {
    const a = sortKey(x), b = sortKey(y);
    return (a < b ? -1 : a > b ? 1 : 0) * (sort.dir === "asc" ? 1 : -1);
  });
  const page = useShowMore(rows, `${term}|${sort.key}|${sort.dir}`);

  if (!me) return <p className="text-sm text-fg-muted">Loading…</p>;
  if (!isAdmin) {
    return (
      <Card data-testid="users-not-admin">
        <CardContent className="py-6 text-sm text-fg-muted">
          Only admins can manage users. Your role is <span className="font-medium text-fg">{ROLE_LABEL[me.role]}</span>.
        </CardContent>
      </Card>
    );
  }

  async function act(fn: () => Promise<CallResult>, success: string) {
    const r = await fn();
    setNotice(r.ok ? { tone: "ok", text: success } : { tone: "error", text: r.message ?? "Failed" });
    if (r.ok) await load();
    return r;
  }

  const header = (key: SortKey, label: string, narrowHidden = false) => (
    <th className={cn("px-3 py-2.5 font-medium", narrowHidden && "max-sm:hidden")} aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="inline-flex items-center gap-1 hover:text-fg"
        onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === "asc" ? "desc" : "asc" }))}
      >
        {label}
        <span aria-hidden className="text-[11px] text-fg-muted/70">{sort.key === key ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}</span>
      </button>
    </th>
  );

  return (
    <div className="space-y-4" data-testid="users-admin">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">Who can sign in to Argus, and what each person can do.</p>
        <Button variant="solid" className="shrink-0 whitespace-nowrap" onClick={() => setAdding(true)} data-testid="user-add-toggle">
          <IconPlus className="h-3.5 w-3.5" /> Add user
        </Button>
      </div>
      {/* While the panel is open it shows the notice itself (the dialog covers the page). */}
      {!open && <NoticeBanner notice={notice} />}
      {loadError && (
        <div className="flex flex-wrap items-center gap-3" role="alert" data-testid="users-load-error">
          <p className="text-sm text-danger">Could not load users: {loadError}</p>
          <Button variant="outline" size="sm" onClick={() => { setLoadError(null); void load(); }}>Retry</Button>
        </div>
      )}
      {adding && <AddUser onClose={() => setAdding(false)} onDone={load} />}

      {(users || !loadError) && <div className="overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-sm">
        <div className="border-b border-border-subtle p-3">
          <Input
            type="search"
            aria-label="Search users"
            placeholder="Search users…"
            className="w-full max-w-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="relative overflow-x-auto">
          <p className="border-b border-border-subtle px-3 py-2.5 font-mono text-xs text-fg-muted" data-testid={users ? "users-count" : undefined}>
            {users ? `${rows.length} ${rows.length === 1 ? "user" : "users"}` : "Loading…"}
          </p>
          <table className="w-full text-sm" data-testid="users-table">
            <thead className="whitespace-nowrap border-b border-border-subtle text-left text-xs text-fg-muted">
              <tr>
                {header("user", "User")}
                {header("role", "Role")}
                {header("joined", "Joined", true)}
                {header("login", "Last login", true)}
                {header("status", "Status")}
                <th className="px-3 py-2.5 max-sm:hidden"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {page.visible.map((u) => (
                <UserTableRow
                  key={u.id}
                  user={u}
                  self={u.username === me.username}
                  onOpen={() => {
                    setNotice(null);
                    setSelected(u.id);
                  }}
                  onToggle={() =>
                    void act(
                      () => call(`/api/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ disabled: !u.disabledAt }) }),
                      `${u.displayName ?? u.username} ${u.disabledAt ? "activated" : "disabled"}.`,
                    )
                  }
                />
              ))}
              {users && rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-xs text-fg-muted">No users match.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <ShowMoreFooter shown={page.shown} total={page.total} onMore={page.more} testId="users-more" />
      </div>}

      {open && (
        <UserPanel
          key={open.id}
          user={open}
          self={open.username === me.username}
          notice={notice}
          act={act}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function RowAction({ label, onClick, testId, danger }: { label: string; onClick: () => void; testId: string; danger?: boolean }) {
  return (
    <button
      type="button"
      className={cn("font-medium hover:text-fg", danger && "hover:text-danger")}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      data-testid={testId}
    >
      {label}
    </button>
  );
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const day = (iso: string | null) => (iso ? DATE.format(new Date(iso)) : "");

function UserTableRow({
  user: u,
  self,
  onOpen,
  onToggle,
}: {
  user: UserRow;
  self: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const status = statusOf(u);
  return (
    <tr className="group cursor-pointer transition-colors hover:bg-bg-subtle/70" onClick={onOpen} data-testid={`user-row-${u.username}`}>
      <td className="px-3 py-3">
        {/* The keyboard way in: the whole row is also clickable. */}
        <button type="button" className="break-all text-left text-fg hover:underline" data-testid={`user-open-${u.username}`}>
          {u.displayName ?? u.username}
        </button>
        {self && <span className="ml-2 text-[12px] text-fg-muted">(you)</span>}
        {(u.displayName || u.email) && (
          <div className="mt-0.5 break-all text-[12px] text-fg-muted">
            {[u.displayName ? u.username : null, u.email].filter(Boolean).join(" · ")}
          </div>
        )}
      </td>
      <td className="px-3 py-3 text-fg">{ROLE_LABEL[u.role]}</td>
      <td className="whitespace-nowrap px-3 py-3 text-fg max-sm:hidden">{day(u.createdAt)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-fg max-sm:hidden">{day(u.lastLoginAt)}</td>
      <td className="px-3 py-3">
        <span className="inline-flex items-center gap-2 text-fg" data-testid={`user-status-${u.username}`}>
          <span aria-hidden className={cn("h-4 w-0.5 rounded-full", STATUS_BAR[status])} />
          {STATUS_META[status].label}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right text-sm max-sm:hidden">
        {/* Shown when the row is hovered or focused. On a phone the row opens the panel, which has the same actions. */}
        <span className={cn("inline-flex gap-4 text-fg-muted", ROW_ACTIONS)}>
          <RowAction label="Edit" onClick={onOpen} testId={`user-row-edit-${u.username}`} />
          {!self && (
            <RowAction
              label={u.disabledAt ? "Activate" : "Disable"}
              onClick={onToggle}
              testId={`user-row-toggle-${u.username}`}
              danger={!u.disabledAt}
            />
          )}
        </span>
      </td>
    </tr>
  );
}
