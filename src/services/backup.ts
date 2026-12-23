import { getDb } from "@/db/client";
import { jobsDao } from "@/db/dao/jobs";
import { settingsDao } from "@/db/dao/settings";
import { maintenanceWindowsDao } from "@/db/dao/maintenance-windows";
import { alertsDao } from "@/db/dao/alerts";
import { usersDao } from "@/db/dao/users";
import { convertLegacyRecipients, legacyGroup, POLICY_WHEN, type LegacyItem } from "@/db/alerts-conversion";
import { integrationsDao } from "@/db/dao/integrations";
import { automationPoliciesDao } from "@/db/dao/automations";
import { addOrReplaceJob, removeAutomationPolicy, removeJob, rescheduleAll } from "@/services/scheduler";
import { ValidationError } from "@/lib/errors";
import type { Alert, AutomationPolicy, Job, MaintenanceWindow, ProtectedPrincipal, Settings } from "@/db/schema";
import { organizationLogoSchema, protectedPrincipalsSchema, timeZoneSchema } from "@/lib/validation";
import { auditDao } from "@/db/dao/audit";
import { getReport } from "@/services/reports/registry";
import { CATALOG_REMOVAL_ACTION, migrateSavedReport, removedAutomation, removedReport } from "@/lib/removed-catalog";

/**
 * What a bundle exported before Alerts carried instead (DESIGN.md → Alerts): per-job and
 * per-policy recipients, recipient groups, Settings fallback recipients and admin contacts.
 * Import turns them into alerts.
 */
interface LegacyRecipients {
  recipients?: string[];
  recipientGroupIds?: string[];
  notifyOn?: string;
  /** A job's report template, from bundles exported before templates were removed: ignored. */
  templateId?: unknown;
}
interface LegacyGroupRow {
  id: string;
  name: string;
  staticMembers?: string[];
  cachedEntraMembers?: { email?: string }[];
}

/** Portable config snapshot — jobs + maintenance windows + alerts + automation policies + non-secret settings. NEVER includes vault credentials or the master key (BK-1). */
export interface BackupPayload {
  version: 1;
  exportedAt: string;
  jobs: (Job & LegacyRecipients)[];
  /** Legacy field accepted (and ignored) when importing bundles from older versions. */
  templates?: unknown[];
  maintenanceWindows?: MaintenanceWindow[];
  alerts?: Alert[];
  automationPolicies?: (AutomationPolicy & LegacyRecipients)[];
  /** Old bundles only. */
  recipientGroups?: LegacyGroupRow[];
  settings: {
    /** Old bundles only (with recipientGroups). */
    globalRecipients?: string[];
    globalRecipientGroupIds?: string[];
    adminContacts?: string[];
    language: "en" | "he";
    timezone: string;
    retentionDays: number;
    fromAddress: string | null;
    replyTo: string | null;
    organizationDisplayName?: string | null;
    organizationLogo?: string | null;
    alertThreshold?: number;
    protectedPrincipals?: ProtectedPrincipal[];
    protectedMode?: "report" | "skip";
  };
}

export function exportBackup(): BackupPayload {
  const s = settingsDao.get();
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    jobs: jobsDao.findAll(),
    maintenanceWindows: maintenanceWindowsDao.list(),
    alerts: alertsDao.list(),
    automationPolicies: automationPoliciesDao.findAll(),
    settings: {
      language: s.language,
      timezone: s.timezone,
      retentionDays: s.retentionDays,
      fromAddress: s.fromAddress,
      replyTo: s.replyTo,
      organizationDisplayName: s.organizationDisplayName ?? null,
      organizationLogo: s.organizationLogo ?? null,
      alertThreshold: s.alertThreshold,
      protectedPrincipals: s.protectedPrincipals,
      protectedMode: s.protectedMode,
    },
  };
}

