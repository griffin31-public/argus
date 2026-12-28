import { auditDao } from "@/db/dao/audit";
import { driftBaselinesDao, driftItemsDao, driftPacksDao } from "@/db/dao/drift";
import {
  ACTIVE_SNAPSHOT_STATUSES,
  explainDriftFailure,
  DRIFT_WORKLOAD_LABEL,
  humanizeDriftItem,
  summarizeWatchedGroups,
  type DriftFailureReason,
  type DriftPackFailure,
  type HumanDriftItem,
  type WatchedCategorySummary,
} from "@/lib/drift-human";
import { loadDriftPacks, type DriftPack } from "@/plugins/yaml-drift-packs";
import { driftAppChoice, isDriftProvisionedWithReporting, utcmRoleGivenAt, utcmWorkloadSetupNote, type DriftAppChoice } from "@/services/graph/drift-client";
import { getPackSnapshotStatus, isDriftConfigured, monitoredResources, type SnapshotResponse } from "./baseline";

export interface DriftPackView {
  id: string;
  name: string;
  description: string;
  workload: DriftPack["workload"];
  workloadLabel: string;
  setupNote: string | null;
  /** A role UTCM needs that only an admin's explicit grant adds, and when Argus gave it. */
  utcmRole: { name: string; granted: boolean; grantedAt: string | null } | null;
  severity: "high" | "medium" | "low";
  enabled: boolean;
  monitorId: string | null;
  /** On, but Microsoft never accepted the monitor its saved settings need. */
  missingMonitor?: boolean;
  baseline: {
    version: number;
    resourceCount: number;
    approvedBy: string;
    approvedAt: string;
  } | null;
  watched: {
    groups: WatchedCategorySummary[];
    roleDefinitionsCount: number;
  };
  watchTypes: string[];
  snapshot: SnapshotResponse | null;
  lastError?: DriftPackFailure | null;
}

const VALID_REASONS = new Set<DriftFailureReason>(["limit", "license", "permissions", "role", "unsupported", "error"]);

function failureFromAudit(
  workload: DriftPack["workload"],
  detail: Record<string, unknown>,
  createdAt: string,
): DriftPackFailure | null {
  const summary = typeof detail.summary === "string" ? detail.summary.trim() : "";
  const action = typeof detail.action === "string" ? detail.action.trim() : "";
  const badge = typeof detail.badge === "string" ? detail.badge.trim() : "";
  if (!summary || !action || !badge) return null;
  const rawReason = typeof detail.reason === "string" ? detail.reason : "error";
  const reason: DriftFailureReason = VALID_REASONS.has(rawReason as DriftFailureReason)
    ? (rawReason as DriftFailureReason)
    : "error";
  const technical = typeof detail.technical === "string" ? detail.technical : summary;
  // An entry from before v0.9.3 gives a refused monitor the general text.
  if (reason === "error") return { ...explainDriftFailure({ workload, rawError: technical }), at: createdAt };
  return { reason, badge, summary, action, technical, at: createdAt };
}

export interface DriftOverview {
  configured: boolean;
  appChoice: DriftAppChoice;
  provisionedWithReporting: boolean;
  lastCheckedAt: string | null;
  counts: {
    open: number;
    accepted: number;
    ignored: number;
    reverted: number;
    all: number;
  };
  packs: DriftPackView[];
  items: HumanDriftItem[];
}

function utcmRoleView(name: string | undefined): DriftPackView["utcmRole"] {
  if (!name) return null;
  const grantedAt = utcmRoleGivenAt(name);
  return { name, granted: grantedAt !== null, grantedAt };
}

const WORKLOAD_ORDER: Record<DriftPack["workload"], number> = {
  entra: 0,
  intune: 1,
  exchange: 2,
  teams: 3,
  purview: 4,
};

