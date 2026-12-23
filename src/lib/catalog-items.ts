/**
 * Pure helpers for the unified /catalog: read-only report plugins and
 * tenant-changing automations shown as one list of catalog items.
 *
 * No React, DB or service imports (type-only imports are fine) so this module
 * is safe in client components and trivially unit-testable.
 */
import type { PluginDataSource, PluginIconKey } from "@/services/reports/types";
import type { AutomationCategory, AutomationRiskLevel } from "@/services/automations/types";
import { tier0Permissions } from "./tier0-permissions";

export type CatalogItemType = "report" | "automation";
export type CatalogTypeFilter = "all" | CatalogItemType;
/** The Type facet: catalog item types plus Drift packs and built-in AI investigations. */
export type CatalogTypeView = CatalogTypeFilter | "drift" | "agent" | "draft";

/** The four category chips shared by reports and automations. */
export type CatalogCategory = "identity" | "security" | "infrastructure" | "custom";
export const CATALOG_CATEGORIES: readonly CatalogCategory[] = ["identity", "security", "infrastructure", "custom"];

/** Drop the "Microsoft " prefix for compact labels ("Entra ID"), but keep "Microsoft 365 …" whole. */
export function shortServiceLabel(service: string): string {
  return service.replace(/^Microsoft (?!365\b)/, "");
}

/**
 * What a catalog item currently is for this install (same rule for both types):
 * - "automated": at least one active job (report) / active policy (automation)
 * - "paused": jobs/policies exist but none is active
 * - "available": nothing set up yet
 */
export type CatalogState = "automated" | "paused" | "available";
export type CatalogStateFilter = "all" | CatalogState;

/**
 * Where a catalog item comes from: shipped with Argus, a community report
 * (`community-reports/`), or a custom file the operator added (`data/plugins`).
 */
export type CatalogOrigin = "builtin" | "community" | "custom";
export const CATALOG_ORIGINS: readonly CatalogOrigin[] = ["builtin", "community", "custom"];
export const CATALOG_ORIGIN_LABEL: Record<CatalogOrigin, string> = {
  builtin: "Official",
  community: "Community",
  custom: "Custom",
};

/** A job (report) or policy (automation) that runs a catalog item. */
export type CatalogRunnerRef = {
  id: string;
  name: string;
  /** Jobs: active/paused/…; policies: active/disabled. Only "active" counts as automated. */
  status: string;
  /** Human schedule label, e.g. "daily" or "Daily at 08:00". */
  schedule?: string;
  /** Automation policies only. */
  mode?: "audit" | "enforce";
};

export type CatalogReportInput = {
  id: string;
  version?: string;
  name: string;
  category: CatalogCategory;
  description: string;
  requiredPermissions: string[];
  baselineSupport: boolean;
  tags?: string[];
  maturity?: "stable" | "preview";
  recommendedSchedule?: "hourly" | "daily" | "weekly";
  usageConcealmentNote?: boolean;
  prerequisites?: string[];
  source?: "builtin" | "declarative" | "community";
  service?: string;
  icon?: PluginIconKey;
  dataSource?: PluginDataSource;
  metrics?: string[];
  author?: string;
};

export type CatalogAutomationInput = {
  id: string;
  version: string;
  name: string;
  category: AutomationCategory;
  riskLevel: AutomationRiskLevel;
  description: string;
  requiredPermissions: string[];
  recommendedSchedule: "hourly" | "daily" | "weekly";
  recommendedMode: "audit" | "enforce";
  service: string;
  icon: PluginIconKey;
  dataSource: "graph-v1" | "graph-beta";
  tags: string[];
  pairedReportId: string | null;
  prerequisites?: string[];
  protects?: ("users" | "apps" | "breakGlass")[];
};

/** One row of the unified catalog. `key` is unique across both types. */
export type CatalogItem = {
  key: string;
  type: CatalogItemType;
  id: string;
  name: string;
  description: string;
  category: CatalogCategory;
  /** The automation's own finer category (e.g. "licensing"); reports: same as category. */
  subcategory: string;
  service: string;
  icon: PluginIconKey;
  version: string;
  dataSource: PluginDataSource;
  tags: string[];
  metrics: string[];
  author: string;
  requiredPermissions: string[];
  recommendedSchedule: "hourly" | "daily" | "weekly";
  maturity: "stable" | "preview";
  /** Licences or services the tenant needs; empty when none are declared. */
  prerequisites: string[];
  origin: CatalogOrigin;
  /** Automations only. */
  riskLevel?: AutomationRiskLevel;
  /** Automations only: permissions that make the automation app tenant-admin grade (see `tier0-permissions.ts`). */
  tier0Permissions?: string[];
  /** Automations only: what it keeps off the protected accounts list in Settings. */
  protects?: ("users" | "apps" | "breakGlass")[];
  recommendedMode?: "audit" | "enforce";
  pairedReportId?: string | null;
};

