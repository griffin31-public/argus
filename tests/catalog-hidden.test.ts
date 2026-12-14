import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { useRetiredFixtures } from "./fixtures/retired-catalog/use";
import { getReport, listReports, listCatalogReports, assertReportOfferable } from "../src/services/reports/registry";
import { AGENT_TEMPLATES } from "../src/services/agents/templates";
import { agentOfferedReports, agentRunnableReports } from "../src/services/agents/tools";

/**
 * Retirement contract: a `hidden` report is removed from every new-job surface
 * but stays resolvable, so saved jobs (jobs.reportType) keep running unchanged.
 * Deleting it is a separate step with its own migration. The built-in catalog has
 * no retired report now, so these tests add one from tests/fixtures/retired-catalog.
 */
const RETIRED = ["retired-example-report"];
const retired = RETIRED[0]!;

let fixtures: Awaited<ReturnType<typeof useRetiredFixtures>>;
beforeAll(async () => {
  fixtures = await useRetiredFixtures();
});
afterAll(async () => {
  await fixtures.restore();
});

describe("hidden retirees", () => {
  test("the built-in catalog has no retired report", async () => {
    await fixtures.restore();
    try {
      expect(listReports().filter((r) => r.hidden)).toEqual([]);
      expect(getReport(retired)).toBeUndefined();
    } finally {
      fixtures = await useRetiredFixtures();
    }
  });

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
    expect(() => assertReportOfferable(retired)).toThrow(/retired/);
    expect(() => assertReportOfferable(retired, "risky-users")).toThrow(/retired/);
    expect(() => assertReportOfferable(retired, retired)).not.toThrow();
    expect(() => assertReportOfferable("risky-service-principals")).not.toThrow();
  });

  test("AI investigations offer no retired report, but a saved pick still runs", () => {
    const offered = new Set(agentOfferedReports().map((r) => r.id));
    for (const id of RETIRED) expect(offered.has(id)).toBe(false);
    for (const t of AGENT_TEMPLATES) for (const id of t.reportIds) expect(RETIRED).not.toContain(id);
    expect(agentRunnableReports().some((r) => r.id === retired)).toBe(true);
  });
});
