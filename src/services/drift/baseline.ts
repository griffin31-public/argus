import { createHash, randomBytes } from "node:crypto";
import { auditDao } from "@/db/dao/audit";
import { driftBaselinesDao, driftItemsDao, driftPacksDao } from "@/db/dao/drift";
import { integrationsDao } from "@/db/dao/integrations";
import type { DriftBaseline, DriftBaselineResource, DriftItem, DriftPackRow } from "@/db/schema";
import { GraphApiError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  explainDriftFailure,
  groupBaselineResources,
  type BaselineResourceGroup,
  type DriftPackFailure,
} from "@/lib/drift-human";
import { logger } from "@/lib/logger";
import { loadDriftPacks, type DriftPack } from "@/plugins/yaml-drift-packs";
import { capturePrivilegedRoleBaselineResources } from "@/services/drift/checks";
import { activeDriftApp, driftClientId, utcmRoleAssigned } from "@/services/graph/drift-client";
import { appVaultKeys, DRIFT_APP } from "@/services/graph/entra-apps";
import { vaultService } from "@/services/vault/vault";
import {
  createSnapshot,
  deleteSnapshotJob,
  ensureMonitor,
  fetchSnapshotBaseline,
  getSnapshotJob,
  updateMonitor,
  type MonitorInput,
  type TcmDeps,
  type TcmSnapshotJob,
  type TcmWriter,
} from "@/services/graph/tcm";

export interface PackSnapshotState {
  packId: string;
  jobId: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  resourceCount?: number;
  groups?: BaselineResourceGroup[];
  errorDetails?: string[];
  error?: string;
  failure?: DriftPackFailure;
  failureRecorded?: boolean;
  resources?: DriftBaselineResource[];
  autoApprove?: boolean;
  autoApproveActor?: string;
}

export interface SnapshotResponse {
  packId: string;
  jobId: string;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  resourceCount?: number;
  groups?: BaselineResourceGroup[];
  errorDetails?: string[];
  error?: string;
  failure?: DriftPackFailure;
  autoApprove?: boolean;
}

export interface DriftBaselineDeps {
  tcm?: TcmDeps;
  writer?: TcmWriter;
  /** Optional hook to capture non-TCM check baselines (e.g. initial privileged role holders). */
  captureCheckResources?: (pack: DriftPack) => Promise<DriftBaselineResource[]>;
}

const g = globalThis as unknown as {
  __argusDriftSnapshots?: Map<string, PackSnapshotState>;
  __argusDriftPollTimers?: Map<string, ReturnType<typeof setTimeout>>;
  __argusDriftInFlight?: Map<string, Promise<unknown>>;
};
function snapshotStore(): Map<string, PackSnapshotState> {
  return (g.__argusDriftSnapshots ??= new Map());
}
function pollTimerStore(): Map<string, ReturnType<typeof setTimeout>> {
  return (g.__argusDriftPollTimers ??= new Map());
}

/** Callers that arrive while `run` is still working on `key` get the same result instead of a second run. */
function shareInFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
  const running = (g.__argusDriftInFlight ??= new Map());
  const current = running.get(key) as Promise<T> | undefined;
  if (current) return current;
  const next = run().finally(() => running.delete(key));
  running.set(key, next);
  return next;
}

export function clearSnapshotCacheForTests(): void {
  snapshotStore().clear();
  for (const timer of pollTimerStore().values()) clearTimeout(timer);
  pollTimerStore().clear();
}

export function loadPackOrThrow(packId: string): DriftPack {
  const found = loadDriftPacks().entries.find((e) => e.pack.id === packId)?.pack;
  if (!found) throw new NotFoundError(`Drift pack "${packId}" not found`);
  return found;
}

/** TCM requires 8–32 letters, digits and spaces for monitor and snapshot display names. */
export function tcmSafeName(pack: Pick<DriftPack, "id" | "name">, suffix = ""): string {
  const cleanSuffix = suffix.replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const baseRaw = `Argus ${pack.name}`.replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleanSuffix) {
    return baseRaw.length >= 8 ? baseRaw.slice(0, 32).trim() : `${baseRaw} Pack`.padEnd(8, "0").slice(0, 32).trim();
  }
  const maxBase = Math.max(1, 32 - cleanSuffix.length - 1);
  const full = `${baseRaw.slice(0, maxBase).trim()} ${cleanSuffix}`.trim();
  return full.length >= 8 ? full.slice(0, 32).trim() : full.padEnd(8, "0").slice(0, 32).trim();
}