export function catalogItemKey(type: CatalogItemType, id: string): string {
  return `${type}:${id}`;
}

/**
 * The first sentence of a summary: all the Catalog shows, on the card and in the panel. The rest is on
 * the item's website page. `plugin:validate` keeps it short (MAX_FIRST_SENTENCE).
 */
export function firstSentence(summary: string): string {
  const text = summary.trim();
  // A sentence ends at . ! or ? before a capital letter, but not after an abbreviation such as "e.g.".
  for (const m of text.matchAll(/[.!?](?=\s+[A-Z])/g)) {
    const end = m.index + 1;
    if (!/\b(e\.g|i\.e|etc|vs)\.$/i.test(text.slice(0, end))) return text.slice(0, end);
  }
  return text;
}

/** Longest first sentence allowed, in characters. Community reports also say who should act. */
export const MAX_FIRST_SENTENCE = { builtin: 140, community: 170 } as const;

/** What `plugin:validate` reports for a summary the Catalog can't show in one short sentence, or null. */
export function firstSentenceProblem(summary: string, source: keyof typeof MAX_FIRST_SENTENCE): string | null {
  const length = firstSentence(summary).length;
  const max = MAX_FIRST_SENTENCE[source];
  return length > max
    ? `the first sentence of "summary" has ${length} characters, at most ${max}: the Catalog shows only that sentence, so keep it short and put the rest after it`
    : null;
}

/** Map an automation's category onto the closest shared catalog chip. Never drops an item. */
export function mapAutomationCategory(category: AutomationCategory): CatalogCategory {
  switch (category) {
    case "identity":
      return "identity";
    case "security":
    case "conditional-access":
      return "security";
    case "licensing":
    case "governance":
    case "devices":
      return "infrastructure";
    default:
      return "custom";
  }
}

export function reportToCatalogItem(r: CatalogReportInput): CatalogItem {
  return {
    key: catalogItemKey("report", r.id),
    type: "report",
    id: r.id,
    name: r.name,
    description: r.description,
    category: r.category,
    subcategory: r.category,
    service: r.service ?? "Microsoft 365",
    icon: r.icon ?? "graph",
    version: r.version ?? "1.0.0",
    dataSource: r.dataSource ?? "graph-v1",
    tags: r.tags ?? [],
    metrics: r.metrics ?? [],
    author: r.author ?? "Argus Official",
    requiredPermissions: r.requiredPermissions,
    recommendedSchedule: r.recommendedSchedule ?? "weekly",
    maturity: r.maturity ?? "stable",
    prerequisites: r.prerequisites ?? [],
    origin: r.source === "community" ? "community" : r.source === "declarative" ? "custom" : "builtin",
  };
}

export function automationToCatalogItem(a: CatalogAutomationInput): CatalogItem {
  return {
    key: catalogItemKey("automation", a.id),
    type: "automation",
    id: a.id,
    name: a.name,
    description: a.description,
    category: mapAutomationCategory(a.category),
    subcategory: a.category,
    service: a.service,
    icon: a.icon,
    version: a.version,
    dataSource: a.dataSource,
    tags: a.tags,
    metrics: [],
    author: "Argus Official",
    requiredPermissions: a.requiredPermissions,
    recommendedSchedule: a.recommendedSchedule,
    maturity: "stable",
    prerequisites: a.prerequisites ?? [],
    origin: "builtin",
    riskLevel: a.riskLevel,
    tier0Permissions: tier0Permissions(a.requiredPermissions),
    protects: a.protects ?? [],
    recommendedMode: a.recommendedMode,
    pairedReportId: a.pairedReportId,
  };
}

/**
 * Built-in reports, then built-in automations (each in registry order), then
 * community reports, then custom reports.
 */
export function mergeCatalogItems(
  reports: readonly CatalogReportInput[],
  automations: readonly CatalogAutomationInput[],
): CatalogItem[] {
  const all = [...reports.map(reportToCatalogItem), ...automations.map(automationToCatalogItem)];
  return CATALOG_ORIGINS.flatMap((o) => all.filter((i) => i.origin === o));
}

