"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PanelSection } from "@/components/ui/side-panel";
import { call } from "@/components/users/types";
import { useCurrentUser } from "@/lib/use-current-user";
import { KIND_PLURAL, WHEN_LABEL, covers, type Alert, type AlertKind } from "./types";

function useAlerts() {
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  useEffect(() => {
    let active = true;
    fetch("/api/alerts")
      .then((r) => r.json())
      .then((b) => active && setAlerts(b.success ? (b.data as Alert[]) : []))
      .catch(() => active && setAlerts([]));
    return () => {
      active = false;
    };
  }, []);
  return [alerts, setAlerts] as const;
}

function AlertLinks({ alerts }: { alerts: Alert[] }) {
  return (
    <ul className="space-y-1 text-sm">
      {alerts.map((a) => (
        <li key={a.id}>
          <Link href={`/alerts?edit=${encodeURIComponent(a.id)}`} className="text-primary-press hover:underline">
            {a.name}
          </Link>
          <span className="text-fg-muted"> · {WHEN_LABEL[a.when]}</span>
        </li>
      ))}
    </ul>
  );
}

const link = "text-primary-press hover:underline";

/** Sets one alert's picks for `kind` (`covers.ids[kind]`). */
function putWith(a: Alert, kind: AlertKind, ids: string[]) {
  return call(`/api/alerts/${encodeURIComponent(a.id)}`, { method: "PUT", body: JSON.stringify({ covers: { ...a.covers, ids: { ...a.covers.ids, [kind]: ids } } }) });
}

/**
 * After creating a report, automation or investigation: add it to the alerts ticked on its form.
 * Returns an error to show, or null.
 */
export async function addToAlerts(kind: AlertKind, id: string, alertIds: string[]): Promise<string | null> {
  if (alertIds.length === 0) return null;
  const r = await call("/api/alerts");
  if (!r.ok) return `Saved, but could not add it to its alerts: ${r.message ?? "no answer"}`;
  for (const a of (r.data as Alert[]).filter((x) => alertIds.includes(x.id))) {
    const p = await putWith(a, kind, [...(a.covers.ids[kind] ?? []), id]);
    if (!p.ok) return `Saved, but could not add it to "${a.name}": ${p.message ?? "no answer"}`;
  }
  return null;
}

/**
 * "Email" section for a report, automation or investigation panel (DESIGN.md → Alerts): every
 * alert as a checkbox. Ticking one adds this item to the alert's picks at once (no Save); an
 * alert covering every job or the whole kind shows ticked and locked. `id` is undefined for
 * something not saved yet: then the ticks go to `picked` and the form calls `addToAlerts`
 * after it creates the item.
 */
export function CoveringAlerts({
  kind,
  id,
  picked = [],
  onPickedChange,
}: {
  kind: AlertKind;
  id?: string;
  picked?: string[];
  onPickedChange?: (alertIds: string[]) => void;
}) {
  const [alerts, setAlerts] = useAlerts();
  const canEdit = useCurrentUser()?.role === "admin";
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const locked = (a: Alert) => a.covers.all || a.covers.kinds.includes(kind);
  const ticked = (a: Alert) => (id ? covers(a, kind, id) : locked(a) || picked.includes(a.id));

  async function toggle(a: Alert) {
    if (!id) return onPickedChange?.(picked.includes(a.id) ? picked.filter((x) => x !== a.id) : [...picked, a.id]);
    const cur = a.covers.ids[kind] ?? [];
    setBusy(true);
    setStatus(null);
    const r = await putWith(a, kind, cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
    setBusy(false);
    if (!r.ok) return setStatus({ ok: false, text: r.message ?? "Could not save." });
    setAlerts((list) => list?.map((x) => (x.id === a.id ? (r.data as Alert) : x)) ?? null);
    setStatus({ ok: true, text: "Saved." });
  }

  const newAlert = canEdit && (
    <Link href="/alerts?new=1" className={link} data-testid="covering-alerts-new">
      + New alert
    </Link>
  );

  return (
    <PanelSection title="Email">
      <div data-testid="covering-alerts" className="space-y-2 text-sm">
        {alerts === null ? (
          <p className="text-fg-muted">Loading…</p>
        ) : alerts.length === 0 ? (
          <p className="text-fg-muted">No alerts yet.</p>
        ) : (
          <>
            <ul className="space-y-1">
              {alerts.map((a) => {
                const isLocked = locked(a);
                const box = `covering-alert-${a.id}`;
                return (
                  <li key={a.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id={box}
                      aria-label={a.name}
                      checked={ticked(a)}
                      disabled={!canEdit || busy || isLocked || (!id && !onPickedChange)}
                      onChange={() => void toggle(a)}
                      data-testid={box}
                    />
                    <span>
                      {isLocked || !canEdit ? (
                        <Link href={`/alerts?edit=${encodeURIComponent(a.id)}`} className={link}>
                          {a.name}
                        </Link>
                      ) : (
                        <label htmlFor={box} className="cursor-pointer text-fg">
                          {a.name}
                        </label>
                      )}
                      <span className="text-fg-muted">
                        {" "}
                        · {WHEN_LABEL[a.when]}
                        {isLocked && (a.covers.all ? " · covers every job" : ` · covers all ${KIND_PLURAL[kind]}`)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            {id && !alerts.some(ticked) && <p className="text-fg-muted">No alert covers this job, so it runs and emails nobody.</p>}
          </>
        )}
        {status && (
          <p role="status" className={status.ok ? "text-fg-muted" : "text-danger"} data-testid="covering-alerts-status">
            {status.text}
          </p>
        )}
        {newAlert}
      </div>
    </PanelSection>
  );
}

/** Read-only "Alerts" section for a user's panel: the alerts that email this person. */
export function UserAlerts({ userId }: { userId: string }) {
  const [alerts] = useAlerts();
  const mine = alerts?.filter((a) => a.userIds.includes(userId)) ?? [];
  return (
    <PanelSection title="Alerts">
      <div data-testid="user-alerts" className="text-sm">
        {alerts === null ? (
          <p className="text-fg-muted">Loading…</p>
        ) : mine.length > 0 ? (
          <AlertLinks alerts={mine} />
        ) : (
          <p className="text-fg-muted">
            In no alert. Add them on the <Link href="/alerts" className="text-primary-press hover:underline">Alerts</Link> page.
          </p>
        )}
      </div>
    </PanelSection>
  );
}