/**
 * A pack's monitor name in this Argus. ensureMonitor() falls back to the name, so two
 * installs in one tenant must not share it. The Entra app differs per install and stays
 * the same across updates and restores.
 */
export function monitorName(pack: Pick<DriftPack, "id" | "name">): string {
  return tcmSafeName(pack, createHash("sha256").update(driftClientId()).digest("hex").slice(0, 6));
}

/** Strip pack-ignored noisy properties (e.g. ModifiedDateTime, CreatedDateTime). */
export function stripIgnoredProperties(
  resources: DriftBaselineResource[],
  ignore: DriftPack["ignore"],
): DriftBaselineResource[] {
  if (ignore.length === 0) return resources;
  const blocked = new Set(ignore.map((i) => i.property.toLowerCase()));
  return resources.map((r) => {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r.properties)) {
      if (!blocked.has(k.toLowerCase())) cleaned[k] = v;
    }
    return { ...r, properties: cleaned };
  });
}

function toPublicSnapshot(s: PackSnapshotState): SnapshotResponse {
  return {
    packId: s.packId,
    jobId: s.jobId,
    status: s.status,
    startedAt: s.startedAt,
    ...(s.completedAt !== undefined ? { completedAt: s.completedAt } : {}),
    ...(s.resourceCount !== undefined ? { resourceCount: s.resourceCount } : {}),
    ...(s.groups !== undefined ? { groups: s.groups } : {}),
    ...(s.errorDetails !== undefined ? { errorDetails: s.errorDetails } : {}),
    ...(s.error !== undefined ? { error: s.error } : {}),
    ...(s.failure !== undefined ? { failure: s.failure } : {}),
    ...(s.autoApprove ? { autoApprove: true } : {}),
  };
}

function recordSnapshotFailure(
  pack: DriftPack,
  rawError: string,
  opts: { errorDetails?: string[]; jobId?: string; revertEnableIfNoBaseline?: boolean } = {},
): DriftPackFailure {
  const explained = explainDriftFailure({
    workload: pack.workload,
    rawError,
    errorDetails: opts.errorDetails,
  });
  if (opts.revertEnableIfNoBaseline && !driftBaselinesDao.latest(pack.id)) {
    driftPacksDao.upsert(pack.id, { enabled: false });
  }
  auditDao.record({
    action: "drift.snapshot_failed",
    provider: "microsoft365-drift",
    outcome: "error",
    detail: {
      packId: pack.id,
      workload: pack.workload,
      ...(opts.jobId ? { jobId: opts.jobId } : {}),
      ...explained,
    },
  });
  // The integration's stored health only reflects the last connection test, which checks
  // Graph scopes but not UTCM's tenant roles. Mark it so the Drift integration stops showing healthy.
  if (explained.reason === "permissions" || explained.reason === "role") {
    integrationsDao.upsert(DRIFT_APP.provider, {
      name: DRIFT_APP.label,
      status: "error",
      errorMessage: `${explained.summary} ${explained.action}`,
    });
  }
  logger.warn("drift snapshot failed", {
    packId: pack.id,
    ...(opts.jobId ? { jobId: opts.jobId } : {}),
    reason: explained.reason,
    summary: explained.summary,
  });
  return explained;
}

const RUNNING_STATUSES = new Set(["notStarted", "running", "inProgress"]);

/** Start an async Microsoft Graph UTCM snapshot job for all TCM resources in `packId`. */
export async function startPackSnapshot(packId: string, deps: DriftBaselineDeps = {}): Promise<SnapshotResponse> {
  const pack = loadPackOrThrow(packId);
  const tcmTypes = pack.watch.filter((w): w is { tcm: string; newItems: boolean } => "tcm" in w).map((w) => w.tcm);
  if (tcmTypes.length === 0) {
    throw new ValidationError(`Pack "${pack.name}" has no Microsoft UTCM resource types to snapshot.`);
  }

  snapshotStore().delete(packId);
  const job: TcmSnapshotJob = await createSnapshot(
    {
      displayName: tcmSafeName(pack, randomBytes(3).toString("hex")),
      description: `Argus snapshot for ${pack.name}`,
      resources: tcmTypes,
    },
    deps.writer,
  );

  const state: PackSnapshotState = {
    packId,
    jobId: job.id,
    status: job.status,
    startedAt: job.createdDateTime ?? new Date().toISOString(),
  };
  snapshotStore().set(packId, state);
  return toPublicSnapshot(state);
}