export function catalogState(runners: readonly CatalogRunnerRef[] | undefined): CatalogState {
  if (!runners || runners.length === 0) return "available";
  return runners.some((r) => r.status === "active") ? "automated" : "paused";
}

/** `?type=` query value → initial type filter (anything unknown → "all"). */
export function parseCatalogTypeParam(value: string | string[] | undefined | null): CatalogTypeView {
  const v = Array.isArray(value) ? value[0] : value;
  if (v === "agent" || v === "agents" || v === "investigation" || v === "investigations") return "agent";
  if (v === "drift" || v === "drifts") return "drift";
  if (v === "draft" || v === "drafts") return "draft";
  if (v === "automation" || v === "automations") return "automation";
  if (v === "report" || v === "reports") return "report";
  return "all";
}

export type CatalogFilters = {
  query?: string;
  type?: CatalogTypeFilter;
  category?: "all" | CatalogCategory;
  service?: string;
  origin?: "all" | CatalogOrigin;
  state?: CatalogStateFilter;
  /** Restrict to these item keys (an active solution pack). */
  keys?: ReadonlySet<string> | null;
  previewOnly?: boolean;
};

/** Text searched by the catalog search box. */
export function catalogSearchText(item: CatalogItem): string {
  return [
    item.name,
    item.description,
    item.id,
    item.service,
    item.author,
    item.type,
    item.subcategory,
    item.riskLevel ? `${item.riskLevel} risk` : "",
    ...item.metrics,
    ...item.tags,
  ]
    .join(" ")
    .toLowerCase();
}

export function filterCatalogItems(
  items: readonly CatalogItem[],
  filters: CatalogFilters,
  stateOf: (item: CatalogItem) => CatalogState,
): CatalogItem[] {
  const q = (filters.query ?? "").trim().toLowerCase();
  return items.filter((item) => {
    if (filters.keys && !filters.keys.has(item.key)) return false;
    if (filters.type && filters.type !== "all" && item.type !== filters.type) return false;
    if (filters.category && filters.category !== "all" && item.category !== filters.category) return false;
    // Compare short labels: built-ins say "Microsoft Entra ID", community reports say "Entra ID".
    if (filters.service && filters.service !== "all" && shortServiceLabel(item.service) !== shortServiceLabel(filters.service)) return false;
    if (filters.origin && filters.origin !== "all" && item.origin !== filters.origin) return false;
    if (filters.previewOnly && item.maturity !== "preview") return false;
    if (filters.state && filters.state !== "all" && stateOf(item) !== filters.state) return false;
    if (q && !catalogSearchText(item).includes(q)) return false;
    return true;
  });
}

export type CatalogSortMode = "recommended" | "name" | "active-first";

export function sortCatalogItems(
  items: readonly CatalogItem[],
  mode: CatalogSortMode,
  runnerCount: (item: CatalogItem) => number,
): CatalogItem[] {
  if (mode === "name") return [...items].sort((a, b) => a.name.localeCompare(b.name));
  if (mode === "active-first") {
    return [...items].sort((a, b) => {
      const diff = runnerCount(b) - runnerCount(a);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
  }
  return [...items];
}

export type CatalogCounts = {
  types: Record<CatalogTypeFilter, number>;
  categories: Record<"all" | CatalogCategory, number>;
  states: Record<CatalogState, number>;
  origins: Record<CatalogOrigin, number>;
};

export function countCatalogItems(
  items: readonly CatalogItem[],
  stateOf: (item: CatalogItem) => CatalogState,
): CatalogCounts {
  const counts: CatalogCounts = {
    types: { all: items.length, report: 0, automation: 0 },
    categories: { all: items.length, identity: 0, security: 0, infrastructure: 0, custom: 0 },
    states: { automated: 0, paused: 0, available: 0 },
    origins: { builtin: 0, community: 0, custom: 0 },
  };
  for (const item of items) {
    counts.types[item.type] += 1;
    counts.categories[item.category] += 1;
    counts.states[stateOf(item)] += 1;
    counts.origins[item.origin] += 1;
  }
  return counts;
}

/** Short label for a policy/job schedule shown on the state tag. */
export function automatedStateLabel(runners: readonly CatalogRunnerRef[]): string {
  const active = runners.filter((r) => r.status === "active");
  if (active.length === 0) return "Automated";
  if (active.length > 1) return `Automated · ${active.length} ${active.some((r) => r.mode) ? "policies" : "jobs"}`;
  const [only] = active;
  const head = only.mode ? (only.mode === "enforce" ? "Enforce" : "Audit") : "Automated";
  return only.schedule ? `${head} · ${only.schedule}` : head;
}