/** Validate the shape up front so a malformed payload writes nothing (BK-4). */
function assertValid(p: unknown): asserts p is BackupPayload {
  const b = p as Partial<BackupPayload>;
  if (!b || b.version !== 1) throw new ValidationError("Unsupported or missing backup version");
  if (!Array.isArray(b.jobs)) throw new ValidationError("Backup must include jobs[]");
  if (b.jobs.some((j) => !j?.id)) throw new ValidationError("Every job needs an id");
  if (b.maintenanceWindows !== undefined) {
    if (!Array.isArray(b.maintenanceWindows)) throw new ValidationError("maintenanceWindows must be an array");
    if (b.maintenanceWindows.some((w) => !w?.id)) throw new ValidationError("Every maintenance window needs an id");
  }
  if (b.alerts !== undefined) {
    if (!Array.isArray(b.alerts)) throw new ValidationError("alerts must be an array");
    if (b.alerts.some((a) => a?.pendingEmails !== undefined && (!Array.isArray(a.pendingEmails) || a.pendingEmails.some((e) => typeof e !== "string")))) throw new ValidationError("Invalid held addresses");
    if (b.alerts.some((a) => !a?.id || !a.name || !a.covers || !a.when)) throw new ValidationError("Every alert needs an id, name, covers and when");
  }
  if (b.recipientGroups !== undefined) {
    if (!Array.isArray(b.recipientGroups)) throw new ValidationError("recipientGroups must be an array");
    if (b.recipientGroups.some((g) => !g?.id)) throw new ValidationError("Every recipient group needs an id");
  }
  if (b.automationPolicies !== undefined) {
    if (!Array.isArray(b.automationPolicies)) throw new ValidationError("automationPolicies must be an array");
    if (b.automationPolicies.some((p) => !p?.id)) throw new ValidationError("Every automation policy needs an id");
  }
  if (b.settings !== undefined && (b.settings === null || typeof b.settings !== "object" || Array.isArray(b.settings))) {
    throw new ValidationError("settings must be an object");
  }
  const timezone: unknown = b.settings?.timezone;
  if (!isEmptyValue(timezone) && !timeZoneSchema.safeParse(timezone).success) {
    throw new ValidationError(
      `The backup's time zone ${JSON.stringify(timezone).slice(0, 80)} doesn't exist, so nothing was imported. Change settings.timezone in the file to a name such as Europe/London or UTC, and import it again.`,
    );
  }
  // Address lists (current alerts and older bundles' recipients) must be lists of text.
  const lists = [
    ...(b.alerts ?? []).flatMap((a) => [a.emails, a.userIds]),
    ...[...b.jobs, ...(b.automationPolicies ?? [])].flatMap((r) => [r.recipients, r.recipientGroupIds]),
    ...(b.recipientGroups ?? []).map((g) => g.staticMembers),
    b.settings?.globalRecipients,
    b.settings?.globalRecipientGroupIds,
    b.settings?.adminContacts,
  ];
  const entra = (b.recipientGroups ?? []).map((g) => g.cachedEntraMembers);
  if (
    lists.some((l) => l !== undefined && l !== null && !isStringList(l)) ||
    entra.some((l) => l !== undefined && l !== null && (!Array.isArray(l) || l.some((m) => typeof m?.email !== "string" && m?.email !== undefined)))
  ) {
    throw new ValidationError("Recipients and addresses in the backup must be lists of text");
  }
}

function isStringList(v: unknown): boolean {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** Settings keys a bundle may carry. Anything else (masterKeyHash, permission state, …) is ignored. */
const IMPORTABLE_SETTINGS = [
  "language",
  "timezone",
  "retentionDays",
  "fromAddress",
  "replyTo",
  "organizationDisplayName",
  "organizationLogo",
  "alertThreshold",
  "protectedPrincipals",
  "protectedMode",
] as const satisfies readonly (keyof BackupPayload["settings"])[];

type ImportableSettingKey = (typeof IMPORTABLE_SETTINGS)[number];
export type SettingsPatch = Partial<Pick<Settings, ImportableSettingKey>>;

function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
}

/**
 * The settings patch an import would apply. Only whitelisted keys the bundle explicitly
 * carries are applied, and a bundle's empty/null value never clears a value the target
 * already has (H6) — e.g. a bundle exported before a from-address was configured must not
 * wipe the target's from-address. Unchanged keys are omitted.
 */
export function settingsPatchFor(bundle: Partial<BackupPayload["settings"]> | undefined, current: Settings): SettingsPatch {
  const patch: Record<string, unknown> = {};
  if (!bundle || typeof bundle !== "object") return patch;

  const legacyVars = (bundle as { templateVariables?: unknown }).templateVariables;
  const legacyLogo =
    legacyVars && typeof legacyVars === "object" && !Array.isArray(legacyVars)
      ? (legacyVars as Record<string, unknown>).logo
      : undefined;
  const effectiveBundle: Partial<BackupPayload["settings"]> =
    isEmptyValue(bundle.organizationLogo) && typeof legacyLogo === "string" && organizationLogoSchema.safeParse(legacyLogo).success
      ? { ...bundle, organizationLogo: legacyLogo }
      : bundle;

  for (const key of IMPORTABLE_SETTINGS) {
    if (!Object.prototype.hasOwnProperty.call(effectiveBundle, key)) continue;
    const next = effectiveBundle[key];
    if (next === undefined) continue;
    if (key === "organizationLogo" && next !== null && !organizationLogoSchema.safeParse(next).success) continue;
    if (key === "protectedPrincipals" && !protectedPrincipalsSchema.safeParse(next).success) continue;
    if (key === "protectedMode" && next !== "report" && next !== "skip") continue;
    if (key === "timezone" && !timeZoneSchema.safeParse(next).success) continue;
    const cur = current[key];
    if (isEmptyValue(next) && !isEmptyValue(cur)) continue;
    if (JSON.stringify(next) === JSON.stringify(cur)) continue;
    patch[key] = next;
  }
  return patch as SettingsPatch;
}

