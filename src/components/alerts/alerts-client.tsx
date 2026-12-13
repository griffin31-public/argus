"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, EmptyState, LinkButton } from "@/components/ui/primitives";
import { IconPlus } from "@/components/icons";
import { ROW_LINK, TD, TH } from "@/components/ui/table";
import { call, type UserRow } from "@/components/users/types";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { AlertPanel } from "./alert-panel";
import { WHEN_LABEL, coversLabel, type Alert } from "./types";

/** The page's main action, top right (admins only). */
export function NewAlertButton() {
  const me = useCurrentUser();
  if (me?.role !== "admin") return null;
  return (
    <LinkButton href="/alerts?new=1" variant="solid" size="sm" scroll={false} data-testid="alert-new">
      <IconPlus className="h-3.5 w-3.5" /> New alert
    </LinkButton>
  );
}

/** "Ada, ops@contoso.com +2". Viewers can't read users, so they see a count instead of names. */
function peopleLabel(a: Alert, names: Map<string, string> | null): string {
  const people = [
    ...(names ? a.userIds.map((id) => names.get(id)).filter((n): n is string => Boolean(n)) : []),
    ...a.emails,
  ];
  const unnamed = names ? 0 : a.userIds.length;
  const head = people.slice(0, 2).join(", ");
  const rest = people.length - 2 + unnamed;
  if (!head) return unnamed > 0 ? `${unnamed} ${unnamed === 1 ? "user" : "users"}` : "Nobody";
  return rest > 0 ? `${head} +${rest}` : head;
}

/** Alerts list (DESIGN.md → Alerts): one table; a row or `?edit=<id>` / `?new=1` opens the side panel. */
export function AlertsClient() {
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [names, setNames] = useState<Map<string, string> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await call("/api/alerts");
    if (r.ok) setAlerts(r.data as Alert[]);
    else setLoadError(r.message ?? "Could not load alerts");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    void call("/api/users").then((r) => {
      if (r.ok) setNames(new Map((r.data as UserRow[]).map((u) => [u.id, u.displayName ?? u.username])));
    });
  }, [isAdmin]);

  const go = (q: string) => router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  const editId = params.get("edit");
  const creating = params.get("new") === "1";
  const editing = editId ? alerts?.find((a) => a.id === editId) : undefined;
  const panelOpen = isAdmin && (creating || Boolean(editing));

  return (
    <div className="space-y-4" data-testid="alerts-page">
      {loadError && <p className="text-sm text-danger">{loadError}</p>}

      {alerts && alerts.length === 0 ? (
        <EmptyState
          title="No alerts yet"
          hint="Without an alert, jobs still run but email nobody."
          action={
            isAdmin && (
              <Button variant="solid" size="sm" onClick={() => go("new=1")}>
                New alert
              </Button>
            )
          }
        />
      ) : (
        <section className="overflow-x-auto rounded-lg border border-border-subtle bg-surface shadow-sm">
          <table className="w-full text-sm" data-testid="alerts-table">
            <thead className="border-b border-border-subtle">
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>Covers</th>
                <th className={TH}>People</th>
                <th className={TH}>When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {(alerts ?? []).map((a) => (
                <tr
                  key={a.id}
                  data-testid={`alert-row-${a.name}`}
                  className={cn(isAdmin && ROW_LINK)}
                  onClick={isAdmin ? () => go(`edit=${encodeURIComponent(a.id)}`) : undefined}
                >
                  <td className={TD}>
                    {isAdmin ? (
                      <button type="button" className="text-left text-fg hover:underline">
                        {a.name}
                      </button>
                    ) : (
                      <span className="text-fg">{a.name}</span>
                    )}
                  </td>
                  <td className={cn(TD, "text-fg-2")}>{coversLabel(a.covers)}</td>
                  <td className={cn(TD, "max-w-xs truncate text-fg-2")}>
                    {peopleLabel(a, names)}
                  </td>
                  <td className={cn(TD, "text-fg-2")}>{WHEN_LABEL[a.when]}</td>
                </tr>
              ))}
              {alerts === null && !loadError && (
                <tr>
                  <td colSpan={4} className={cn(TD, "text-fg-muted")}>
                    Loading…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {panelOpen && (
        <AlertPanel
          key={editing?.id ?? "new"}
          alert={editing ?? null}
          onClose={() => go("")}
          onSaved={() => {
            go("");
            void load();
          }}
        />
      )}
    </div>
  );
}
