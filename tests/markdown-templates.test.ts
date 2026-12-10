import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  STARTER_MARKDOWN_TEMPLATE,
  inlineTheme,
  isMarkdownTemplate,
  listEmailThemes,
  markdownToEmailHtml,
  parseEmailTheme,
  parseMarkdownTemplate,
} from "@/services/report-engine/markdown";
import { renderReport, type RenderInput } from "@/services/report-engine/default-template";
import { inlineDataImages } from "@/services/dispatch/email";
import { templateVariablesSchema } from "@/lib/validation";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const THEMES = join(import.meta.dir, "../email-themes");

const input: RenderInput = {
  reportName: "Risky users",
  organizationName: "Contoso",
  executionId: "exec-1",
  count: 3,
  executiveSummary: "3 users <need> a look",
  trendPercent: 0,
  trendDirection: "flat",
  isAnomaly: false,
  baselineMean: 3,
  variables: {},
  rows: [{ user: "a@contoso.com" }],
};

describe("Markdown templates", () => {
  test("front matter marks a Markdown template; HTML templates have none", () => {
    expect(parseMarkdownTemplate("---\ntheme: plain\n---\n# Hi")).toEqual({ theme: "plain", body: "# Hi" });
    expect(parseMarkdownTemplate("---\n---\nbody")?.theme).toBe("argus");
    expect(parseMarkdownTemplate("---\ntheme: ../etc\n---\nx")?.theme).toBe("argus");
    expect(isMarkdownTemplate("<table></table>")).toBe(false);
  });

  test("the bundled email themes are found", () => {
    expect(listEmailThemes(THEMES)).toEqual(expect.arrayContaining(["argus", "plain", "dracula", "nord"]));
  });

  test("a theme accepts only tag selectors and safe declarations", () => {
    const rules = parseEmailTheme(`/* c */ h1, p { color: red; } .x { color: blue } td { x: "><script>" ; padding: 4px }`);
    expect(rules.get("h1")).toBe("color: red");
    expect(rules.get("p")).toBe("color: red");
    expect(rules.has(".x")).toBe(false);
    expect(rules.get("td")).toBe("padding: 4px");
  });

  test("theme styles are written inline and a tag's own style wins", () => {
    const rules = new Map([["p", "color:red"], ["img", "border:0"]]);
    expect(inlineTheme('<p>a</p><p style="color:blue">b</p><img src="x"/>', rules)).toBe(
      '<p style="color:red">a</p><p style="color:red;color:blue">b</p><img src="x" style="border:0"/>',
    );
  });

  test("tokens survive Markdown untouched, and a block token is not wrapped in <p>", () => {
    const html = markdownToEmailHtml({ theme: "argus", body: "# {{report_name}}\n\n{{detailsTable}}\n\n![x]({{logo_url}})" }, parseEmailTheme("h1 { color: red }"));
    expect(html).toContain('<h1 style="color: red">{{report_name}}</h1>');
    expect(html).toContain("\n{{detailsTable}}\n");
    expect(html).toContain('src="{{logo_url}}"');
  });

  test("a Markdown report email is themed, filled in, and escapes values", () => {
    const html = renderReport(
      { ...input, templateVariables: { contact_email: "it@contoso.com", logo: PNG } },
      STARTER_MARKDOWN_TEMPLATE,
    );
    expect(html).toContain(">Risky users</h1>");
    expect(html).toContain("3 users &lt;need&gt; a look");
    expect(html).toContain("Contact it@contoso.com.");
    expect(html).toContain(`<img src="${PNG}" alt="logo"`);
    expect(html).toContain("a@contoso.com");
    expect(html).toMatch(/<h1 style="font-size: 20px/);
    expect(html).not.toContain("{{");
  });

  test("HTML templates render as before, and template variables work there too", () => {
    const html = renderReport({ ...input, templateVariables: { contact_email: "it@contoso.com" } }, "<p>{{reportName}} {{contact_email}}</p>");
    expect(html).toContain("<p>Risky users it@contoso.com</p>");
  });

  test("data images become inline attachments for Outlook", () => {
    const { html, attachments } = inlineDataImages(`<img src="${PNG}" alt="Logo">`);
    expect(html).toBe('<img src="cid:argus-img-1" alt="Logo">');
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({ contentType: "image/png", contentId: "argus-img-1", isInline: true });
  });

  test("template variables: names, text length and image types are checked", () => {
    expect(templateVariablesSchema.safeParse({ contact_email: "a@b.c", logo: PNG }).success).toBe(true);
    expect(templateVariablesSchema.safeParse({ "Bad-Name": "x" }).success).toBe(false);
    expect(templateVariablesSchema.safeParse({ logo: "data:image/svg+xml;base64,PHN2Zz4=" }).success).toBe(false);
    expect(templateVariablesSchema.safeParse({ note: "x".repeat(501) }).success).toBe(false);
  });
});

describe("Markdown template front matter helpers", () => {
  const { templateTheme, withTemplateTheme } = require("@/lib/markdown-template") as typeof import("@/lib/markdown-template");
  test("read and change the theme, keeping other front matter and the body", () => {
    const src = "---\ntheme: plain\nnote: x\n---\n# Hi";
    expect(templateTheme(src)).toBe("plain");
    expect(withTemplateTheme(src, "argus")).toBe("---\ntheme: argus\nnote: x\n---\n# Hi");
    expect(templateTheme("<p>html</p>")).toBe("argus");
    expect(withTemplateTheme("<p>html</p>", "plain")).toBe("<p>html</p>");
  });
});

describe("bundled email themes", () => {
  const { loadEmailTheme } = require("@/services/report-engine/markdown") as typeof import("@/services/report-engine/markdown");
  test("every theme styles the email box, headings and table cells", () => {
    for (const id of listEmailThemes(THEMES)) {
      const rules = parseEmailTheme(loadEmailTheme(id, THEMES));
      for (const tag of ["email", "h1", "p", "td"]) expect(rules.has(tag)).toBe(true);
    }
  });

  test("a dark theme also colors the details table", () => {
    const html = renderReport(input, "---\ntheme: dracula\n---\n{{detailsTable}}");
    expect(html).toContain('<td style="padding: 8px 10px;border-bottom: 1px solid #44475a;font-size: 13px;color: #f8f8f2;vertical-align: top">a@contoso.com</td>');
  });
});

test("a text token alone on a line stays a themed paragraph", () => {
  const html = markdownToEmailHtml({ theme: "argus", body: "{{executiveSummary}}\n\n{{detailsTable}}" }, parseEmailTheme("p { color: red }"));
  expect(html).toContain('<p style="color: red">{{executiveSummary}}</p>');
  expect(html).toContain("\n{{detailsTable}}\n");
});
