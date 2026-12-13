import { afterAll, beforeAll, describe, setSystemTime, test } from "bun:test";
import { renderReport, type RenderInput } from "../../src/services/report-engine/default-template";
import { NOW } from "./clock";
import { expectGolden } from "./golden-file";

/**
 * Golden tests for the report email itself: the exact HTML the built-in layout
 * produces with and without an organization logo.
 */

beforeAll(() => setSystemTime(NOW));
afterAll(() => setSystemTime());

const SAMPLE_ORG_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const input: RenderInput = {
  reportName: "Risky users",
  organizationName: "Contoso",
  category: "security",
  executionId: "exec-1",
  count: 3,
  executiveSummary: "3 users <need> a look",
  trendPercent: 50,
  trendDirection: "up",
  isAnomaly: true,
  baselineMean: 1,
  variables: {},
  rows: [
    { userPrincipalName: "a@contoso.com", riskLevel: "high" },
    { userPrincipalName: "b@contoso.com", riskLevel: "medium" },
  ],
  addedCount: 2,
  removedCount: 1,
  totalCount: 3,
};

describe("report emails (golden)", () => {
  test("default", () => expectGolden("emails", "default", renderReport(input)));
  test("default-with-org-logo", () =>
    expectGolden("emails", "default-with-org-logo", renderReport({ ...input, organizationLogo: SAMPLE_ORG_LOGO })));
});
