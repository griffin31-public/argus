import type { GraphTransport } from "@/services/graph/client";
import type { ConditionalRules } from "@/db/schema";

export type ReportCategory = "identity" | "security" | "infrastructure" | "custom";
export type RecommendedSchedule = "hourly" | "daily" | "weekly";
export type PluginIconKey =
  | "entra"
  | "defender"
  | "conditional-access"
  | "purview"
  | "intune"
  | "exchange"
  | "teams"
  | "sharepoint"
  | "onedrive"
  | "licenses"
  | "credentials"
  | "groups"
  | "graph";
export type PluginDataSource = "graph-v1" | "graph-beta" | "usage-csv";

/** A built-in or plugin-provided report type from the Catalog (PRD §10). */
export interface ReportKpi {
  metric: string;
  label: string;
  unit?: "%";
  /** Which direction is an improvement (colours the change arrow). */
  good: "up" | "down";
}

export interface ReportDefinition<Row = Record<string, unknown>> {
  /** Stable identifier stored on jobs.reportType. */
  id: string;
  name: string;
  category: ReportCategory;
  description: string;
  /** Graph permissions this report needs (read-only scopes enforced by plugin security). */
  requiredPermissions: string[];
  baselineSupport: boolean;
  /** Optional discovery tags (catalog search). */
  tags?: string[];
  /** Optional maturity; unset/missing is treated as stable in the catalog UI. */
  maturity?: "stable" | "preview";
  /** Licences or services the tenant needs (e.g. "Microsoft Entra ID P1"). */
  prerequisites?: string[];
  /** Plugin contract metadata (set by the YAML report loaders). */
  apiVersion?: "argus.report/v1";
  version?: string;
  recommendedSchedule?: RecommendedSchedule;
  usageConcealmentNote?: boolean;
  source?: "builtin" | "declarative" | "community";
  service?: string;
  icon?: PluginIconKey;
  dataSource?: PluginDataSource;
  metrics?: string[];
  author?: string;
  /** Community reports: how serious a finding is (info → critical). */
  severity?: "info" | "low" | "medium" | "high" | "critical";
  /** Community reports: the Microsoft licence the tenant needs for this data. */
  license?: string;
  /** Community reports: repo path of the companion doc (what it finds, why, how to fix). */
  docsPath?: string;
  /** Community reports: the email's headline, e.g. "{{count}} enabled accounts have no manager". */
  headline?: string;
  /** Default send rule applied when the report is enabled from the catalog. */
  recommendedRule?: ConditionalRules;
  /** Headline number for the dashboard trend chart: a key of `summary.variables`, or "count". */
  kpi?: ReportKpi;
  /** Fetch the raw rows via the injected transport. */
  fetch(transport: GraphTransport, params: Record<string, unknown>): Promise<Row[]>;
  /** Derive template variables from the fetched rows. */
  summarize(rows: Row[]): ReportSummary;
  /**
   * Stable identity for a summarized result row across runs (e.g. user id, app
   * id, sp id), used for row-level diff (spec-history-and-diff). Keyed off the
   * flat `summary.rows` entry, not the raw Graph row. When omitted, diff falls
   * back to a deterministic hash of the row's values.
   */
  rowKey?(row: Record<string, string | number>): string;
}

export interface ReportPlugin<Row = Record<string, unknown>> extends ReportDefinition<Row> {
  apiVersion: "argus.report/v1";
  version: string;
}

export interface ReportSummary {
  /** Primary metric the baseline + conditions key off. */
  count: number;
  /** Flat string variables injected into the template ({{key}}). */
  variables: Record<string, string | number>;
  /** Optional structured rows for table rendering (email, saved report, run page): at most 50. */
  rows?: Record<string, string | number>[];
  /**
   * Every row found, in the same order, set only when `rows` was cut to the table limit.
   * Run history stores and compares these, so "new items" and the CSV cover all of them.
   */
  allRows?: Record<string, string | number>[];
}
