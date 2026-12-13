import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderReport, type RenderInput } from "@/services/report-engine/default-template";
import { EMAIL_RULES, STARTER_MARKDOWN_TEMPLATE, mergeEmailRules, setEmailRenderer } from "@/services/report-engine/markdown";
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
  setEmailRenderer(null);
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

  test("HTML templates are not themed", () => {
    theme("h1 { color: #b91c1c }");
    expect(renderReport(input)).not.toContain("#b91c1c");
  });
});

describe("email renderer", () => {
  test("merging keeps the defaults and adds the theme after them", () => {
    const merged = mergeEmailRules(new Map([["p", "a:1"]]), new Map([["p", "a:2"], ["h1", "b:1"]]));
    expect([...merged]).toEqual([["p", "a:1;a:2"], ["h1", "b:1"]]);
  });

  test("another renderer can be plugged in; its tokens are still filled in", () => {
    theme("h1 { color: red }");
    let seen: Map<string, string> | undefined;
    setEmailRenderer({
      name: "test",
      render: (template, rules) => {
        seen = rules;
        return `<div class="mine">${template.body.trim()}</div>`;
      },
    });
    const html = renderReport(input, "---\nformat: markdown\n---\n{{reportName}} for {{organization_name}}");
    expect(html).toContain('<div class="mine">Risky users for Contoso</div>');
    expect(seen?.get("h1")).toEndWith(";color: red");
  });

  test("null goes back to the built-in renderer", () => {
    setEmailRenderer({ name: "test", render: () => "custom" });
    setEmailRenderer(null);
    expect(renderReport(input, STARTER_MARKDOWN_TEMPLATE)).toContain("<h1 style=");
  });
});