export interface ImportPreviewItem {
  id: string;
  name: string;
  action: "create" | "update";
}

export interface ImportPreviewJob extends ImportPreviewItem {
  /** The report the job will run after import (a deleted report's replacement, see `catalog`). */
  reportType: string;
  /**
   * moved: the bundle names a deleted report, and the job moves to its replacement.
   * removed: the bundle names a deleted report with no replacement, so the job stays paused.
   * unknown: the report is not in this catalog at all, so the job stays paused.
   */
  catalog?: "moved" | "removed" | "unknown";
  /** The report the bundle names, when `catalog` says it changed or is missing. */
  bundleReportType?: string;
  /** True when the job carries a schedule (preset or cron) that would fire once activated. */
  scheduled: boolean;
  /** Status in the bundle. */
  bundleStatus: Job["status"];
  /** Status the job will have after import (always "disabled" unless `activate` is set). */
  importedStatus: Job["status"];
}

export interface ImportPreview {
  exportedAt: string | null;
  jobs: { create: number; update: number; scheduled: number; items: ImportPreviewJob[] };
  alerts: { create: number; update: number; items: ImportPreviewItem[] };
  maintenanceWindows: { create: number; update: number; items: ImportPreviewItem[] };
  /** Settings keys the import would change on the target (values stay out of the preview). */
  settingsChanges: string[];
  /** Read-only target context — never includes credentials. */
  integration: { provider: "microsoft365"; status: "connected" | "disconnected" | "error"; connected: boolean };
  /** Whether jobs would be activated (explicit opt-in only). */
  activate: boolean;
}

function summarize<T extends { id: string; name?: string }>(rows: T[], exists: (id: string) => boolean) {
  const items: ImportPreviewItem[] = rows.map((r) => ({ id: r.id, name: r.name ?? r.id, action: exists(r.id) ? "update" : "create" }));
  return {
    create: items.filter((i) => i.action === "create").length,
    update: items.filter((i) => i.action === "update").length,
    items,
  };
}

function hasSchedule(j: Job): boolean {
  return j.scheduleType === "cron" ? !!j.cronExpression : !!j.schedulePreset;
}

/** The job's report and params after import: a deleted report moves to its replacement. */
function importedReport(j: Job): { reportType: string; params: Record<string, unknown>; catalog?: ImportPreviewJob["catalog"] } {
  const params = j.params && typeof j.params === "object" && !Array.isArray(j.params) ? j.params : {};
  const m = migrateSavedReport(j.reportType, params);
  if (m.change === "moved") return { reportType: m.reportType, params: m.params, catalog: "moved" };
  if (m.change === "paused") return { reportType: m.reportType, params: m.params, catalog: "removed" };
  return getReport(m.reportType) ? { reportType: m.reportType, params: m.params } : { reportType: m.reportType, params: m.params, catalog: "unknown" };
}

/** A job whose report is not in this catalog always lands paused: switched on, it could only fail. */
function importedStatus(j: Job, activate: boolean): Job["status"] {
  const c = importedReport(j).catalog;
  if (c === "removed" || c === "unknown") return "disabled";
  return activate && j.status !== "disabled" ? "active" : "disabled";
}

const hasLegacyRecipients = (p: BackupPayload) =>
  p.recipientGroups !== undefined ||
  p.settings?.adminContacts !== undefined ||
  p.settings?.globalRecipients !== undefined ||
  [...p.jobs, ...(p.automationPolicies ?? [])].some((r) => r.recipients !== undefined || r.recipientGroupIds !== undefined);

