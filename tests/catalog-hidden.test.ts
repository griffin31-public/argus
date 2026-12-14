import { describe, test, expect } from "bun:test";
import { getReport, listReports, listCatalogReports, assertReportOfferable } from "../src/services/reports/registry";
import { AGENT_TEMPLATES } from "../src/services/agents/templates";
import { agentOfferedReports, agentRunnableReports } from "../src/services/agents/tools";

/**
 * Retirement contract: a `hidden` report is removed from every new-job surface
 * but stays resolvable, so saved jobs (jobs.reportType) keep running unchanged.
 * Hard delete is a separate, inventoried step.
 */
const RETIRED = [
  "active-users-counts",
  "custom-attr-audits",
  "dlp-alerts",
  "m365-groups-activity",
  "manual-graph-query",
  "sharepoint-site-usage",
  "sp-risk-detections",
  "teams-user-activity",
];

describe("hidden retirees", () => {
  test.each(RETIRED)("%s still resolves for saved jobs", (id) => {
    const report = getReport(id);
    expect(report).toBeDefined();
    expect(report?.hidden).toBe(true);
  });

  test.each(RETIRED)("%s is absent from the new-job catalog", (id) => {
    expect(listCatalogReports().some((r) => r.id === id)).toBe(false);
  });

  test.each(RETIRED)("%s remains in the full registry (goldens, capabilities, contracts)", (id) => {
    expect(listReports().some((r) => r.id === id)).toBe(true);
  });

  test("hidden set is exactly the recorded retirees (no accidental hides)", () => {
    const hidden = listReports().filter((r) => r.hidden).map((r) => r.id).sort();
    expect(hidden).toEqual(RETIRED);
  });

  test("no other report is hidden by accident", () => {
    const catalogIds = new Set(listCatalogReports().map((r) => r.id));
    const allIds = listReports().map((r) => r.id);
    const missing = allIds.filter((id) => !catalogIds.has(id)).sort();
    expect(missing).toEqual(RETIRED);
  });

  test("a new job can't use a retired report, but a saved job may keep it", () => {
    expect(() => assertReportOfferable("sp-risk-detections")).toThrow(/retired/);
    expect(() => assertReportOfferable("sp-risk-detections", "risky-users")).toThrow(/retired/);
    expect(() => assertReportOfferable("sp-risk-detections", "sp-risk-detections")).not.toThrow();
    expect(() => assertReportOfferable("risky-service-principals")).not.toThrow();
  });

  test("AI investigations offer no retired report, but a saved pick still runs", () => {
    const offered = new Set(agentOfferedReports().map((r) => r.id));
    for (const id of RETIRED) expect(offered.has(id)).toBe(false);
    for (const t of AGENT_TEMPLATES) for (const id of t.reportIds) expect(RETIRED).not.toContain(id);
    expect(agentRunnableReports().some((r) => r.id === "sp-risk-detections")).toBe(true);
  });
});
