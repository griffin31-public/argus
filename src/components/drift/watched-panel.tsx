"use client";

import { useEffect, useState } from "react";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, Card } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { ACTIVE_SNAPSHOT_STATUSES, formatElapsedSince } from "@/lib/drift-human";
import { BaselineDrawer } from "./baseline-drawer";
import type { DriftPackView } from "@/services/drift/overview";
import type { SnapshotResponse } from "@/services/drift/baseline";

export function WatchedPanel({
  packs,
  configured,
  isAdmin,
  onUpdated,
  onBack,
}: {
  packs: DriftPackView[];
  configured: boolean;
  isAdmin: boolean;
  onUpdated: () => Promise<void>;
  onBack: () => void;
}) {
  const [busyPack, setBusyPack] = useState<string | null>(null);
  const [snapByPack, setSnapByPack] = useState<Record<string, SnapshotResponse | null>>(() =>
    Object.fromEntries(packs.map((p) => [p.id, p.snapshot])),
  );
  const [reviewPack, setReviewPack] = useState<DriftPackView | null>(null);
  const [approving, setApproving] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const hasRunning = Object.values(snapByPack).some((s) => Boolean(s && ACTIVE_SNAPSHOT_STATUSES.has(s.status)));

  useEffect(() => {
    if (!hasRunning) return;
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [hasRunning]);

  // Poll any active snapshot jobs every 4 seconds until they complete or auto-approve.
  useEffect(() => {
    const activeIds = Object.entries(snapByPack)
      .filter(([, s]) => s && ACTIVE_SNAPSHOT_STATUSES.has(s.status))
      .map(([id]) => id);
    if (activeIds.length === 0) return;

    const timer = window.setTimeout(async () => {
      let approvedAny = false;
      for (const id of activeIds) {
        try {
          const res = await fetch(`/api/drift/packs/${id}/snapshot`);
          const body = await res.json();
          if (body.success) {
            const snap = body.data as SnapshotResponse | null;
            if (!snap || snap.status === "approved") {
              approvedAny = true;
              setSnapByPack((prev) => ({ ...prev, [id]: null }));
            } else {
              setSnapByPack((prev) => ({ ...prev, [id]: snap }));
            }
          }
        } catch {
          // ignore transient poll errors
        }
      }
      if (approvedAny) await onUpdated();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [snapByPack, onUpdated]);

  async function startSnapshot(pack: DriftPackView) {
    setError(null);
    setBusyPack(pack.id);
    try {
      const res = await fetch(`/api/drift/packs/${pack.id}/snapshot`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not start snapshot.");
        return;
      }
      setSnapByPack((prev) => ({ ...prev, [pack.id]: body.data as SnapshotResponse }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start snapshot.");
    } finally {
      setBusyPack(null);
    }
  }

  async function toggleEnabled(pack: DriftPackView) {
    setError(null);
    setBusyPack(pack.id);
    try {
      const res = await fetch(`/api/drift/packs/${pack.id}/toggle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !pack.enabled }),
      });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not update pack.");
        return;
      }
      await onUpdated();
    } finally {
      setBusyPack(null);
    }
  }

  async function approveBaseline() {
    if (!reviewPack) return;
    setError(null);
    setApproving(true);
    try {
      const res = await fetch(`/api/drift/packs/${reviewPack.id}/baseline`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not approve baseline.");
        return;
      }
      setSnapByPack((prev) => ({ ...prev, [reviewPack.id]: null }));
      setReviewPack(null);
      await onUpdated();
    } finally {
      setApproving(false);
    }
  }

  const activeSnap = reviewPack ? snapByPack[reviewPack.id] : null;

  return (
    <div className="space-y-4" data-testid="drift-watched-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          Argus compares your live tenant against your last approved setup.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          ← Back to changes
        </Button>
      </div>

      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {packs.map((pack) => {
        const snap = snapByPack[pack.id];
        const snapRunning = Boolean(snap && ACTIVE_SNAPSHOT_STATUSES.has(snap.status));
        const snapReady = Boolean(snap && !ACTIVE_SNAPSHOT_STATUSES.has(snap.status) && snap.groups && snap.groups.length > 0);
        const elapsed = snap ? formatElapsedSince(snap.startedAt, nowMs) : null;

        return (
          <div key={pack.id} className="space-y-3">
            {snapRunning && (
              <Card className="p-4" data-testid={`drift-snapshot-progress-${pack.id}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-2">
                  <span>
                    {snap?.autoApprove
                      ? "Learning your current Entra setup (typically ~2 min)… You don't need to stay on this page."
                      : "Reading Entra security settings (typically ~2 minutes)…"}
                  </span>
                  <span className="font-mono text-fg-muted">{elapsed} elapsed</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-bg">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-primary/80" />
                </div>
              </Card>
            )}

            {snap?.error && (
              <p className="text-sm text-danger" role="alert">
                {snap.error}
              </p>
            )}

            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold text-fg">{pack.name}</h2>
                  <span className="text-xs text-fg-muted">{pack.workloadLabel}</span>
                  <BarStatus tone={pack.enabled ? "ok" : "muted"}>
                    {pack.enabled ? "Active" : "Paused"}
                  </BarStatus>
                  {pack.baseline && (
                    <span className="text-xs text-fg-muted">
                      Saved normal: <RelativeTime iso={pack.baseline.approvedAt} />
                    </span>
                  )}
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2">
                    {pack.baseline && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busyPack === pack.id}
                        onClick={() => void toggleEnabled(pack)}
                      >
                        {pack.enabled ? "Pause" : "Resume"}
                      </Button>
                    )}
                    {snapReady ? (
                      <Button
                        type="button"
                        variant="solid"
                        size="sm"
                        onClick={() => setReviewPack(pack)}
                        data-testid={`drift-review-snapshot-${pack.id}`}
                      >
                        Review &amp; approve ({snap?.resourceCount ?? 0})
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="solid"
                        size="sm"
                        disabled={!configured || snapRunning || busyPack === pack.id}
                        onClick={() => void startSnapshot(pack)}
                        data-testid={`drift-snapshot-${pack.id}`}
                      >
                        {snapRunning ? "Reading settings…" : "Save current settings as normal"}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="divide-y divide-border-subtle">
                {pack.watched.groups.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                    <div>
                      <div className="text-fg">{g.title}</div>
                      <div className="text-xs text-fg-muted">{g.description}</div>
                    </div>
                    <span className="text-xs text-fg-muted">{g.cadence}</span>
                  </div>
                ))}
              </div>
              {pack.setupNote && (
                <div className="border-t border-border-subtle bg-bg/50 px-5 py-2.5 text-xs text-fg-muted">
                  <span className="font-medium text-fg-2">Microsoft permission prerequisite: </span>
                  {pack.setupNote}
                </div>
              )}
            </Card>

            {pack.watched.roleDefinitionsCount > 0 && (
              <p className="text-xs text-fg-muted">
                Plus {pack.watched.roleDefinitionsCount} built-in Entra role definitions watched quietly in the background.
              </p>
            )}
          </div>
        );
      })}

      {reviewPack && activeSnap?.groups && (
        <BaselineDrawer
          packName={reviewPack.name}
          resourceCount={activeSnap.resourceCount ?? 0}
          groups={activeSnap.groups}
          busy={approving}
          onClose={() => setReviewPack(null)}
          onApprove={() => void approveBaseline()}
        />
      )}
    </div>
  );
}
