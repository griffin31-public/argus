import { auditDao } from "@/db/dao/audit";
import { driftBaselinesDao, driftItemsDao, driftPacksDao } from "@/db/dao/drift";
import type { DriftItem, DriftPropertyDiff } from "@/db/schema";
import { loadDriftPacks, type DriftPack } from "@/plugins/yaml-drift-packs";
import type { AutomationGraphTransport } from "@/services/automations/types";
import { activeDriftApp } from "@/services/graph/drift-client";
import { listDrifts, listMonitoringResults, type TcmDeps, type TcmDrift } from "@/services/graph/tcm";
import { bootstrapPackBaseline, isDriftConfigured, loadPackOrThrow } from "./baseline";
import { fetchRecentDirectoryAudits, matchAuditAttribution, type DirectoryAuditEntry } from "./audit";
import { runBreakGlassExclusionCheck, runLiveEntraBaselineDiff, runPrivilegedRoleCheck } from "./checks";

export type { DirectoryAuditEntry };
export { fetchRecentDirectoryAudits, matchAuditAttribution };

export interface DriftSyncDeps {
  tcm?: TcmDeps;
  transport?: Pick<AutomationGraphTransport, "get" | "getOne">;
}

const SUSPICIOUS_TYPES = new Set([
  "microsoft.entra.conditionalaccesspolicy",
  "microsoft.entra.securitydefaults",
  "microsoft.entra.authorizationpolicy",
  "microsoft.entra.roledefinition",
  "microsoft.intune.devicecompliancepolicywindows10",
  "microsoft.intune.antiviruspolicywindows10settingcatalog",
  "microsoft.intune.attacksurfacereductionrulespolicywindows10configmanager",
  "microsoft.exchange.antiphishpolicy",
  "microsoft.exchange.malwarefilterpolicy",
  "microsoft.exchange.transportrule",
  "microsoft.exchange.remotedomain",
  "microsoft.teams.federationconfiguration",
  "microsoft.securityandcompliance.dlpcompliancepolicy",
  "microsoft.securityandcompliance.auditconfigurationpolicy",
]);

// TCM can reorder properties without changing the observation. Sort only
// the comparison keys, preserving display order and arrays inside values.
function replayDiffs(diffs: DriftPropertyDiff[]): string[] {
  return diffs.map(({ property, expected, current }) => JSON.stringify({ property, expected, current })).sort();
}

function stableResourceKey(d: TcmDrift): string {
  if (d.resourceInstanceIdentifier && Object.keys(d.resourceInstanceIdentifier).length > 0) {
    const sorted = Object.keys(d.resourceInstanceIdentifier)
      .sort()
      .map((k) => `${k}=${String(d.resourceInstanceIdentifier![k])}`)
      .join("&");
    return `${d.resourceType}:${sorted}`;
  }
  if (d.baselineResourceDisplayName) return `${d.resourceType}:${d.baselineResourceDisplayName}`;
  return `${d.resourceType}:${d.id}`;
}

function inferDriftKind(d: TcmDrift): DriftItem["kind"] {
  const props = d.driftedProperties ?? [];
  if (props.some((p) => p.desiredValue === null || p.desiredValue === undefined)) return "new";
  if (props.some((p) => p.currentValue === null || p.currentValue === undefined)) return "missing";
  return "changed";
}

function classifyDriftLabel(resourceType: string, diffs: DriftPropertyDiff[], actor?: string): DriftItem["label"] {
  if (SUSPICIOUS_TYPES.has(resourceType)) return "suspicious";
  if (!actor) return "suspicious";
  if (diffs.some((d) => d.property.toLowerCase() === "state" && String(d.current).toLowerCase() === "disabled")) {
    return "suspicious";
  }
  return "review";
}

