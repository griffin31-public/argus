import { describe, expect, test } from "bun:test";
import {
  communityDocsUrl,
  communityHeadline,
  humanizeValue,
  layoutColumns,
  readableDate,
} from "../src/services/report-engine/community-email";
import { renderReport, type RenderInput } from "../src/services/report-engine/default-template";

const report = {
  id: "guests-invited-last-7-days",
  title: "Guest accounts created in the last 7 days",
  summary: "Lists guest accounts created in the last 7 days.",
  headline: "{{count}} guest accounts created in the last 7 days",
  author: "@argus-maintainers",
  permissions: ["User.Read.All"],
};

const input: RenderInput = {
  reportName: report.title,
  organizationName: "Contoso",
  category: "identity",
  executionId: "exec-1",
  count: 2,
  executiveSummary: "unused",
  trendPercent: 0,
  trendDirection: "flat",
  isAnomaly: false,
  baselineMean: 0,
  variables: {},
  isFirstRun: true,
  totalCount: 2,
  community: report,
  rows: [
    { Guest: "Dana <Contractor>", mail: "dana@partner.example", Created: "2026-12-17T18:42:03Z", "Invitation state": "PendingAcceptance", id: "0b7e5d1a-0000-4000-8000-000000000001" },
    { Guest: "Lee Auditor", mail: "—", Created: "2026-12-14T08:00:00Z", "Invitation state": "Accepted", id: "0b7e5d1a-0000-4000-8000-000000000002" },
  ],
};

describe("community report email", () => {
  test("headline fills in {{count}}, or falls back to the title", () => {
    expect(communityHeadline(report, 3)).toBe("3 guest accounts created in the last 7 days");
    expect(communityHeadline({ ...report, headline: undefined }, 3)).toBe(`${report.title}: 3 found`);
    expect(communityHeadline({ ...report, headline: undefined }, 0)).toBe(`${report.title}: nothing found`);
  });

  test("values read like words", () => {
    expect(humanizeValue("PendingAcceptance")).toBe("Pending acceptance");
    expect(humanizeValue("Accepted")).toBe("Accepted");
    expect(humanizeValue("Dana Contractor")).toBe("Dana Contractor");
    expect(readableDate("2026-12-17T18:42:03Z")).toBe("Dec 17, 2026");
    expect(readableDate("2026-12-17T23:30:00Z", "Asia/Jerusalem")).toBe("Dec 18, 2026");
    expect(readableDate("not a date")).toBe("not a date");
  });

  test("ID-only columns leave the email; state columns become labels", () => {
    const layout = layoutColumns(input.rows!);
    expect(layout.hidden).toEqual(["id"]);
    expect(layout.title).toBe("Guest");
    expect(layout.states).toEqual(["Invitation state"]);
    expect(layout.details).toEqual(["mail", "Created"]);
  });

  test("renders the headline, the link, readable rows and no IDs, escaped", () => {
    const html = renderReport(input);
    expect(html).toContain("2 guest accounts created in the last 7 days");
    expect(html).toContain(`href="${communityDocsUrl(report.id)}"`);
    expect(html).toContain("Why it matters and what to do");
    expect(html).toContain("Pending acceptance");
    expect(html).toContain("Dec 17, 2026");
    expect(html).toContain("Dana &lt;Contractor&gt;");
    expect(html).not.toContain("0b7e5d1a-0000");
    expect(html).not.toContain("item(s)");
    expect(html).not.toContain("Primary metric");
    // Nothing but the headline, the link and the rows.
    expect(html).not.toContain(report.summary);
    expect(html).not.toContain("First run");
    expect(html).not.toContain("@argus-maintainers");
    expect(html).not.toContain("User.Read.All");
  });

  test("an empty result says so", () => {
    const html = renderReport({ ...input, count: 0, totalCount: 0, rows: [] });
    expect(html).toContain("Nothing matched in this run.");
    expect(html).toContain("0 guest accounts created in the last 7 days");
  });

  test("built-in reports keep the generic email", () => {
    const html = renderReport({ ...input, community: undefined });
    expect(html).toContain("Primary metric");
    expect(html).not.toContain("Why it matters and what to do");
  });
});

describe("headline in the YAML", () => {
  test("only {{count}} may be used", async () => {
    const { communityReportSchema } = await import("../src/plugins/community");
    const { readFileSync } = await import("node:fs");
    const base = Bun.YAML.parse(readFileSync("community-reports/users-without-manager.yaml", "utf8")) as Record<string, unknown>;
    expect(communityReportSchema.safeParse({ ...base, headline: "{{count}} users have no manager" }).success).toBe(true);
    const bad = communityReportSchema.safeParse({ ...base, headline: "{{displayName}} has no manager" });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain("only {{count}}");
  });
});
