import { describe, expect, test } from "bun:test";
import {
  communityDocsUrl,
  communityHeadline,
  humanizeValue,
  layoutColumns,
  readableDate,
} from "../src/services/report-engine/community-email";
import { buildVars, DEFAULT_TEXT_TEMPLATE, renderReport, type RenderInput } from "../src/services/report-engine/default-template";
import { buildRenderInput } from "../src/services/report-engine/render-input";
import { renderPlain } from "../src/services/report-engine/template";
import { loadCommunityReports } from "../src/plugins/community";
import { buildYamlReport, yamlReportSchema } from "../src/plugins/yaml-reports";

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

  for (const source of ["community", "built-in"]) {
    test(`${source} first run preserves totals and limits long rows through the report pipeline`, async () => {
      const now = () => new Date("2026-12-21T12:00:00Z");
      const plugin = source === "community"
        ? loadCommunityReports(new Set(["User.Read.All"]), undefined, { now }).entries
            .find((entry) => entry.spec.id === report.id)!.plugin
        : buildYamlReport(yamlReportSchema.parse(Bun.YAML.parse(
            await Bun.file("reports/inactive-guest-users.yaml").text(),
          )), { now });
      const matches = Array.from({ length: 5000 }, (_, i) => {
        const name = `guest-${i + 1}-${"a".repeat(512)}@example.test`;
        return {
          id: `id-${i}`, displayName: name, userPrincipalName: name, userType: "Guest",
          createdDateTime: "2026-12-20T12:00:00Z", externalUserState: "Accepted",
          signInActivity: { lastSuccessfulSignInDateTime: "2025-01-01T00:00:00Z" },
        };
      });
      const summary = plugin.summarize(matches);
      expect(summary.count).toBe(matches.length);
      expect(summary.rows).toHaveLength(50);
      const large = buildRenderInput({
        report: plugin, summary, previousCount: null, incomplete: false,
        executionId: "exec-1", decisionReason: "First run", context: { organizationName: "Contoso" },
      });
      expect(large.isFirstRun).toBe(true);
      const html = renderReport(large);
      const plain = renderPlain(DEFAULT_TEXT_TEMPLATE, buildVars(large));
      expect(html).toContain("Showing 10 of 5000");
      expect(plain).toContain("showing 10 of 5000");
      // A very long name has places to wrap in the HTML; the text is still complete.
      for (const body of [html.replaceAll("<wbr><!--[if mso]><br><![endif]-->", ""), plain]) {
        expect(body).toContain(matches[9].displayName);
        expect(body).not.toContain(matches[10].displayName);
      }
      expect(summary.rows).toHaveLength(50);
      const repeat = { ...large, isFirstRun: false };
      expect(renderReport(repeat)).toContain("Showing 50 of 5000");
      expect(renderPlain(DEFAULT_TEXT_TEMPLATE, buildVars(repeat))).toContain("showing 25 of 5000");
    });
  }

  test("first-run links require a real run ID and a configured HTTPS origin", () => {
    const previous = process.env.ARGUS_PUBLIC_ORIGIN;
    const executionId = crypto.randomUUID();
    const path = `/runs/${executionId}`;
    try {
      for (const community of [report, undefined]) {
        for (const count of [0, 10, 11]) {
          process.env.ARGUS_PUBLIC_ORIGIN = "https://ARGUS.example.test:8443/";
          const rows = Array.from({ length: count }, (_, i) => ({ Guest: `Example-${i + 1}!` }));
          const run = { ...input, executionId, community, count, totalCount: count, rows };
          const url = "https://argus.example.test:8443" + path;
          const html = renderReport(run);
          const plain = renderPlain(DEFAULT_TEXT_TEMPLATE, buildVars(run));
          expect(html).toContain(`href="${url}"`);
          expect(plain).toContain(url);
          for (const body of [html, plain]) {
            expect(body.match(/Example-\d+!/g) ?? []).toHaveLength(Math.min(count, 10));
          }
          expect(renderReport({ ...run, isFirstRun: false })).not.toContain(path);
          expect(renderReport({ ...run, executionId: "../login?next=bad" })).not.toContain("/runs/");
        }
      }
      for (const origin of ["", "http://unsafe.test", "https://user:secret@unsafe.test", "https://unsafe.test/x", "https://unsafe.test?q", "https://unsafe.test#fragment"]) {
        if (origin) process.env.ARGUS_PUBLIC_ORIGIN = origin;
        else delete process.env.ARGUS_PUBLIC_ORIGIN;
        const run = { ...input, executionId };
        for (const body of [renderReport(run), renderPlain(DEFAULT_TEXT_TEMPLATE, buildVars(run))]) {
          expect(body).toContain(path);
          expect(body).not.toContain("unsafe.test");
          expect(body).not.toContain(`href="${path}`);
        }
      }
    } finally {
      if (previous === undefined) delete process.env.ARGUS_PUBLIC_ORIGIN;
      else process.env.ARGUS_PUBLIC_ORIGIN = previous;
    }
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
