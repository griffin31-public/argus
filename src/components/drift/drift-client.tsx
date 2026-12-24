"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, Card, EmptyState, LinkButton } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { useCurrentUser } from "@/lib/use-current-user";
import { cn } from "@/lib/utils";
import { ACTIVE_SNAPSHOT_STATUSES, formatElapsedSince, type HumanDriftItem } from "@/lib/drift-human";
import type { DriftOverview } from "@/services/drift/overview";
import { DriftDrawer } from "./drift-drawer";

type StatusTab = "open" | "accepted" | "ignored" | "reverted" | "all";

const TABS: Array<{ id: StatusTab; label: string }> = [
  { id: "open", label: "Needs review" },
  { id: "accepted", label: "Approved" },
  { id: "ignored", label: "Ignored" },
  { id: "reverted", label: "Fixed" },
  { id: "all", label: "All" },
];

export function DriftClient({ initial }: { initial: DriftOverview }) {
  const router = useRouter();
  const params = useSearchParams();
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";

  const [data, setData] = useState<DriftOverview>(initial);
  const [tab, setTab] = useState<StatusTab>("open");
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get("item"));
  const [checking, setChecking] = useState(false);
  const [triaging, setTriaging] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const learningSnap = data.packs
    .map((p) => p.snapshot)
    .find((s): s is NonNullable<typeof s> => Boolean(s && ACTIVE_SNAPSHOT_STATUSES.has(s.status)));

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/drift");
      const body = await res.json();
      if (body.success) setData(body.data as DriftOverview);
    } catch {
      // keep last loaded data
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/drift")
      .then((r) => r.json())
      .then((body) => {
        if (active && body?.success) setData(body.data as DriftOverview);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // A link to another item (?item=) opens it, also while this page is already showing.
  const [seenParams, setSeenParams] = useState(params);
  if (seenParams !== params) {
    setSeenParams(params);
    const itemParam = params.get("item");
    if (itemParam) setSelectedId(itemParam);
  }

  const learningActive = Boolean(learningSnap);
  useEffect(() => {
    if (!learningActive) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(() => void reload(), 5000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [learningActive, reload]);

  async function runCheckNow() {
    setError(null);
    setChecking(true);
    try {
      const res = await fetch("/api/drift/check", { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not run drift check.");
        return;
      }
      await reload();
    } finally {
      setChecking(false);
    }
  }

  async function handleTriage(id: string, status: "accepted" | "ignored" | "reverted") {
    setError(null);
    setTriaging(true);
    try {
      const res = await fetch(`/api/drift/items/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not update drift item.");
        return;
      }
      setSelectedId(null);
      if (params.get("item")) router.replace("/drift", { scroll: false });
      await reload();
    } finally {
      setTriaging(false);
    }
  }

  const visibleItems: HumanDriftItem[] = data.items.filter((i) => tab === "all" || i.status === tab);
  const selectedItem = selectedId ? data.items.find((i) => i.id === selectedId) ?? null : null;
  const unmonitored = data.packs.filter((p) => p.missingMonitor);
  const hasBaseline = data.packs.some((p) => Boolean(p.baseline));

  return (
    <div className="space-y-5" data-testid="drift-workspace">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-fg-muted">
          {data.lastCheckedAt ? (
            <>
              Last checked <RelativeTime iso={data.lastCheckedAt} />
            </>
          ) : (
            "No checks recorded yet"
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton href="/jobs?tab=drift" variant="outline" size="sm" data-testid="drift-manage-jobs">
            Manage monitors in Jobs →
          </LinkButton>
          {isAdmin && data.configured && hasBaseline && (
            <Button
              type="button"
              variant="solid"
              size="sm"
              disabled={checking}
              onClick={() => void runCheckNow()}
              data-testid="drift-check-now"
            >
              {checking ? "Checking…" : "Check now"}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {unmonitored.length > 0 && (
        <div role="alert" data-testid="drift-unmonitored" className="rounded-lg border border-danger/30 bg-surface px-4 py-3 text-sm text-fg-2">
          <span className="font-medium text-danger">Microsoft isn&apos;t monitoring {unmonitored.map((p) => p.name).join(", ")}.</span>{" "}
          Changes there may not show here.{" "}
          <Link href="/jobs?tab=drift" className="text-primary-press underline">See why in Jobs</Link>
        </div>
      )}

      {!data.configured ? (
        <EmptyState
          title="Drift Monitoring is not connected yet"
          hint="Connect Microsoft 365 with Drift Monitoring permissions in Integrations to start watching your security setup."
          action={
            <LinkButton href="/settings/integrations" variant="solid" size="sm">
              Open Integrations
            </LinkButton>
          }
        />
      ) : !hasBaseline && data.items.length === 0 ? (
        learningSnap ? (
          <Card className="p-6" data-testid="drift-learning-banner">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm text-fg">
              <span className="font-medium">Learning your current Entra setup…</span>
              <span className="font-mono text-xs text-fg-muted">
                {formatElapsedSince(learningSnap.startedAt, nowMs)} elapsed · typically ~2 min
              </span>
            </div>
            <p className="mb-3 text-xs text-fg-muted">
              Argus is saving your starting settings in the background. You don&apos;t need to stay on this page.
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-bg">
              <div className="h-full w-2/3 animate-pulse rounded-full bg-primary/80" />
            </div>
          </Card>
        ) : (
          <EmptyState
            title="No drift monitors turned on yet"
            hint="Turn on a Drift pack in the Catalog so Argus learns your normal settings and starts watching."
            action={
              <LinkButton href="/catalog?type=drift" variant="solid" size="sm" data-testid="drift-browse-catalog">
                Browse drift packs in Catalog
              </LinkButton>
            }
          />
        )
      ) : (
        <>
          <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-border-subtle bg-surface-2 p-1" role="tablist">
            {TABS.map((t) => {
              const count = t.id === "open" ? ` (${data.counts.open})` : "";
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  data-testid={`drift-tab-${t.id}`}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    tab === t.id
                      ? "border border-border bg-surface-elevated text-fg"
                      : "text-fg-muted hover:text-fg",
                  )}
                >
                  {t.label}
                  {count}
                </button>
              );
            })}
          </div>

          {visibleItems.length === 0 ? (
            <Card className="p-8 text-center text-sm text-fg-muted">
              Nothing needs review here right now.
            </Card>
          ) : (
            <div className="space-y-2.5">
              {visibleItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  data-testid="drift-item-row"
                  className="flex w-full flex-wrap items-center justify-between gap-4 rounded-lg border border-border-subtle bg-surface px-5 py-4 text-left transition-colors hover:border-border-strong hover:bg-bg-subtle/70"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2.5">
                      <BarStatus tone={item.barTone}>{item.urgencyLabel}</BarStatus>
                      <span className="text-xs text-fg-muted">· {item.area}</span>
                    </div>
                    <div className="text-sm font-semibold text-fg">{item.headline}</div>
                    <div className="text-xs text-fg-muted">
                      Changed by {item.actor} · <RelativeTime iso={item.lastSeenAt} />
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <div className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-bg px-2.5 py-1 text-xs">
                      <span className="text-fg-muted line-through">{item.beforeHuman}</span>
                      <span className="text-fg-muted">→</span>
                      <span className="text-fg">{item.nowHuman}</span>
                    </div>
                    <span className="text-xs text-fg-muted">Review ›</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {selectedItem && (
        <DriftDrawer
          item={selectedItem}
          me={me}
          busy={triaging}
          onClose={() => {
            setSelectedId(null);
            if (params.get("item")) router.replace("/drift", { scroll: false });
          }}
          onTriage={(id, status) => void handleTriage(id, status)}
        />
      )}
    </div>
  );
}
