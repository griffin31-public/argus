import type { ReportDefinition } from "./types";
import { validatePlugin } from "@/plugins/security";
import { loadDeclarativePlugins, type DeclarativePluginEntry, type QuarantinedPlugin } from "@/plugins/declarative";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { COMMUNITY_REPORTS_DIR, buildCommunityPlugin, communityIcon, loadCommunityDrafts, loadCommunityReports, type CommunityDraft, type CommunityReportEntry } from "@/plugins/community";
import { draftIdOf, draftReportType, type CatalogDraft } from "@/lib/catalog-drafts";
import { compareBuiltinOrder } from "./builtin-order";
import { compareSemver } from "@/services/update/releases";
import { loadYamlReports, type YamlReportEntry } from "@/plugins/yaml-reports";
import { ValidationError } from "@/lib/errors";
import { missingReportMessage } from "@/lib/removed-catalog";

interface LoadedCatalog {
  reports: Map<string, ReportDefinition<object>>;
  quarantined: QuarantinedPlugin[];
  /** Validated manifests (incl. inline contract fixtures) for registered declarative plugins. */
  declarative: Map<string, DeclarativePluginEntry>;
  /** Validated community YAML reports (`community-reports/`), with their fixtures and docs. */
  community: Map<string, CommunityReportEntry>;
  /** Built-in reports written in YAML (`reports/`), with their fixtures. */
  yaml: Map<string, YamlReportEntry>;
  /** The Reporting app's read list: scopes the built-in reports use. Community reports and drafts may use only these. */
  readList: ReadonlySet<string>;
}

function buildCatalog(): LoadedCatalog {
  const reports = new Map<string, ReportDefinition<object>>();
  const quarantined: QuarantinedPlugin[] = [];
  const declarative = new Map<string, DeclarativePluginEntry>();
  const community = new Map<string, CommunityReportEntry>();
  const yaml = new Map<string, YamlReportEntry>();

  // Built-in reports, all YAML (`reports/`).
  const builtinYaml = loadYamlReports();
  quarantined.push(...builtinYaml.quarantined);
  for (const entry of builtinYaml.entries) {
    const check = validatePlugin(entry.plugin);
    if (!check.ok) {
      quarantined.push({ id: entry.spec.id, file: entry.file, errors: check.errors });
      continue;
    }
    if (reports.has(entry.spec.id)) {
      quarantined.push({ id: entry.spec.id, file: entry.file, errors: [`id "${entry.spec.id}" collides with an existing report`] });
      continue;
    }
    reports.set(entry.spec.id, entry.plugin as unknown as ReportDefinition<object>);
    yaml.set(entry.spec.id, entry);
  }
  // One catalog order for every built-in, whatever it is written in.
  const ordered = [...reports.entries()].sort(([a], [b]) => compareBuiltinOrder(a, b));
  reports.clear();
  for (const [id, report] of ordered) reports.set(id, report);

  // Community YAML reports may only use scopes the built-in reports already need
  // (the Reporting app's read list) — they can never widen the app's consent.
  const builtinScopes = new Set([...reports.values()].flatMap((r) => r.requiredPermissions));
  const contributed = loadCommunityReports(builtinScopes);
  quarantined.push(...contributed.quarantined);
  for (const entry of contributed.entries) {
    if (reports.has(entry.plugin.id)) {
      quarantined.push({ id: entry.plugin.id, file: entry.file, errors: [`id "${entry.plugin.id}" collides with an existing report`] });
      continue;
    }
    reports.set(entry.plugin.id, entry.plugin as unknown as ReportDefinition<object>);
    community.set(entry.plugin.id, entry);
  }

  const runtime = loadDeclarativePlugins();
  quarantined.push(...runtime.quarantined);
  for (const entry of runtime.entries) {
    const decl = entry.plugin;
    if (reports.has(decl.id)) {
      quarantined.push({
        id: decl.id,
        errors: [`Declarative plugin id "${decl.id}" collides with a built-in or community report — rename the plugin`],
      });
      continue;
    }
    reports.set(decl.id, decl as unknown as ReportDefinition<object>);
    declarative.set(decl.id, entry);
  }

  return { reports, quarantined, declarative, community, yaml, readList: builtinScopes };
}

let cachedCatalog: LoadedCatalog | null = null;

function ensureLoaded(): LoadedCatalog {
  if (!cachedCatalog) cachedCatalog = buildCatalog();
  return cachedCatalog;
}

