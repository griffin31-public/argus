"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { WorkloadIcon } from "@/components/icons";
import { BarStatus } from "@/components/ui/bar-status";
import { Button, LinkButton } from "@/components/ui/primitives";
import { PanelActions, SidePanel } from "@/components/ui/side-panel";
import { useToast } from "@/components/ui/toast";
import { ACTIVE_SNAPSHOT_STATUSES, formatElapsedSince, isPackWatching } from "@/lib/drift-human";
import { Griffin31DriftLine } from "@/components/griffin31";
import { HighRiskNote } from "@/components/high-risk";
import { DeployProgress, useDeploySession } from "@/components/deploy-progress";
import { formatDay, integrationPanelHref } from "@/lib/integration-settings";
import { useCurrentUser } from "@/lib/use-current-user";
import type { SnapshotResponse } from "@/services/drift/baseline";
import type { DriftOverview, DriftPackView } from "@/services/drift/overview";

/** Text searched by the unified catalog search box for Drift packs. */
export function driftPackMatches(pack: DriftPackView, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    pack.name,
    pack.description,
    pack.id,
    pack.workload,
    pack.workloadLabel,
    "drift",
    "security drift",
    ...pack.watched.groups.flatMap((g) => [g.title, g.description]),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

/**
 * Drift packs rendered inside /catalog using the quiet Operator card grammar.
 * Enabling a pack triggers auto-baselining in the background with zero extra setup.
 */
export function CatalogDriftPacks({
  configured,
  packs: initialPacks,
  query,
  heading = false,
}: {
  configured: boolean;
  /** Every pack: the search is applied here, so a pack list loaded by polling stays filtered too. */
  packs: DriftPackView[];
  query: string;
  heading?: boolean;
}) {
  const toast = useToast();
  const me = useCurrentUser();
  const isAdmin = me?.role === "admin";

  const [packs, setPacks] = useState<DriftPackView[]>(initialPacks);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [techOpen, setTechOpen] = useState(false);
  // The admin asked to give the pack's role and is reading the warning.
  const [confirmRole, setConfirmRole] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeSnaps = packs.filter((p) => p.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(p.snapshot.status));
  const hasRunning = activeSnaps.length > 0;

  // Fresh packs from the server replace what polling loaded.
  const [seenPacks, setSeenPacks] = useState(initialPacks);
  if (seenPacks !== initialPacks) {
    setSeenPacks(initialPacks);
    setPacks(initialPacks);
  }

  useEffect(() => {
    if (!hasRunning) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(async () => {
      try {
        const res = await fetch("/api/drift");
        const body = await res.json();
        if (body?.success) setPacks((body.data as DriftOverview).packs);
      } catch {
        // ignore transient polling error
      }
    }, 5000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [hasRunning]);

  async function refreshPacks() {
    const refresh = await fetch("/api/drift").then((r) => r.json()).catch(() => null);
    if (refresh?.success) setPacks((refresh.data as DriftOverview).packs);
  }

  const roleSession = useDeploySession("microsoft365-drift", refreshPacks);

  function openPack(id: string) {
    setTechOpen(false);
    setConfirmRole(false);
    // A sign-in that is still running keeps its progress.
    if (!roleSession.running) roleSession.clear();
    setSelectedId(id);
  }

  async function enablePack(pack: DriftPackView) {
    setBusyId(pack.id);
    try {
      const res = await fetch(`/api/drift/packs/${encodeURIComponent(pack.id)}/enable`, { method: "POST" });
      const body = await res.json();
      if (!body.success) {
        toast.push(body.error?.message ?? `Could not enable ${pack.name}`, "danger");
        await refreshPacks();
        return;
      }
      const data = body.data as { status: "active" | "bootstrapping"; snapshot: SnapshotResponse | null };
      if (data.status === "bootstrapping") {
        toast.push(
          `Turned on "${pack.name}". Learning your current ${pack.workloadLabel} setup in the background (~2 min).`,
          "success",
        );
        setPacks((prev) =>
          prev.map((p) => (p.id === pack.id ? { ...p, enabled: true, snapshot: data.snapshot, lastError: null } : p)),
        );
      } else {
        toast.push(`"${pack.name}" is now active.`, "success");
        await refreshPacks();
      }
    } catch (e) {
      toast.push(e instanceof Error ? e.message : `Could not enable ${pack.name}`, "danger");
    } finally {
      setBusyId(null);
    }
  }

  const selected = selectedId ? packs.find((p) => p.id === selectedId) ?? null : null;
  const neededRole = selected?.utcmRole && !selected.utcmRole.granted ? selected.utcmRole.name : null;
  const selectedLearning = Boolean(selected?.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(selected.snapshot.status));

  return (
    <section className="space-y-3" data-testid="catalog-drift-packs">
      {heading && (
        <div className="flex items-center justify-between pt-2">
          <h2 className="text-sm font-semibold text-fg">Security drift monitoring</h2>
          <Link href="/drift" className="text-[12px] font-medium text-primary hover:underline">
            Open Drift →
          </Link>
        </div>
      )}

      {!configured && (
        <p className="rounded-lg border border-border-subtle bg-surface px-3.5 py-2.5 text-xs text-fg-muted" data-testid="catalog-drift-unconfigured">
          Drift monitoring needs Microsoft 365 Drift permissions first. An admin can connect it in{" "}
          <Link href={integrationPanelHref("drift")} className="font-medium text-primary-press hover:underline">
            Settings → Integrations
          </Link>
          .
        </p>
      )}

      <div className="@container">
        <div className="grid gap-3 @2xl:grid-cols-2" data-testid="catalog-drift-grid">
          {packs.filter((p) => driftPackMatches(p, query)).map((pack) => {
            const learning = Boolean(pack.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(pack.snapshot.status));
            const isActive = isPackWatching(pack);
            const isPaused = !pack.enabled && Boolean(pack.baseline);
            const failed = !learning && Boolean(pack.lastError);
            const elapsed = learning && pack.snapshot ? formatElapsedSince(pack.snapshot.startedAt, nowMs) : null;

            return (
              <div
                key={pack.id}
                role="button"
                tabIndex={0}
                data-testid={`catalog-drift-card-${pack.id}`}
                onClick={() => openPack(pack.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openPack(pack.id);
                  }
                }}
                className="group flex h-full min-w-0 cursor-pointer flex-col gap-2.5 rounded-lg border border-border-subtle bg-surface p-4 shadow-sm transition-colors duration-150 hover:border-border-strong focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-subtle">
                      <WorkloadIcon icon={pack.workload} className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold leading-snug text-fg">{pack.name}</h3>
                      <p className="truncate text-xs text-fg-muted">{pack.workloadLabel} · Drift pack</p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-fg-muted">Official</span>
                </div>

                <p className="line-clamp-2 flex-1 text-xs leading-relaxed text-fg-muted">{pack.description}</p>

                <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-2.5 text-xs text-fg-muted">
                  <span className="flex min-w-0 items-center gap-3 truncate">
                    {learning ? (
                      <BarStatus tone="info">Learning… {elapsed}</BarStatus>
                    ) : isActive ? (
                      <BarStatus tone="ok">Active</BarStatus>
                    ) : failed && pack.lastError ? (
                      <BarStatus tone="danger">{pack.lastError.badge}</BarStatus>
                    ) : isPaused ? (
                      <BarStatus tone="muted">Paused</BarStatus>
                    ) : null}
                    <span className="truncate">
                      {learning
                        ? "Saving starting settings"
                        : isActive
                          ? "Active in Jobs"
                          : failed && pack.lastError
                            ? pack.lastError.summary
                            : "Auto-baselines on turn on"}
                    </span>
                  </span>

                  {!configured ? (
                    <Link
                      href={integrationPanelHref("drift")}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 font-medium text-fg-muted transition-colors hover:text-primary-press group-hover:text-primary-press"
                    >
                      <span>Connect</span>
                      <span className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
                    </Link>
                  ) : learning || isActive ? (
                    <Link
                      href="/jobs?tab=drift"
                      onClick={(e) => e.stopPropagation()}
                      data-testid={`catalog-drift-manage-${pack.id}`}
                      className="inline-flex items-center gap-1 font-medium text-fg-muted transition-colors hover:text-primary-press group-hover:text-primary-press"
                    >
                      <span>Manage in Jobs</span>
                      <span className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
                    </Link>
                  ) : pack.utcmRole && !pack.utcmRole.granted ? (
                    <span className="shrink-0 text-fg-muted" data-testid={`catalog-drift-needs-role-${pack.id}`}>
                      Needs {pack.utcmRole.name}
                    </span>
                  ) : isAdmin ? (
                    <button
                      type="button"
                      disabled={busyId === pack.id}
                      data-testid={`catalog-drift-enable-${pack.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        // The first turn on saves today's settings as normal, so the panel warns first.
                        if (pack.baseline) void enablePack(pack);
                        else openPack(pack.id);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-fg-muted transition-colors hover:text-primary-press group-hover:text-primary-press disabled:opacity-50"
                    >
                      <span>
                        {busyId === pack.id ? "Starting…" : isPaused ? "Resume" : failed ? "Retry" : "Turn on"}
                      </span>
                      <span className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
                    </button>
                  ) : (
                    <span className="text-fg-muted">Admin required</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selected && (
        <SidePanel
          title={selected.name}
          subtitle={`${selected.workloadLabel} · Security drift pack`}
          onClose={() => setSelectedId(null)}
          testId="catalog-drift-drawer"
          footer={
            <PanelActions
              onCancel={() => (confirmRole ? setConfirmRole(false) : setSelectedId(null))}
              cancelLabel={confirmRole ? "Cancel" : "Close"}
            >
              {!neededRole && (
                <LinkButton href={selected.enabled || selected.baseline ? "/jobs?tab=drift" : "/drift"} variant="outline">
                  {selected.enabled || selected.baseline ? "Manage in Jobs" : "Open Drift"}
                </LinkButton>
              )}
              {configured && isAdmin && neededRole && !roleSession.running && (
                confirmRole ? (
                  <Button
                    type="button"
                    variant="solid"
                    disabled={roleSession.starting}
                    onClick={() => {
                      setConfirmRole(false);
                      void roleSession.start({ mode: "role", utcmExtraRoles: [neededRole] });
                    }}
                    data-testid="catalog-drift-role-confirm"
                  >
                    Sign in and give the role
                  </Button>
                ) : (
                  <Button type="button" variant="solid" onClick={() => { roleSession.clear(); setConfirmRole(true); }} data-testid="catalog-drift-role-start">
                    Give the role…
                  </Button>
                )
              )}
              {configured && isAdmin && !isPackWatching(selected) && !neededRole && (
                <Button
                  type="button"
                  variant="solid"
                  disabled={busyId === selected.id || Boolean(selected.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(selected.snapshot.status))}
                  onClick={() => void enablePack(selected)}
                  data-testid="catalog-drift-drawer-enable"
                >
                  {busyId === selected.id
                    ? "Starting…"
                    : selected.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(selected.snapshot.status)
                      ? "Learning setup…"
                      : selected.missingMonitor
                        ? "Try again"
                        : selected.baseline
                          ? "Resume watching"
                          : selected.lastError
                            ? "Retry setup"
                            : "Turn on"}
                </Button>
              )}
            </PanelActions>
          }
        >
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-fg-2">{selected.description}</p>

            {selected.lastError && !(selected.snapshot && ACTIVE_SNAPSHOT_STATUSES.has(selected.snapshot.status)) && (
              <div
                data-testid="catalog-drift-error"
                role="alert"
                className="space-y-1.5 rounded-lg border border-danger/30 bg-bg px-3.5 py-2.5 text-xs"
              >
                <div className="font-medium text-danger">{selected.lastError.summary}</div>
                <div className="leading-relaxed text-fg-2">{selected.lastError.action}</div>
                <details className="pt-0.5 text-fg-muted">
                  <summary className="cursor-pointer hover:text-fg">Technical details</summary>
                  <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-fg-muted">
                    {selected.lastError.technical}
                  </pre>
                </details>
              </div>
            )}

            {neededRole && !confirmRole && !roleSession.session && (
              <div
                data-testid="catalog-drift-role-optin"
                className="space-y-1.5 rounded-lg border border-warning/40 bg-bg px-3.5 py-3 text-sm leading-relaxed"
              >
                <div className="font-medium text-fg">Needs the {neededRole} role</div>
                <div className="text-fg-2">
                  Microsoft&apos;s monitoring service can&apos;t read retention policies without it. The role can also change
                  compliance settings, so Argus gives it only if you agree.{" "}
                  {!isAdmin ? "An admin can give it here." : !configured && (
                    <Link href={integrationPanelHref("drift")} className="text-primary-press underline">Set up Drift Monitoring first</Link>
                  )}
                </div>
              </div>
            )}

            {neededRole && confirmRole && (
              <HighRiskNote testId="catalog-drift-role-warning">
                <div className="space-y-2 text-sm">
                  <p className="font-medium">Give {neededRole} to Microsoft&apos;s monitoring service?</p>
                  <p>
                    It will be able to <strong>change</strong> DLP, retention and other compliance settings in this tenant, not
                    only read them.
                  </p>
                  <p>
                    If you stop using this pack, remove the role in Entra → Roles and administrators. Argus doesn&apos;t remove
                    it for you.
                  </p>
                  <p className="text-fg-muted">The service is called &ldquo;Unified Tenant Configuration Management&rdquo; in Entra.</p>
                </div>
              </HighRiskNote>
            )}

            {neededRole && roleSession.error && <p role="alert" className="break-words text-sm text-danger">{roleSession.error}</p>}
            {neededRole && !confirmRole && roleSession.session && <DeployProgress session={roleSession.session} testId="catalog-drift-role-progress" />}

            {selected.utcmRole?.grantedAt && (
              <p className="text-sm text-fg-muted" data-testid="catalog-drift-role-given">
                <span aria-hidden className="text-success">✓</span> The {selected.utcmRole.name} role was given on{" "}
                {formatDay(selected.utcmRole.grantedAt)}. A new role can take up to an hour to work.
              </p>
            )}

            {selected.setupNote && (
              <div
                data-testid="catalog-drift-setup-note"
                className="rounded-lg border border-border-subtle bg-bg px-3.5 py-2.5 text-xs leading-relaxed text-fg-muted"
              >
                <span className="font-medium text-fg-2">Tenant role note: </span>
                {selected.setupNote}
              </div>
            )}

            {configured && isAdmin && !neededRole && !selected.baseline && !selectedLearning && (
              <div
                role="note"
                data-testid="catalog-drift-baseline-warning"
                className="space-y-1.5 rounded-lg border border-warning/40 bg-bg px-3.5 py-3 text-sm leading-relaxed"
              >
                <div className="font-medium text-fg">Check your current settings first</div>
                <div className="text-fg-2">
                  Turning this on saves today&apos;s settings as normal. If one is already wrong, Argus won&apos;t tell you. It
                  reports only what changes later.
                </div>
                <Griffin31DriftLine
                  userId={me.id}
                  question="Not sure they're right?"
                  className="mt-2.5 border-t border-border-subtle pt-2.5"
                />
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-medium text-fg-muted">What it watches</div>
              <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle bg-bg">
                {selected.watched.groups.map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                    <div>
                      <div className="text-fg">{g.title}</div>
                      <div className="text-xs text-fg-muted">{g.description}</div>
                    </div>
                    <span className="text-xs text-fg-muted">{g.cadence}</span>
                  </div>
                ))}
              </div>
            </div>

            {selected.watched.roleDefinitionsCount > 0 && (
              <p className="text-xs text-fg-muted">
                Also watches {selected.watched.roleDefinitionsCount} built-in Entra role definitions quietly in the background.
              </p>
            )}

            <div className="border-t border-border-subtle pt-3">
              <button
                type="button"
                onClick={() => setTechOpen((v) => !v)}
                data-testid="catalog-drift-tech-toggle"
                className="flex items-center gap-1.5 text-xs font-medium text-fg-muted hover:text-fg"
              >
                <span>Technical details</span>
                <span aria-hidden>{techOpen ? "▾" : "▸"}</span>
              </button>

              {techOpen && (
                <div
                  data-testid="catalog-drift-tech-box"
                  className="mt-2 rounded-lg border border-border-subtle bg-bg p-3 font-mono text-[11px] text-fg-muted"
                >
                  <div className="mb-1 text-fg-2">Resource types &amp; checks ({selected.watchTypes.length}):</div>
                  <ul className="space-y-0.5">
                    {selected.watchTypes.map((wt) => (
                      <li key={wt}>{wt}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </SidePanel>
      )}
    </section>
  );
}
