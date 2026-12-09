"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardContent, Input } from "@/components/ui/primitives";
import { ROLE_LABEL } from "@/lib/auth/roles";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { AddUser } from "./users/add-user";
import { NoticeBanner } from "./users/notice-banner";
import { UserPanel } from "./users/user-panel";
import { SidePanel } from "@/components/ui/side-panel";
import { STATUS_META, call, mailNotice, statusOf, type CallResult, type MailResult, type Notice, type UserRow } from "./users/types";

type SortKey = "email" | "role" | "joined" | "login" | "status";

const SORTS: Record<SortKey, (u: UserRow) => string> = {
  email: (u) => (u.email ?? u.username).toLowerCase(),
  role: (u) => u.role,
  joined: (u) => u.createdAt,
  login: (u) => u.lastLoginAt ?? "",
  status: (u) => statusOf(u),
};

const STATUS_BAR: Record<ReturnType<typeof statusOf>, string> = {
  active: "bg-success",
  invited: "bg-warning",
  disabled: "bg-fg-muted/50",
};

/** Users & roles (admin): who can sign in. Click a person to manage them in the side panel. */
export function UsersAdmin() {
  const me = useCurrentUser();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "email", dir: "asc" });
  // Whether Argus has a mailbox to send reset codes and one-time passwords from.
  const [canMail, setCanMail] = useState(true);

  const load = useCallback(async () => {
    const r = await call("/api/users");
    if (r.ok) setUsers(r.data as UserRow[]);
    else setNotice({ tone: "error", text: r.message ?? "Could not load users" });
  }, []);

  const isAdmin = me?.role === "admin";
  useEffect(() => {
    if (!isAdmin) return;
    void load();
    void call("/api/auth/providers").then((r) => {
      if (r.ok) setCanMail(Boolean((r.data as { passwordReset?: boolean }).passwordReset));
    });
  }, [isAdmin, load]);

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

  const all = users ?? [];
  const term = query.trim().toLowerCase();
  const shown = all.filter(
    (u) =>
      [u.username, u.displayName, u.email, u.recoveryEmail].some((v) => v?.toLowerCase().includes(term)),
  );
  const open = all.find((u) => u.id === selected);

  const sortKey = SORTS[sort.key];
  const rows = [...shown].sort((x, y) => {
    const a = sortKey(x), b = sortKey(y);
    return (a < b ? -1 : a > b ? 1 : 0) * (sort.dir === "asc" ? 1 : -1);
  });
  const header = (key: SortKey, label: string) => (
    <th className="px-3 py-2.5 font-medium" aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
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
      <p className="text-sm text-fg-muted">Who can sign in to Argus, and what each person can do.</p>
      {!canMail && (
        <p className="text-xs text-fg-muted" data-testid="users-no-sender">
          No sender mailbox is set up (Integrations), so Argus can&apos;t email passwords or reset codes.
        </p>
      )}
      {/* While the panel is open it shows the notice itself (the dialog covers the page). */}
      {!open && <NoticeBanner notice={notice} />}

      <div className="space-y-3 rounded-lg border border-border-subtle bg-surface p-3">
        <div className="flex flex-wrap items-center gap-3">
          <Input
            type="search"
            aria-label="Search users"
            placeholder="Search users…"
            className="h-9 w-full max-w-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            className="ml-auto shrink-0 whitespace-nowrap"
            onClick={() => setAdding(true)}
            data-testid="user-add-toggle"
          >
            Invite user
          </Button>
        </div>
        {adding && (
          <SidePanel title="Invite user" subtitle="Who can sign in to Argus" onClose={() => setAdding(false)} testId="user-add-panel">
            <AddUser
              onDone={async (n) => {
                setAdding(false);
                setNotice(n);
                await load();
              }}
            />
          </SidePanel>
        )}

        <div className="overflow-x-auto rounded-md border border-border-subtle">
          <p className="border-b border-border-subtle px-3 py-2.5 text-xs text-fg-muted">
            {rows.length} {rows.length === 1 ? "user" : "users"}
          </p>
          <table className="w-full text-sm" data-testid="users-table">
            <thead className="whitespace-nowrap border-b border-border-subtle text-left text-xs text-fg-muted">
              <tr>
                {header("email", "Email")}
                {header("role", "Role")}
                {header("joined", "Joined")}
                {header("login", "Last login")}
                {header("status", "Status")}
                <th className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {rows.map((u) => (
                <UserTableRow
                  key={u.id}
                  user={u}
                  self={u.username === me.username}
                  onOpen={() => {
                    setNotice(null);
                    setSelected(u.id);
                  }}
                  onReinvite={() =>
                    void call(`/api/users/${u.id}/invite`, { method: "POST" }).then((r) =>
                      setNotice(
                        r.ok
                          ? mailNotice(r.data as MailResult, `Invitation sent again to ${u.email ?? u.username}.`, "Invitation not resent")
                          : { tone: "error", text: r.message ?? "Failed" },
                      ),
                    )
                  }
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
      </div>

      {open && (
        <UserPanel
          key={open.id}
          user={open}
          self={open.username === me.username}
          canMail={canMail}
          notice={notice}
          setNotice={setNotice}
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
  onReinvite,
  onToggle,
}: {
  user: UserRow;
  self: boolean;
  onOpen: () => void;
  onReinvite: () => void;
  onToggle: () => void;
}) {
  const status = statusOf(u);
  return (
    <tr className="group cursor-pointer transition-colors hover:bg-bg-subtle/70" onClick={onOpen} data-testid={`user-row-${u.username}`}>
      <td className="px-3 py-3">
        {/* The keyboard way in: the whole row is also clickable. */}
        <button type="button" className="break-all text-left text-fg hover:underline" data-testid={`user-open-${u.username}`}>
          {u.email ?? u.username}
        </button>
        {self && <span className="ml-2 text-[12px] text-fg-muted">(you)</span>}
        {u.recoveryEmail && (
          <div className="mt-0.5 break-all text-[12px] text-fg-muted" data-testid={`user-recovery-${u.username}`}>
            Recovery: {u.recoveryEmail}
          </div>
        )}
      </td>
      <td className="px-3 py-3 text-fg">{ROLE_LABEL[u.role]}</td>
      <td className="whitespace-nowrap px-3 py-3 text-fg">{day(u.createdAt)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-fg">{day(u.lastLoginAt)}</td>
      <td className="px-3 py-3">
        <span className="inline-flex items-center gap-2 text-fg" data-testid={`user-status-${u.username}`}>
          <span aria-hidden className={cn("h-4 w-0.5 rounded-full", STATUS_BAR[status])} />
          {STATUS_META[status].label}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right text-sm">
        {/* Always there, quiet until the row is hovered or focused. */}
        <span className="inline-flex gap-4 text-fg-muted/60 transition-colors group-focus-within:text-fg-muted group-hover:text-fg-muted">
          <RowAction label="Edit" onClick={onOpen} testId={`user-row-edit-${u.username}`} />
          {status === "invited" && <RowAction label="Re-invite" onClick={onReinvite} testId={`user-row-reinvite-${u.username}`} />}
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
