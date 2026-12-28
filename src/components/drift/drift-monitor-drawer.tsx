"use client";

import { useEffect, useState } from "react";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, LinkButton } from "@/components/ui/primitives";
import { RelativeTime } from "@/components/ui/relative-time";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { ACTIVE_SNAPSHOT_STATUSES, formatElapsedSince } from "@/lib/drift-human";
import type { SnapshotResponse } from "@/services/drift/baseline";
import type { DriftPackView } from "@/services/drift/overview";
import { BaselineDrawer } from "./baseline-drawer";

export function DriftMonitorDrawer({
  pack,
  configured,
  isAdmin,
  openCount,
  onClose,
  onUpdated,
}: {
  pack: DriftPackView;
  configured: boolean;
  isAdmin: boolean;
  openCount: number;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [snap, setSnap] = useState<SnapshotResponse | null>(pack.snapshot);
  const [busy, setBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [watchedOpen, setWatchedOpen] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  // Another pack, or a newer snapshot from the parent, replaces the one polled here.
  const [seen, setSeen] = useState({ id: pack.id, snapshot: pack.snapshot });
  if (seen.id !== pack.id || seen.snapshot !== pack.snapshot) {
    setSeen({ id: pack.id, snapshot: pack.snapshot });
    setSnap(pack.snapshot);
  }

  const snapRunning = Boolean(snap && ACTIVE_SNAPSHOT_STATUSES.has(snap.status));
  const snapReady = Boolean(snap && !snapRunning && snap.groups && snap.groups.length > 0);
  const activeError = !snapRunning ? (snap?.failure ?? pack.lastError ?? null) : null;

  useEffect(() => {
    if (!snapRunning) return;
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [snapRunning]);

  useEffect(() => {
    if (!snapRunning) return;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/drift/packs/${encodeURIComponent(pack.id)}/snapshot`);
        const body = await res.json();
        if (body?.success) {
          const next = body.data as SnapshotResponse | null;
          if (!next || next.status === "approved") {
            setSnap(null);
            await onUpdated();
          } else {
            setSnap(next);
          }
        }
      } catch {
        // ignore transient poll failure
      }
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [snapRunning, snap, pack.id, onUpdated]);

  async function startSnapshot() {
    setError(null);
    setBusy(true);
    try {
      const endpoint = pack.baseline
        ? `/api/drift/packs/${encodeURIComponent(pack.id)}/snapshot`
        : `/api/drift/packs/${encodeURIComponent(pack.id)}/enable`;
      const res = await fetch(endpoint, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not start snapshot.");
        await onUpdated();
        return;
      }
      const nextSnap = pack.baseline
        ? (body.data as SnapshotResponse)
        : ((body.data as { snapshot: SnapshotResponse | null }).snapshot ?? null);
      if (nextSnap) setSnap(nextSnap);
      await onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start snapshot.");
    } finally {
      setBusy(false);
    }
  }

  async function setEnabled(enabled: boolean) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/drift/packs/${encodeURIComponent(pack.id)}/toggle`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not update monitor.");
        return;
      }
      await onUpdated();
    } finally {
      setBusy(false);
    }
  }

  async function approveBaseline() {
    setError(null);
    setApproving(true);
    try {
      const res = await fetch(`/api/drift/packs/${encodeURIComponent(pack.id)}/baseline`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        setError(body.error?.message ?? "Could not approve baseline.");
        return;
      }
      setSnap(null);
      setReviewOpen(false);
      await onUpdated();
    } finally {
      setApproving(false);
    }
  }

  const subtitle = [
    pack.workloadLabel,
    "Drift monitor",
    pack.baseline ? `${pack.baseline.resourceCount} settings saved` : "No baseline yet",
  ].join(" · ");

  return (
    <>
      <SidePanel
        title={pack.name}
        subtitle={subtitle}
        onClose={onClose}
        testId="drift-monitor-drawer"
        footer={
          <PanelActions onCancel={onClose} cancelLabel="Close">
            <LinkButton href="/drift" variant="outline" size="sm" data-testid="drift-drawer-open-inbox">
              Open changes inbox{openCount > 0 ? ` (${openCount})` : ""} →
            </LinkButton>
          </PanelActions>
        }
      >
        <div className="space-y-4">
          {error && (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          )}

          <div className="rounded-lg border border-border-subtle bg-bg p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-fg">Saved normal setup</div>
                <div className="text-xs text-fg-muted">
                  {pack.baseline ? (
                    <>
                      Last saved <RelativeTime iso={pack.baseline.approvedAt} /> · v{pack.baseline.version}
                    </>
                  ) : (
                    "Argus scans your current settings to learn what normal looks like."
                  )}
                </div>
              </div>
              {snapRunning ? (
                <BarStatus tone="info">Learning…</BarStatus>
              ) : activeError && (!pack.baseline || pack.missingMonitor) ? (
                <BarStatus tone="danger">{activeError.badge}</BarStatus>
              ) : pack.enabled ? (
                <BarStatus tone="ok">Active</BarStatus>
              ) : (
                <BarStatus tone="muted">Paused</BarStatus>
              )}
            </div>

            {snapRunning && snap && (
              <div className="mt-3 rounded-md border border-border-subtle bg-surface p-3" data-testid="drift-drawer-progress">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-2">
                  <span>
                    {snap.autoApprove
                      ? "Learning your current setup (typically ~2 min)…"
                      : "Reading live settings (typically ~2 min)…"}
                  </span>
                  <span className="font-mono text-fg-muted">{formatElapsedSince(snap.startedAt, nowMs)} elapsed</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-bg">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-primary/80" />
                </div>
              </div>
            )}

            {activeError ? (
              <div
                data-testid="drift-drawer-error"
                role="alert"
                className="mt-3 space-y-1.5 rounded-md border border-danger/30 bg-surface p-3 text-xs"
              >
                <div className="font-medium text-danger">{activeError.summary}</div>
                <div className="leading-relaxed text-fg-2">{activeError.action}</div>
                <details className="pt-0.5 text-fg-muted">
                  <summary className="cursor-pointer hover:text-fg">Technical details</summary>
                  <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-fg-muted">
                    {activeError.technical}
                  </pre>
                </details>
              </div>
            ) : snap?.error ? (
              <p className="mt-2 text-xs text-danger" role="alert">
                {snap.error}
              </p>
            ) : null}

            {isAdmin && !snapRunning && !snapReady && (
              <p className="mt-3 text-xs leading-relaxed text-fg-muted" data-testid="drift-drawer-baseline-warning">
                {pack.baseline ? "Updating" : "This"} saves today&apos;s settings as normal, including any that are already wrong.
              </p>
            )}

            {isAdmin && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {snapReady ? (
                  <Button
                    type="button"
                    variant="solid"
                    size="sm"
                    onClick={() => setReviewOpen(true)}
                    data-testid="drift-drawer-review-baseline"
                  >
                    Review &amp; approve ({snap?.resourceCount ?? 0})
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!configured || snapRunning || busy}
                    onClick={() => void startSnapshot()}
                    data-testid="drift-drawer-update-baseline"
                  >
                    {snapRunning
                      ? "Reading settings…"
                      : pack.baseline
                        ? "Update normal"
                        : activeError
                          ? "Retry setup"
                          : "Save current settings as normal"}
                  </Button>
                )}

                {pack.missingMonitor && !snapRunning && (
                  <Button
                    type="button"
                    variant="solid"
                    size="sm"
                    disabled={!configured || busy}
                    onClick={() => void setEnabled(true)}
                    data-testid="drift-drawer-retry-monitor"
                  >
                    {busy ? "Trying…" : "Try again"}
                  </Button>
                )}

                {pack.baseline && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void setEnabled(!pack.enabled)}
                    data-testid="drift-drawer-toggle"
                  >
                    {pack.enabled ? "Pause" : "Resume"}
                  </Button>
                )}
              </div>
            )}
          </div>

          {pack.setupNote && (
            <div className="rounded-lg border border-border-subtle bg-bg px-3.5 py-2.5 text-xs text-fg-muted">
              <span className="font-medium text-fg-2">Microsoft permission prerequisite: </span>
              {pack.setupNote}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-2">What&apos;s watched</span>
              <button
                type="button"
                onClick={() => setWatchedOpen((v) => !v)}
                data-testid="drift-drawer-watched-toggle"
                className="text-xs text-fg-muted hover:text-fg"
              >
                {watchedOpen ? "Hide ▾" : "Show ▸"}
              </button>
            </div>

            {watchedOpen && (
              <>
                <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-bg" data-testid="drift-drawer-watched-list">
                  {pack.watched.groups.map((g) => (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                      <div>
                        <div className="text-fg">{g.title}</div>
                        <div className="text-xs text-fg-muted">{g.description}</div>
                      </div>
                      <span className="text-xs text-fg-muted">{g.cadence}</span>
                    </div>
                  ))}
                </div>
                {pack.watched.roleDefinitionsCount > 0 && (
                  <p className="text-xs text-fg-muted">
                    Plus {pack.watched.roleDefinitionsCount} built-in Entra role definitions watched quietly in the background.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </SidePanel>

      {reviewOpen && snap?.groups && (
        <BaselineDrawer
          packName={pack.name}
          resourceCount={snap.resourceCount ?? 0}
          groups={snap.groups}
          busy={approving}
          onClose={() => setReviewOpen(false)}
          onApprove={() => void approveBaseline()}
        />
      )}
    </>
  );
}
