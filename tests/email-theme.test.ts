import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderReport, type RenderInput } from "@/services/report-engine/default-template";
import { EMAIL_RULES, STARTER_MARKDOWN_TEMPLATE, mergeEmailRules } from "@/services/report-engine/markdown";
import { emailThemePath, loadEmailRules } from "@/services/report-engine/email-theme";

const input: RenderInput = {
  reportName: "Risky users",
  organizationName: "Contoso",
  executionId: "exec-1",
  count: 1,
  executiveSummary: "1 user to look at",
  trendPercent: 0,
  trendDirection: "flat",
  isAnomaly: false,
  baselineMean: 1,
  variables: {},
  rows: [{ user: "a@contoso.com" }],
};

let dir: string;
let savedDbPath: string | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "argus-theme-"));
  savedDbPath = process.env.ARGUS_DB_PATH;
  process.env.ARGUS_DB_PATH = join(dir, "argus.db");
});

afterEach(() => {
  if (savedDbPath === undefined) delete process.env.ARGUS_DB_PATH;
  else process.env.ARGUS_DB_PATH = savedDbPath;
  rmSync(dir, { recursive: true, force: true });
});

const theme = (css: string) => writeFileSync(join(dir, "email-theme.css"), css);

describe("email theme file", () => {
  test("sits next to the database; none for an in-memory database", () => {
    expect(emailThemePath()).toBe(join(dir, "email-theme.css"));
    process.env.ARGUS_DB_PATH = ":memory:";
    expect(emailThemePath()).toBeNull();
    expect(loadEmailRules()).toBe(EMAIL_RULES);
  });

  test("without a theme file the default style is used", () => {
    expect(loadEmailRules()).toBe(EMAIL_RULES);
  });

  test("a theme's styles come after the defaults, so they win; other tags keep theirs", () => {
    theme("h1 { color: #b91c1c } email { background: #fef2f2 }");
    const rules = loadEmailRules();
    expect(rules.get("h1")).toBe(`${EMAIL_RULES.get("h1")};color: #b91c1c`);
    expect(rules.get("email")).toEndWith(";background: #fef2f2");
    expect(rules.get("p")).toBe(EMAIL_RULES.get("p"));
    const html = renderReport(input, STARTER_MARKDOWN_TEMPLATE);
    expect(html).toContain("color: #b91c1c");
    expect(html).toContain("background: #fef2f2");
  });

  test("the theme also styles the details table", () => {
    theme("td { color: #7c3aed }");
    expect(renderReport(input, STARTER_MARKDOWN_TEMPLATE)).toContain(`${EMAIL_RULES.get("td")};color: #7c3aed`);
  });

  test("unsafe CSS and other selectors are dropped", () => {
    theme(`.x { color: red } p { color: "><script>alert(1)</script>"; } h2 { margin: 0 }`);
    const html = renderReport(input, STARTER_MARKDOWN_TEMPLATE);
    expect(html).not.toContain("<script>");
    expect(loadEmailRules().get("p")).toBe(EMAIL_RULES.get("p"));
    expect(loadEmailRules().has(".x")).toBe(false);
  });

  test("a changed theme file is read again", () => {
    theme("h1 { color: red }");
    expect(loadEmailRules().get("h1")).toEndWith(";color: red");
    theme("h1 { color: blue }");
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dir, "email-theme.css"), later, later);
    expect(loadEmailRules().get("h1")).toEndWith(";color: blue");
  });

  test("built-in report emails are themed; plain HTML is not", () => {
    theme("h1 { color: #b91c1c }");
    expect(renderReport(input)).toContain("#b91c1c");
    expect(renderReport(input, "<h1>{{reportName}}</h1>")).not.toContain("#b91c1c");
  });
});

describe("report emails on a phone", () => {
  const row = { id: "0b7d", user: "a@contoso.com", riskLevel: "high", ip: "—" };
  const html = () => renderReport({ ...input, rows: [row] });

  test("a phone rule turns each table row into a block", () => {
    expect(html()).toContain("@media only screen and (max-width:600px)");
    expect(html()).toContain('<table class="rows"');
  });

  test("the first column that is not an ID is the title; IDs before it and empty cells are left out", () => {
    expect(html()).toMatch(/<td class="t"[^>]*>a@contoso\.com<\/td>/);
    expect(html()).toMatch(/<td class="e"[^>]*>0b7d<\/td>/);
    expect(html()).toMatch(/<td class="e"[^>]*>—<\/td>/);
  });

  test("other cells carry a label that is hidden unless the phone rule shows it", () => {
    expect(html()).toContain('<span class="l" style="display:none;mso-hide:all">Risk Level: </span>high');
  });

  test("a table with only ID columns still has a title", () => {
    expect(renderReport({ ...input, rows: [{ id: "0b7d" }] })).toMatch(/<td class="t"[^>]*>0b7d<\/td>/);
  });
});

describe("email rules", () => {
  test("merging keeps the defaults and adds the theme after them", () => {
    const merged = mergeEmailRules(new Map([["p", "a:1"]]), new Map([["p", "a:2"], ["h1", "b:1"]]));
    expect([...merged]).toEqual([["p", "a:1;a:2"], ["h1", "b:1"]]);
  });
});

describe("very long names", () => {
  const cell = (value: string) => renderReport({ ...input, rows: [{ user: value }] });

  test("a name with no spaces gets places to wrap, for Outlook too, and keeps every character", () => {
    const name = `${"a".repeat(170)}<&`;
    const html = cell(name);
    const pieces = html.split("<wbr><!--[if mso]><br><![endif]-->");
    expect(pieces).toHaveLength(6);
    expect(pieces.join("")).toContain(`${"a".repeat(170)}&lt;&amp;</td>`);
  });

  test("ordinary names, addresses and links are left alone", () => {
    for (const value of [
      "Dana Contractor",
      "firstname.lastname-contractor@subsidiary.contoso.onmicrosoft.com",
      "x".repeat(60),
      "https://contoso.sharepoint.com/sites/finance-and-operations/Shared%20Documents/Reports/2026/December/summary.xlsx",
    ]) {
      expect(cell(value)).not.toContain("<wbr>");
    }
  });
});