/** The bundle's alerts; for an old bundle, its recipients converted the way migration 0038 does. */
function bundleAlerts(p: BackupPayload): Alert[] {
  if (p.alerts || !hasLegacyRecipients(p)) return p.alerts ?? [];
  const groups = new Map((p.recipientGroups ?? []).map((g) => [g.id, legacyGroup(g.name, g.staticMembers ?? [], g.cachedEntraMembers ?? [])]));
  const item = (kind: LegacyItem["kind"], r: { id: string; name: string } & LegacyRecipients, when: LegacyItem["when"]): LegacyItem => ({
    kind,
    id: r.id,
    name: r.name,
    recipients: r.recipients ?? [],
    groupIds: r.recipientGroupIds ?? [],
    when,
  });
  const items = [
    ...p.jobs.map((j) => item("report", j, "found")),
    ...(p.automationPolicies ?? []).map((a) => item("automation", a, POLICY_WHEN[a.notifyOn ?? ""] ?? "found")),
  ];
  const fallback = { recipients: p.settings?.globalRecipients ?? [], groupIds: p.settings?.globalRecipientGroupIds ?? [] };
  const users = usersDao.list().flatMap((u) => (u.email ? [{ id: u.id, email: u.email, disabled: Boolean(u.disabledAt) }] : []));
  const now = new Date().toISOString();
  return convertLegacyRecipients(items, groups, fallback, p.settings?.adminContacts ?? [], users, alertsDao.list().map((a) => a.name)).map(
    (a) => ({ ...a, createdAt: now, updatedAt: now }),
  );
}

/** Drop the pre-Alerts recipient fields an old bundle's rows still carry. */
function withoutLegacy<T extends LegacyRecipients>(row: T): Omit<T, keyof LegacyRecipients> {
  const { recipients: _r, recipientGroupIds: _g, notifyOn: _n, templateId: _t, ...rest } = row;
  return rest;
}

/**
 * The Activity event migration 0040 writes, for a job or policy an import moved or
 * paused because its catalog item was deleted (a bundle exported before the deletion).
 */
function recordRemoval(kind: "report" | "automation", id: string, name: string, removedId: string): void {
  const removed = kind === "report" ? removedReport(removedId) : removedAutomation(removedId);
  if (!removed) return;
  auditDao.record({
    action: CATALOG_REMOVAL_ACTION,
    outcome: removed.replacement ? "success" : "partial",
    detail: {
      kind,
      ...(kind === "report" ? { jobId: id } : { policyId: id }),
      name,
      removedId,
      removedName: removed.name,
      replacementId: removed.replacement?.id ?? null,
      replacementName: removed.replacement?.name ?? null,
      change: removed.replacement ? "moved" : "paused",
      source: "import",
    },
  });
}

/** Dry run (H6): validate the bundle and describe what an import would do. Writes nothing. */
export function previewImport(payload: unknown, opts: { activate?: boolean } = {}): ImportPreview {
  assertValid(payload);
  const activate = opts.activate === true;
  const existingJobs = new Set(jobsDao.findAll().map((j) => j.id));
  const existingAlerts = new Set(alertsDao.list().map((a) => a.id));
  const existingWindows = new Set(maintenanceWindowsDao.list().map((w) => w.id));
  const jobs = summarize(payload.jobs, (id) => existingJobs.has(id));
  const jobItems: ImportPreviewJob[] = payload.jobs.map((j, i) => {
    const target = importedReport(j);
    return {
      ...jobs.items[i],
      reportType: target.reportType,
      ...(target.catalog ? { catalog: target.catalog, bundleReportType: j.reportType } : {}),
      scheduled: hasSchedule(j),
      bundleStatus: j.status === "disabled" ? "disabled" : "active",
      importedStatus: importedStatus(j, activate),
    };
  });
  const status = integrationsDao.findByProvider("microsoft365")?.status ?? "disconnected";
  return {
    exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : null,
    jobs: { create: jobs.create, update: jobs.update, scheduled: jobItems.filter((j) => j.scheduled).length, items: jobItems },
    alerts: summarize(bundleAlerts(payload), (id) => existingAlerts.has(id)),
    maintenanceWindows: summarize(payload.maintenanceWindows ?? [], (id) => existingWindows.has(id)),
    settingsChanges: Object.keys(settingsPatchFor(payload.settings, settingsDao.get())),
    integration: { provider: "microsoft365", status, connected: status === "connected" },
    activate,
  };
}

/** Scheduler hooks used after an import commits (overridable for tests). */
export interface BackupDeps {
  addOrReplaceJob: (id: string) => boolean;
  removeJob: (id: string) => void;
  rescheduleAll: () => unknown;
}

const defaultDeps: BackupDeps = { addOrReplaceJob, removeJob, rescheduleAll };