/**
 * Poll snapshot job progress; when completed, downloads & groups baseline resources ready for approval.
 * Open pages and the timer poll at the same time, and a finished first snapshot is approved here, so
 * they share one run.
 */
export function getPackSnapshotStatus(
  packId: string,
  deps: DriftBaselineDeps = {},
): Promise<SnapshotResponse | null> {
  return shareInFlight(`snapshot:${packId}`, () => readPackSnapshotStatus(packId, deps));
}

async function readPackSnapshotStatus(packId: string, deps: DriftBaselineDeps): Promise<SnapshotResponse | null> {
  const pack = loadPackOrThrow(packId);
  const state = snapshotStore().get(packId);
  if (!state) return null;
  if (!RUNNING_STATUSES.has(state.status)) return toPublicSnapshot(state);

  const job = await getSnapshotJob(state.jobId, deps.tcm);
  state.status = job.status;
  state.completedAt = job.completedDateTime ?? null;
  state.errorDetails = job.errorDetails ?? undefined;

  if (!RUNNING_STATUSES.has(job.status)) {
    let downloadedResources: DriftBaselineResource[] | null = null;
    if (job.resourceLocation) {
      const downloaded = await fetchSnapshotBaseline(job.resourceLocation, deps.tcm);
      downloadedResources = stripIgnoredProperties(downloaded.resources, pack.ignore);
      state.resources = downloadedResources;
      state.resourceCount = downloadedResources.length;
      state.groups = groupBaselineResources(downloadedResources);
    }

    const failed =
      !job.resourceLocation ||
      (job.status !== "succeeded" && (!downloadedResources || downloadedResources.length === 0));

    if (failed) {
      const rawError = job.errorDetails?.join("; ") || `Snapshot finished with status: ${job.status}`;
      const explained = !state.failureRecorded
        ? recordSnapshotFailure(pack, rawError, {
            errorDetails: job.errorDetails ?? undefined,
            jobId: state.jobId,
            revertEnableIfNoBaseline: Boolean(state.autoApprove),
          })
        : explainDriftFailure({
            workload: pack.workload,
            rawError,
            errorDetails: job.errorDetails ?? undefined,
          });
      state.failureRecorded = true;
      state.failure = explained;
      state.error = `${explained.summary} ${explained.action}`;
    } else if (state.autoApprove && downloadedResources && downloadedResources.length > 0) {
      if (driftBaselinesDao.latest(packId)) {
        // The other process (web or worker) saved the starting settings first.
        await deleteSnapshotJob(state.jobId, deps.writer).catch(() => undefined);
        snapshotStore().delete(packId);
        return toPublicSnapshot({ ...state, status: "approved" });
      }
      try {
        const captureChecks =
          deps.captureCheckResources ??
          ((p: DriftPack) => capturePrivilegedRoleBaselineResources(p, activeDriftApp().transport));
        await approvePackBaseline(packId, state.autoApproveActor ?? "initial-setup", {
          resources: downloadedResources,
          deps: { ...deps, captureCheckResources: captureChecks },
        });
        return {
          packId,
          jobId: state.jobId,
          status: "approved",
          startedAt: state.startedAt,
          completedAt: state.completedAt,
          resourceCount: downloadedResources.length,
          autoApprove: true,
        };
      } catch (err) {
        state.autoApprove = false;
        const msg = err instanceof Error ? err.message : String(err);
        const explained = !state.failureRecorded
          ? recordSnapshotFailure(pack, msg, {
              jobId: state.jobId,
              revertEnableIfNoBaseline: true,
            })
          : explainDriftFailure({ workload: pack.workload, rawError: msg });
        state.failureRecorded = true;
        state.failure = explained;
        state.error = `${explained.summary} ${explained.action}`;
      }
    }
  }
  return toPublicSnapshot(state);
}

