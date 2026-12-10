/**
 * Friendly names for template {{fields}}, shown as pills in the editor and in "Insert field".
 * The keys mirror buildVars() / buildRawFragments() in services/report-engine/default-template.ts.
 */
export const FIELD_LABELS: Readonly<Record<string, string>> = {
  reportName: "Report name",
  organization_name: "Organization",
  tenantName: "Organization",
  categoryLabel: "Category",
  timestamp: "Date",
  executiveSummary: "Summary",
  count: "Count",
  executionId: "Run ID",
  trendArrow: "Trend arrow",
  trendDisplay: "Trend",
  trendCaption: "Trend note",
  trendPercent: "Trend %",
  trendDirection: "Trend direction",
  baselineAvg: "Baseline average",
  addedCount: "Added",
  removedCount: "Resolved",
  anomalyBanner: "Anomaly banner",
  diffBanner: "Changes banner",
  detailsTable: "Details table",
  anomalyText: "Anomaly (text)",
  diffText: "Changes (text)",
  detailsText: "Details (text)",
  logo: "Logo",
  contact_email: "Contact email",
};

/** "failedSignIns" / "failed_sign_ins" → "Failed sign ins". */
export function fieldLabel(name: string): string {
  const known = FIELD_LABELS[name];
  if (known) return known;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.]/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Fields every report has, in the order "Insert field" lists them. */
export const REPORT_FIELDS = [
  "reportName",
  "executiveSummary",
  "detailsTable",
  "anomalyBanner",
  "diffBanner",
  "count",
  "trendArrow",
  "trendDisplay",
  "trendCaption",
  "categoryLabel",
  "timestamp",
  "addedCount",
  "removedCount",
  "baselineAvg",
  "executionId",
] as const;