export interface ImportCounts {
  jobs: number;
  maintenanceWindows: number;
  alerts: number;
  /** Jobs the import left paused (all of them unless `activate` was requested). */
  pausedJobs: number;
  /** Automation policies imported; always paused and in audit (what-if) mode. */
  automationPolicies: number;
}

/**
 * Restore a config bundle. Every imported job lands `disabled` (paused) unless
 * `opts.activate` is explicitly true — a config bundle is not a vault backup, and
 * an import must never silently start sending reports on a new target (H6). The
 * import never triggers a run or a dispatch. Automation policies always land
 * paused AND in audit (what-if) mode, even with `activate`: a bundle must never be
 * able to switch on tenant changes; enforce is re-enabled by an operator.
 */
export function importBackup(
  payload: unknown,
  opts: { activate?: boolean } = {},
  deps: BackupDeps = defaultDeps,
): ImportCounts {
  assertValid(payload);
  const activate = opts.activate === true;

  const before = settingsDao.get();
  const settingsPatch = settingsPatchFor(payload.settings, before);
  const importedAlerts = bundleAlerts(payload);

  const counts = getDb().transaction(() => {
    const existingJobs = new Set(jobsDao.findAll().map((j) => j.id));
    const existingWindows = new Set(maintenanceWindowsDao.list().map((w) => w.id));
    const existingAlerts = alertsDao.list();
    const alertById = new Map(existingAlerts.map((a) => [a.id, a]));
    const alertByName = new Map(existingAlerts.map((a) => [a.name.toLowerCase(), a]));

    let jobs = 0;
    let pausedJobs = 0;
    for (const j of payload.jobs) {
      const target = importedReport(j);
      const row = { ...withoutLegacy(j), reportType: target.reportType, params: target.params, status: importedStatus(j, activate) };
      if (row.status === "disabled") pausedJobs++;
      if (existingJobs.has(j.id)) jobsDao.update(j.id, row);
      else jobsDao.create(row);
      if (target.catalog === "moved" || target.catalog === "removed") recordRemoval("report", j.id, j.name, j.reportType);
      jobs++;
    }
    let windows = 0;
    for (const w of payload.maintenanceWindows ?? []) {
      if (existingWindows.has(w.id)) maintenanceWindowsDao.update(w.id, w);
      else maintenanceWindowsDao.create(w);
      windows++;
    }
    let automationPolicies = 0;
    for (const p of payload.automationPolicies ?? []) {
      // A policy deleted here since the backup comes back (its row was kept for its runs).
      const row = { ...withoutLegacy(p), status: "disabled" as const, mode: "audit" as const, deletedAt: null };
      if (automationPoliciesDao.findByIdIncludingDeleted(p.id)) automationPoliciesDao.update(p.id, row);
      else automationPoliciesDao.create(row);
      if (removedAutomation(p.automationType)) recordRemoval("automation", p.id, p.name, p.automationType);
      automationPolicies++;
    }
    // Alerts last: they name the jobs and policies above. A name already used by another alert gets " (imported)".
    for (const a of importedAlerts) {
      const input = { name: a.name, covers: a.covers, userIds: a.userIds, emails: a.emails, pendingEmails: a.pendingEmails ?? alertById.get(a.id)?.pendingEmails ?? [], when: a.when };
      const clash = alertByName.get(a.name.trim().toLowerCase());
      const name = clash && clash.id !== a.id ? `${a.name.slice(0, 109)} (imported)` : a.name;
      const saved = alertById.has(a.id)
        ? alertsDao.update(a.id, { ...input, name })
        : alertsDao.create({ ...input, id: a.id, name });
      if (saved) {
        alertById.set(saved.id, saved);
        alertByName.set(saved.name.toLowerCase(), saved);
      }
    }
    if (Object.keys(settingsPatch).length) settingsDao.update(settingsPatch);
    return { jobs, maintenanceWindows: windows, alerts: importedAlerts.length, pausedJobs, automationPolicies };
  });

  // Scheduler sync after commit so failed imports never mutate live timers.
  // Paused jobs only drop a live timer an overwritten job may have had; imported
  // jobs are registered only with the explicit `activate` opt-in.
  for (const j of payload.jobs) {
    if (importedStatus(j, activate) === "active") deps.addOrReplaceJob(j.id);
    else deps.removeJob(j.id);
  }
  // Imported automation policies are always paused: drop any live timer an overwritten one had.
  for (const p of payload.automationPolicies ?? []) removeAutomationPolicy(p.id);
  // A timezone change re-times the target's existing active jobs (imported ones stay paused).
  if (settingsPatch.timezone !== undefined) deps.rescheduleAll();
  return counts;
}