/** Poll Microsoft's TCM drifts for `packId` and reconcile open drift items in SQLite. */
export async function syncPackTcmDrifts(
  packId: string,
  deps: DriftSyncDeps = {},
): Promise<{ synced: number; resolved: number; monitorHealthy: boolean }> {
  const pack: DriftPack = loadPackOrThrow(packId);
  const packRow = driftPacksDao.findById(packId);
  if (!packRow?.enabled || !packRow.monitorId) {
    return { synced: 0, resolved: 0, monitorHealthy: false };
  }

  const transport = deps.transport ?? activeDriftApp().transport;
  const tcmDeps: TcmDeps = deps.tcm ?? { transport, getOne: (p) => transport.getOne(p).then((r) => r.data) };
  const [drifts, results, audits] = await Promise.all([
    listDrifts({ monitorId: packRow.monitorId }, tcmDeps),
    listMonitoringResults({ monitorId: packRow.monitorId }, tcmDeps).catch(() => []),
    fetchRecentDirectoryAudits(transport),
  ]);

  const ignoredProps = new Set(pack.ignore.map((i) => i.property.toLowerCase()));
  // Bound replay tracking by the current response, not the lifetime of this pack.
  const pending = new Set<string>();
  const activeKeys = new Set<string>();
  let synced = 0;

  const observations = drifts.flatMap((d) => {
    if (d.status.toLowerCase() !== "active") return [];
    const diffs: DriftPropertyDiff[] = (d.driftedProperties ?? [])
      .filter((p) => !ignoredProps.has(p.propertyName.toLowerCase()))
      .map((p) => ({
        property: p.propertyName,
        expected: p.desiredValue,
        current: p.currentValue,
      }));
    if (diffs.length === 0 && (d.driftedProperties?.length ?? 0) > 0) return [];

    const kind = inferDriftKind(d);
    const resourceName = d.baselineResourceDisplayName || d.resourceType;
    const resourceKey = stableResourceKey(d);
    const key = JSON.stringify([d.monitorId, d.id, d.firstReportedDateTime, resourceKey, kind, replayDiffs(diffs)]);
    pending.add(key);
    return [{ d, kind, resourceName, resourceKey, diffs, key }];
  });
  if (pending.size) {
    for (const item of driftItemsDao.acceptedTcmObservations(packId, packRow.monitorId)) {
      pending.delete(JSON.stringify([
        packRow.monitorId, item.eventId, item.reportedAt, item.resourceKey, item.kind, replayDiffs(JSON.parse(item.diffs)),
      ]));
      if (!pending.size) break;
    }
  }
  for (const { d, kind, resourceName, resourceKey, diffs, key } of observations) {
    if (!pending.has(key)) continue;
    const attr = matchAuditAttribution(audits, resourceName, d.resourceInstanceIdentifier);
    const label = classifyDriftLabel(d.resourceType, diffs, attr.actor);

    activeKeys.add(`${resourceKey}|${kind}`);
    driftItemsDao.upsertOpen({
      packId,
      kind,
      resourceType: d.resourceType,
      resourceName,
      resourceKey,
      diffs,
      label,
      context: {
        tcmDriftId: d.id,
        reportedAt: d.firstReportedDateTime ?? null,
        monitorId: d.monitorId,
        ...attr,
      },
      seenAt: d.firstReportedDateTime ?? new Date().toISOString(),
    });
    synced++;
  }

  const resolved = driftItemsDao.resolveAbsentOpen(
    packId,
    (r) => !r.resourceType.startsWith("argus.check.") && r.context?.source !== "live-diff",
    activeKeys,
  );

  const latestResult = results[0];
  const monitorHealthy = !latestResult || latestResult.runStatus !== "failed";
  return { synced, resolved, monitorHealthy };
}

/** Run Argus-native checks (`privileged-role-holders`, `break-glass-excluded-from-ca`) for an enabled pack. */
export async function runPackArgusChecks(
  packId: string,
  deps: DriftSyncDeps = {},
): Promise<{ found: number; resolved: number }> {
  const pack = loadPackOrThrow(packId);
  const packRow = driftPacksDao.findById(packId);
  if (!packRow?.enabled) return { found: 0, resolved: 0 };

  const transport = deps.transport ?? activeDriftApp().transport;
  let found = 0;
  let resolved = 0;

  for (const w of pack.watch) {
    if (!("check" in w)) continue;
    if (w.check === "privileged-role-holders") {
      const res = await runPrivilegedRoleCheck(packId, w, transport);
      found += res.found;
      resolved += res.resolved;
    } else if (w.check === "break-glass-excluded-from-ca") {
      const res = await runBreakGlassExclusionCheck(packId, transport);
      found += res.found;
      resolved += res.resolved;
    }
  }
  const live = await runLiveEntraBaselineDiff(packId, transport);
  found += live.found;
  resolved += live.resolved;
  return { found, resolved };
}

/** Run both TCM drift sync and Argus-native checks across every enabled drift pack. */
export async function runAllEnabledDriftChecks(
  opts: { includeTcm?: boolean; deps?: DriftSyncDeps } = {},
): Promise<{ checkedPacks: number; openCount: number; errors: string[] }> {
  if (!isDriftConfigured()) {
    return { checkedPacks: 0, openCount: driftItemsDao.openCount(), errors: [] };
  }
  const enabled = driftPacksDao.enabled();
  const known = new Set(loadDriftPacks().entries.map((e) => e.pack.id));
  const errors: string[] = [];
  let checkedPacks = 0;

  for (const row of enabled) {
    if (!known.has(row.id)) continue;
    checkedPacks++;
    try {
      if (!driftBaselinesDao.latest(row.id) && !opts.deps && process.env.NODE_ENV !== "test") {
        await bootstrapPackBaseline(row.id, "auto-recovery");
        continue;
      }
      await runPackArgusChecks(row.id, opts.deps);
      if (opts.includeTcm !== false && row.monitorId) {
        await syncPackTcmDrifts(row.id, opts.deps);
      }
    } catch (err) {
      errors.push(`${row.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const openCount = driftItemsDao.openCount();
  if (checkedPacks > 0) {
    auditDao.record({
      action: "drift.check_completed",
      provider: "microsoft365-drift",
      outcome: errors.length === 0 ? "success" : "partial",
      detail: { checkedPacks, openCount, ...(errors.length > 0 ? { errors } : {}) },
    });
  }
  return { checkedPacks, openCount, errors };
}