function scheduleAutoApprovePoll(packId: string, attempt = 0): void {
  if (process.env.NODE_ENV === "test" || attempt >= 36) {
    pollTimerStore().delete(packId);
    return;
  }
  const existing = pollTimerStore().get(packId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(async () => {
    pollTimerStore().delete(packId);
    const current = snapshotStore().get(packId);
    if (!current || !current.autoApprove || !RUNNING_STATUSES.has(current.status)) return;
    try {
      const res = await getPackSnapshotStatus(packId);
      if (res && RUNNING_STATUSES.has(res.status)) {
        scheduleAutoApprovePoll(packId, attempt + 1);
      }
    } catch {
      scheduleAutoApprovePoll(packId, attempt + 1);
    }
  }, 10_000);
  (timer as { unref?: () => void }).unref?.();
  pollTimerStore().set(packId, timer);
}

/** After setup, start watching sign-in settings. An app update must not turn a paused pack back on. */
export async function startFirstBaseline(): Promise<void> {
  if (driftBaselinesDao.latest("identity-core")) return;
  await bootstrapPackBaseline("identity-core", "initial-setup");
}

/**
 * Enable a drift pack with zero manual baseline ceremony:
 * - If a baseline already exists, resumes it immediately.
 * - Otherwise starts a background UTCM snapshot that auto-approves as Baseline v1 when ready.
 */
export async function bootstrapPackBaseline(
  packId: string,
  actor = "initial-setup",
  deps: DriftBaselineDeps = {},
): Promise<{ status: "active" | "bootstrapping"; baselineVersion: number | null; snapshot: SnapshotResponse | null }> {
  const pack = loadPackOrThrow(packId);
  const latest = driftBaselinesDao.latest(packId);
  if (latest) {
    await toggleDriftPack(packId, true, actor, deps);
    return { status: "active", baselineVersion: latest.version, snapshot: null };
  }
  if (pack.utcmRole && !utcmRoleAssigned(pack.utcmRole)) {
    throw new ValidationError(`"${pack.name}" needs the ${pack.utcmRole} role first. An admin can give it from this pack in the Catalog.`);
  }

  let state = snapshotStore().get(packId);
  if (!state || !RUNNING_STATUSES.has(state.status)) {
    try {
      await startPackSnapshot(packId, deps);
      state = snapshotStore().get(packId);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof NotFoundError) throw err;
      const explained = recordSnapshotFailure(
        pack,
        err instanceof Error ? err.message : String(err),
        { revertEnableIfNoBaseline: true },
      );
      throw new GraphApiError(`${explained.summary} ${explained.action}`, {
        graphStatus: err instanceof GraphApiError ? err.graphStatus : undefined,
        requestId: err instanceof GraphApiError ? err.requestId : undefined,
        cause: err,
      });
    }
  }

  driftPacksDao.upsert(packId, { enabled: true });
  if (state) {
    state.autoApprove = true;
    state.autoApproveActor = actor;
    scheduleAutoApprovePoll(packId);
  }

  return {
    status: "bootstrapping",
    baselineVersion: null,
    snapshot: state ? toPublicSnapshot(state) : null,
  };
}

/** Approve the ready snapshot (or supplied resources) as baseline v+1, enable the pack, and sync its TCM monitor. */
export async function approvePackBaseline(
  packId: string,
  approvedBy: string,
  opts: { resources?: DriftBaselineResource[]; deps?: DriftBaselineDeps } = {},
): Promise<{ pack: DriftPackRow; baseline: DriftBaseline; monitorId: string | null }> {
  const pack = loadPackOrThrow(packId);
  const deps = opts.deps ?? {};
  const cached = snapshotStore().get(packId);
  let resources = opts.resources ?? cached?.resources;
  if (!resources || resources.length === 0) {
    throw new ValidationError("No completed snapshot is ready to approve yet. Take a snapshot first.");
  }

  resources = stripIgnoredProperties(resources, pack.ignore);
  const extraChecks = deps.captureCheckResources
    ? await deps.captureCheckResources(pack).catch(() => [])
    : [];
  const storedResources = [...resources, ...extraChecks];
  const tcmResources = monitoredResources(resources);

  const baseline = driftBaselinesDao.createNext({
    packId,
    resources: storedResources,
    snapshotJobId: cached?.jobId ?? null,
    approvedBy,
  });

  const existingPack = driftPacksDao.findById(packId);
  let monitorId: string | null = existingPack?.monitorId ?? null;
  if (tcmResources.length > 0) {
    const synced = await ensureMonitor(monitorInput(pack, baseline.version, tcmResources), {
      existingId: existingPack?.monitorId,
      writer: deps.writer,
      deps: deps.tcm,
    });
    monitorId = synced.id;
  }

  const updatedPack = driftPacksDao.upsert(packId, { enabled: true, monitorId });

  if (cached?.jobId) {
    await deleteSnapshotJob(cached.jobId, deps.writer).catch(() => undefined);
    snapshotStore().delete(packId);
  }

  auditDao.record({
    action: "drift.baseline_approved",
    provider: "microsoft365-drift",
    outcome: "success",
    detail: { packId, version: baseline.version, resourceCount: storedResources.length, approvedBy, monitorId },
  });

  return { pack: updatedPack, baseline, monitorId };
}

