import { describe, test, expect } from "bun:test";
import { getReport, listReports, listCatalogReports } from "../src/services/reports/registry";

/**
 * Phase 1 retirement contract: a `hidden` report is removed from every
 * new-job surface but stays resolvable, so saved jobs (jobs.reportType)
 * keep running unchanged. Hard delete is a separate, inventoried step.
 */
describe("hidden retirees (phase 1)", () => {
  test("active-users-counts still resolves for saved jobs", () => {
    const report = getReport("active-users-counts");
    expect(report).toBeDefined();
    expect(report?.hidden).toBe(true);
  });

  test("active-users-counts is absent from the new-job catalog", () => {
    expect(listCatalogReports().some((r) => r.id === "active-users-counts")).toBe(false);
  });

  test("active-users-counts remains in the full registry (goldens, capabilities, contracts)", () => {
    expect(listReports().some((r) => r.id === "active-users-counts")).toBe(true);
  });

  test("hidden set is exactly the recorded retirees (no accidental hides)", () => {
    const hidden = listReports().filter((r) => r.hidden).map((r) => r.id).sort();
    expect(hidden).toEqual(["active-users-counts", "dlp-alerts", "m365-groups-activity", "sharepoint-site-usage"]);
  });

  test("no other report is hidden by accident", () => {
    const catalogIds = new Set(listCatalogReports().map((r) => r.id));
    const allIds = listReports().map((r) => r.id);
    const missing = allIds.filter((id) => !catalogIds.has(id)).sort();
    expect(missing).toEqual(["active-users-counts", "dlp-alerts", "m365-groups-activity", "sharepoint-site-usage"]);
  });
});
