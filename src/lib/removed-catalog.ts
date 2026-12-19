import { draftIdOf } from "./catalog-drafts";
/**
 * Catalog items that were deleted from Argus, and what happens to work saved
 * against them. Migration 0040 applies the same table to an existing database;
 * backup import and the run paths use it for bundles and rows made before that.
 *
 * A `replacement` moves the saved job to another report and sets `params` on it so
 * the new report runs the way the old one did (the old reports had no such
 * setting, so these values replace whatever a job carried under the same name).
 * Without one, the saved job or policy is paused and keeps its old id.
 */
export interface RemovedCatalogItem {
  kind: "report" | "automation";
  id: string;
  name: string;
  replacement?: { id: string; name: string; params?: Record<string, unknown> };
}

const DIGEST = "security-alerts-digest";
const GROUPS_AND_SITES = "groups-and-sites-activity";

export const REMOVED_REPORTS: Readonly<Record<string, RemovedCatalogItem>> = {
  "dlp-alerts": {
    kind: "report",
    id: "dlp-alerts",
    name: "DLP Alerts",
    replacement: {
      id: DIGEST,
      name: "Security Alerts Digest",
      params: { source: "dataLossPrevention", statusMode: "all" },
    },
  },
  "m365-groups-activity": {
    kind: "report",
    id: "m365-groups-activity",
    name: "M365 Groups Activity",
    replacement: { id: GROUPS_AND_SITES, name: "Microsoft 365 Groups and SharePoint Sites Activity", params: { inactiveDays: 7 } },
  },
  "sharepoint-site-usage": {
    kind: "report",
    id: "sharepoint-site-usage",
    name: "SharePoint Site Usage",
    replacement: { id: GROUPS_AND_SITES, name: "Microsoft 365 Groups and SharePoint Sites Activity", params: { inactiveDays: 7 } },
  },
  "sp-risk-detections": {
    kind: "report",
    id: "sp-risk-detections",
    name: "Service Principal Risk Detections",
    replacement: { id: "risky-service-principals", name: "Risky Service Principals" },
  },
  "active-users-counts": { kind: "report", id: "active-users-counts", name: "Active Users per Service" },
  "teams-user-activity": { kind: "report", id: "teams-user-activity", name: "Teams User Activity" },
  "custom-attr-audits": { kind: "report", id: "custom-attr-audits", name: "Custom Security Attribute Audit" },
  "manual-graph-query": { kind: "report", id: "manual-graph-query", name: "Manual Graph Query" },
};

export const REMOVED_AUTOMATIONS: Readonly<Record<string, RemovedCatalogItem>> = {
  "expired-app-secret-hygiene": {
    kind: "automation",
    id: "expired-app-secret-hygiene",
    name: "Expired App Secret Cleanup & Owner Enforcement",
  },
};

/** The audit action migration 0040 (and an import) records for each job or policy it moved or paused. */
export const CATALOG_REMOVAL_ACTION = "catalog.item_removed";

export function removedReport(id: string): RemovedCatalogItem | undefined {
  return Object.prototype.hasOwnProperty.call(REMOVED_REPORTS, id) ? REMOVED_REPORTS[id] : undefined;
}

export function removedAutomation(id: string): RemovedCatalogItem | undefined {
  return Object.prototype.hasOwnProperty.call(REMOVED_AUTOMATIONS, id) ? REMOVED_AUTOMATIONS[id] : undefined;
}

/**
 * Where a job saved against `reportType` goes now: the same report and params when
 * nothing changed, the replacement with merged params, or `paused` when its report
 * was deleted with nothing to take its place.
 */
export function migrateSavedReport(
  reportType: string,
  params: Record<string, unknown>,
): { reportType: string; params: Record<string, unknown>; change: "none" | "moved" | "paused" } {
  const removed = removedReport(reportType);
  if (!removed) return { reportType, params, change: "none" };
  if (!removed.replacement) return { reportType, params, change: "paused" };
  return {
    reportType: removed.replacement.id,
    params: { ...params, ...(removed.replacement.params ?? {}) },
    change: "moved",
  };
}

/** Why a saved job can't run: its report was deleted, or was never in this catalog. */
export function missingReportMessage(reportType: string): string {
  const draftId = draftIdOf(reportType);
  if (draftId !== null) {
    return `The draft "${draftId}" is not in the drafts folder, or it no longer passes its checks. Fix it in Catalog → My drafts, or delete this job.`;
  }
  const removed = removedReport(reportType);
  if (removed?.replacement) {
    return `The "${removed.name}" report was removed from Argus. Use "${removed.replacement.name}" (${removed.replacement.id}) instead.`;
  }
  if (removed) return `The "${removed.name}" report was removed from Argus and nothing replaces it. Delete this job, or keep it paused for its history.`;
  return `Report "${reportType}" is not in the catalog. Delete this job, or keep it paused for its history.`;
}

/** Why a saved policy can't run: its automation was deleted, or was never in this catalog. */
export function missingAutomationMessage(automationType: string): string {
  const removed = removedAutomation(automationType);
  if (removed) {
    return `The "${removed.name}" automation was removed from Argus and nothing replaces it. Past changes can still be rolled back from their runs. Delete this policy when you no longer need its history.`;
  }
  return `Automation "${automationType}" is not in the catalog. Delete this policy, or keep it paused for its history.`;
}