/** The part of a baseline that Microsoft monitors. Argus runs its own `argus.check.*` checks itself. */
export function monitoredResources(resources: DriftBaselineResource[]): DriftBaselineResource[] {
  return resources.filter((r) => !r.resourceType.startsWith("argus.check."));
}

function monitorInput(pack: DriftPack, version: number, resources: DriftBaselineResource[]): MonitorInput {
  return {
    displayName: monitorName(pack),
    description: pack.description.slice(0, 250),
    baseline: {
      displayName: tcmSafeName(pack, "Base"),
      description: `Approved baseline v${version}`,
      resources,
    },
  };
}

/** Activate the pack's monitor, or create it from the saved settings when Microsoft has none. */
async function startMonitor(pack: DriftPack, savedId: string | null, deps: DriftBaselineDeps): Promise<string | null> {
  if (savedId) {
    try {
      await updateMonitor(savedId, { status: "active" }, deps.writer);
      return savedId;
    } catch (err) {
      if (!(err instanceof GraphApiError) || err.graphStatus !== 404) throw err;
    }
  }
  const latest = driftBaselinesDao.latest(pack.id);
  const resources = monitoredResources(latest?.resources ?? []);
  if (!latest || resources.length === 0) return null;
  return (await ensureMonitor(monitorInput(pack, latest.version, resources), { writer: deps.writer, deps: deps.tcm })).id;
}

/**
 * Turn a drift pack on or off, together with its Microsoft monitor. When Microsoft refuses to
 * monitor it, this throws and the pack stays as it was: it must not look active.
 */
export function toggleDriftPack(
  packId: string,
  enabled: boolean,
  actor: string,
  deps: DriftBaselineDeps = {},
): Promise<DriftPackRow> {
  return shareInFlight(`toggle:${packId}:${enabled}`, () => applyDriftPackToggle(packId, enabled, actor, deps));
}

async function applyDriftPackToggle(  packId: string,
  enabled: boolean,
  actor: string,
  deps: DriftBaselineDeps = {},
): Promise<DriftPackRow> {
  const pack = loadPackOrThrow(packId);
  const existing = driftPacksDao.findById(packId);
  const savedId = existing?.monitorId ?? null;
  let monitorId = savedId;
  if (enabled) {
    try {
      monitorId = await startMonitor(pack, savedId, deps);
    } catch (err) {
      const explained = recordSnapshotFailure(pack, err instanceof Error ? err.message : String(err));
      throw new GraphApiError(`${explained.summary} ${explained.action}`, {
        graphStatus: err instanceof GraphApiError ? err.graphStatus : undefined,
        requestId: err instanceof GraphApiError ? err.requestId : undefined,
        cause: err,
      });
    }
    // Drop a failed setup kept in memory: the monitor works now.
    if (snapshotStore().get(packId)?.failure) snapshotStore().delete(packId);
    if (monitorId) {
      auditDao.record({
        action: "drift.monitor_restored",
        provider: "microsoft365-drift",
        outcome: "success",
        detail: { packId, monitorId, actor },
      });
    }
  } else if (savedId) {
    await updateMonitor(savedId, { status: "inactive" }, deps.writer).catch(() => undefined);
  }
  const row = driftPacksDao.upsert(packId, { enabled, monitorId });
  auditDao.record({
    action: "drift.pack_toggled",
    provider: "microsoft365-drift",
    outcome: "success",
    detail: { packId, enabled, actor },
  });
  return row;
}

