import { afterAll, beforeAll, describe, setSystemTime, test } from "bun:test";
import { DEFAULT_TEMPLATE_HTML, renderReport, type RenderInput } from "../../src/services/report-engine/default-template";
import { MANAGED_DEFAULT_CONTENT } from "../../src/services/report-engine/managed-template";
import { NOW } from "./clock";
import { expectGolden } from "./golden-file";

/**
 * Golden tests for the report email itself: the exact HTML the shipped templates
 * produce. Mail apps (Outlook above all) were tested against this output, so any
 * change to the email renderer or its style must show up here as a reviewed diff.
 */

beforeAll(() => setSystemTime(NOW));
afterAll(() => setSystemTime());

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
  templateVariables: { contact_email: "secops@contoso.com" },
};

const TEMPLATES: Record<string, string> = {
  "managed-default": MANAGED_DEFAULT_CONTENT.htmlBody,
  "html-default": DEFAULT_TEMPLATE_HTML,
};

describe("report emails (golden)", () => {
  for (const [name, template] of Object.entries(TEMPLATES)) {
    test(name, () => expectGolden("emails", name, renderReport(input, template)));
  }
});