/** Force reload (used by tests or after adding declarative plugins on disk). */
export function reloadReports(): LoadedCatalog {
  cachedCatalog = buildCatalog();
  return cachedCatalog;
}

/**
 * A report by id. `draft:<id>` is a report draft run straight from its file
 * (a job scheduled from "My drafts"): it is read and checked again on every call,
 * so an edit to the draft changes the job, and a draft that is gone or no longer
 * passes its checks is a missing report. Drafts never join `listReports()`.
 */
export function getReport(id: string): ReportDefinition<object> | undefined {
  const draftId = draftIdOf(id);
  if (draftId !== null) return getDraftReport(draftId);
  return ensureLoaded().reports.get(id);
}

function getDraftReport(draftId: string): ReportDefinition<object> | undefined {
  const spec = getCommunityDraft(draftId)?.spec;
  if (!spec) return undefined;
  const plugin = buildCommunityPlugin(spec);
  return { ...plugin, id: draftReportType(draftId), name: `Draft: ${plugin.name}` } as unknown as ReportDefinition<object>;
}

export function listReports(): ReportDefinition<object>[] {
  return [...ensureLoaded().reports.values()];
}

/**
 * Refuse an unknown report for a new job, or for a job switched to it.
 * `currentType` is the job's saved report: keeping it is always allowed.
 */
export function assertReportOfferable(reportType: string, currentType?: string): void {
  if (reportType === currentType) return;
  if (!getReport(reportType)) throw new ValidationError(missingReportMessage(reportType), { reportType: "Unknown report" });
}

/**
 * Refuse switching a job on when its report is not in the catalog (deleted, or a
 * bundle from another install): it could only fail. It may stay saved, paused.
 */
export function assertReportRunnable(reportType: string): void {
  if (!getReport(reportType)) throw new ValidationError(missingReportMessage(reportType), { status: "Report not in the catalog" });
}

export function getQuarantinedPlugins(): QuarantinedPlugin[] {
  return [...ensureLoaded().quarantined];
}

/** Manifest + source file of a registered declarative plugin (contract tests / validation). */
export function getDeclarativeEntry(id: string): DeclarativePluginEntry | undefined {
  return ensureLoaded().declarative.get(id);
}

/** Spec, fixture and doc of a registered community report (contract tests / report:test). */
export function getCommunityEntry(id: string): CommunityReportEntry | undefined {
  return ensureLoaded().community.get(id);
}

/** A report draft and whether it shares its id with a report already in the catalog (a proposed change to it). */
export type CommunityDraftInfo = CommunityDraft & {
  inCatalog: boolean;
  repoCopy: boolean;
  /**
   * The catalog has this report at the draft's version or a newer one: it was
   * merged and reached this install, so its jobs can move to the catalog report.
   */
  inCatalogNow: boolean;
};

/**
 * Report drafts (`data/community-drafts/`), read from disk on every call so a
 * draft just edited shows its new state. Drafts never join the catalog; a job
 * can still run one as `draft:<id>` (see `getReport`).
 */
export function listCommunityDrafts(): CommunityDraftInfo[] {
  const catalog = ensureLoaded();
  return loadCommunityDrafts(catalog.readList).map((d) => {
    const inCatalog = catalog.reports.get(d.id);
    return {
      ...d,
      inCatalog: !!inCatalog,
      repoCopy: existsSync(join(COMMUNITY_REPORTS_DIR, `${d.id}.yaml`)),
      inCatalogNow: !!inCatalog && !!d.spec && compareSemver(inCatalog.version ?? "1.0.0", d.spec.version) >= 0,
    };
  });
}

/** Drafts as the catalog and `GET /api/catalog/drafts` show them (no spec, nothing that runs). */
export function listCatalogDrafts(): CatalogDraft[] {
  return listCommunityDrafts().map(({ spec, ...d }) => ({
    ...d,
    ready: !!spec,
    ...(spec
      ? { title: spec.title, summary: spec.summary, product: spec.product, author: spec.author, icon: communityIcon(spec.product) }
      : {}),
  }));
}

export function getCommunityDraft(id: string): CommunityDraftInfo | undefined {
  return listCommunityDrafts().find((d) => d.id === id);
}

/** Spec and fixture of a built-in YAML report (contract tests / validation). */
export function getYamlReportEntry(id: string): YamlReportEntry | undefined {
  return ensureLoaded().yaml.get(id);
}

/** A built-in report that must exist; throws when it is missing. */
export function requireReport(id: string): ReportDefinition<object> {
  const report = getReport(id);
  if (!report) throw new Error(`built-in report ${id} is not registered`);
  return report;
}