export async function getDriftOverview(filterStatus?: "open" | "accepted" | "ignored" | "reverted" | "all"): Promise<DriftOverview> {
  const catalog = loadDriftPacks()
    .entries.map((e) => e.pack)
    .sort((a, b) => WORKLOAD_ORDER[a.workload] - WORKLOAD_ORDER[b.workload] || a.name.localeCompare(b.name));

  const packs: DriftPackView[] = await Promise.all(
    catalog.map(async (pack) => {
      // This can save the first baseline and turn the monitor on, so read the pack after it.
      const snapshot = await getPackSnapshotStatus(pack.id).catch(() => null);
      const row = driftPacksDao.findById(pack.id);
      const latest = driftBaselinesDao.latest(pack.id);
      let lastError: DriftPackFailure | null = null;
      if (snapshot && ACTIVE_SNAPSHOT_STATUSES.has(snapshot.status)) {
        lastError = null;
      } else if (snapshot?.failure) {
        lastError = { ...snapshot.failure, at: snapshot.completedAt ?? snapshot.startedAt };
      } else if (!snapshot || snapshot.status !== "succeeded") {
        const failedAudit = auditDao.findLatest("drift.snapshot_failed", (d) => d.packId === pack.id);
        const restored = failedAudit && auditDao.findLatest("drift.monitor_restored", (d) => d.packId === pack.id);
        if (
          failedAudit &&
          (!latest || failedAudit.createdAt > latest.approvedAt) &&
          (!restored || failedAudit.createdAt > restored.createdAt)
        ) {
          lastError = failureFromAudit(pack.workload, failedAudit.detail, failedAudit.createdAt);
        }
      }
      const learning = Boolean(snapshot && ACTIVE_SNAPSHOT_STATUSES.has(snapshot.status));
      const missingMonitor =
        !learning && Boolean(row?.enabled && !row.monitorId && latest && monitoredResources(latest.resources).length > 0);
      if (missingMonitor && !lastError) {
        lastError = {
          reason: "error",
          badge: "Not monitored",
          summary: `Microsoft isn't monitoring ${DRIFT_WORKLOAD_LABEL[pack.workload]} for this pack.`,
          action: "Try again to create the monitor.",
          technical: "The pack is on and has saved settings, but no Microsoft monitor.",
        };
      }
      return {
        id: pack.id,
        name: pack.name,
        description: pack.description,
        workload: pack.workload,
        workloadLabel: DRIFT_WORKLOAD_LABEL[pack.workload],
        // A pack with its own role explains that role instead.
        setupNote: pack.utcmRole ? null : utcmWorkloadSetupNote(pack.workload),
        utcmRole: utcmRoleView(pack.utcmRole),
        severity: pack.severity,
        enabled: row?.enabled ?? false,
        monitorId: row?.monitorId ?? null,
        missingMonitor,
        baseline: latest
          ? {
              version: latest.version,
              resourceCount: latest.resources.length,
              approvedBy: latest.approvedBy,
              approvedAt: latest.approvedAt,
            }
          : null,
        watched: summarizeWatchedGroups(pack, latest),
        watchTypes: pack.watch.map((w) => ("tcm" in w ? w.tcm : `argus.check.${w.check}`)),
        snapshot,
        lastError,
      };
    }),
  );

  const allItems = driftItemsDao.list({ status: "all" });
  const counts = {
    open: allItems.filter((i) => i.status === "open").length,
    accepted: allItems.filter((i) => i.status === "accepted").length,
    ignored: allItems.filter((i) => i.status === "ignored").length,
    reverted: allItems.filter((i) => i.status === "reverted").length,
    all: allItems.length,
  };

  const filtered = filterStatus && filterStatus !== "all"
    ? allItems.filter((i) => i.status === filterStatus)
    : allItems;

  const lastAudit = auditDao.findLatest("drift.check_completed");

  return {
    configured: isDriftConfigured(),
    appChoice: driftAppChoice(),
    provisionedWithReporting: isDriftProvisionedWithReporting(),
    lastCheckedAt: lastAudit?.createdAt ?? null,
    counts,
    packs,
    items: filtered.map(humanizeDriftItem),
  };
}