function patchResourceFromDrift(resources: DriftBaselineResource[], item: DriftItem): DriftBaselineResource[] {
  const next = resources.map((r) => ({ ...r, properties: { ...r.properties } }));
  const targetName = item.resourceName.toLowerCase();
  const idx = next.findIndex((r) => {
    if (r.resourceType !== item.resourceType) return false;
    const propName = typeof r.properties.DisplayName === "string" ? r.properties.DisplayName.toLowerCase() : "";
    return r.displayName.toLowerCase() === targetName || propName === targetName;
  });

  if (item.kind === "missing") {
    return idx >= 0 ? next.filter((_, i) => i !== idx) : next;
  }

  if (idx >= 0) {
    for (const d of item.diffs) {
      if (d.current === undefined) delete next[idx].properties[d.property];
      else next[idx].properties[d.property] = d.current;
    }
    return next;
  }

  if (item.kind === "new") {
    const props: Record<string, unknown> = { DisplayName: item.resourceName };
    for (const d of item.diffs) {
      if (d.current !== undefined) props[d.property] = d.current;
    }
    next.push({
      resourceType: item.resourceType,
      displayName: item.resourceName,
      properties: props,
    });
  }
  return next;
}

/**
 * Accept a detected drift as the new normal:
 * - For TCM resources: patches the stored baseline into v+1 and updates the TCM monitor (<1s).
 * - For Argus checks: updates any stored check baseline entry (e.g. approved role holders).
 */
export async function acceptDriftIntoBaseline(
  itemId: string,
  actor: string,
  deps: DriftBaselineDeps = {},
): Promise<{ item: DriftItem; baselineVersion: number | null }> {
  const existing = driftItemsDao.findById(itemId);
  if (!existing) throw new NotFoundError(`Drift item "${itemId}" not found`);

  const pack = loadPackOrThrow(existing.packId);
  const packRow = driftPacksDao.findById(existing.packId);
  const latest = driftBaselinesDao.latest(existing.packId);
  let baselineVersion: number | null = latest?.version ?? null;

  if (latest) {
    const patched = existing.resourceType.startsWith("argus.check.")
      ? latest.resources.map((r) => {
          if (r.resourceType !== existing.resourceType || r.displayName.toLowerCase() !== existing.resourceName.toLowerCase()) {
            return r;
          }
          const holders = Array.isArray(r.properties.holders) ? [...(r.properties.holders as string[])] : [];
          for (const d of existing.diffs) {
            if (typeof d.current === "string" && !holders.includes(d.current)) holders.push(d.current);
          }
          return { ...r, properties: { ...r.properties, holders } };
        })
      : patchResourceFromDrift(latest.resources, existing);

    const nextBase = driftBaselinesDao.createNext({
      packId: existing.packId,
      resources: patched,
      approvedBy: actor,
    });
    baselineVersion = nextBase.version;

    if (!existing.resourceType.startsWith("argus.check.") && packRow?.enabled) {
      const tcmOnly = monitoredResources(patched);
      if (tcmOnly.length > 0) {
        const isLiveNew = existing.context?.source === "live-diff" && existing.kind === "new";
        try {
          const synced = await ensureMonitor(monitorInput(pack, nextBase.version, tcmOnly), {
            existingId: packRow.monitorId,
            writer: deps.writer,
            deps: deps.tcm,
          });
          if (synced.id !== packRow.monitorId) {
            driftPacksDao.upsert(existing.packId, { monitorId: synced.id });
          }
        } catch (err) {
          if (!isLiveNew) throw err;
        }
      }
    }
  }

  const item = driftItemsDao.triage(itemId, "accepted", actor)!;
  auditDao.record({
    action: "drift.item_triaged",
    provider: "microsoft365-drift",
    outcome: "success",
    detail: { itemId, packId: existing.packId, status: "accepted", actor, baselineVersion },
  });

  return { item, baselineVersion };
}

/** Check whether Drift Monitoring credentials are configured (Reporting or dedicated app). */
export function isDriftConfigured(): boolean {
  try {
    const app = activeDriftApp();
    const keys = appVaultKeys(app.profile);
    const clientId = vaultService.get(keys.clientId)?.trim();
    const auth = vaultService.appAuthMode(app.profile.vaultPrefix);
    return Boolean(clientId && auth !== "none");
  } catch {
    return false;
  }
}
