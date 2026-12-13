import { describe, expect, test } from "bun:test";
import {
  STARTER_MARKDOWN_TEMPLATE,
  inlineTheme,
  EMAIL_RULES,
  isMarkdownTemplate,
  markdownToEmailHtml,
  parseEmailTheme,
  parseMarkdownTemplate,
} from "@/services/report-engine/markdown";
import { buildLogoHtml, renderReport, type RenderInput } from "@/services/report-engine/default-template";
import { inlineDataImages } from "@/services/dispatch/email";
import { organizationLogoSchema } from "@/lib/validation";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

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

describe("Markdown report emails & co-branded logo", () => {
  test("front matter marks a Markdown layout; HTML strings have none", () => {
    expect(parseMarkdownTemplate("---\nformat: markdown\n---\n# Hi")).toEqual({ body: "# Hi" });
    expect(parseMarkdownTemplate("---\n---\nbody")).toEqual({ body: "body" });
    expect(isMarkdownTemplate("<table></table>")).toBe(false);
    expect(isMarkdownTemplate(STARTER_MARKDOWN_TEMPLATE)).toBe(true);
  });

  test("the one email style covers the email box, headings and table cells", () => {
    for (const tag of ["email", "h1", "p", "td", "th"]) expect(EMAIL_RULES.has(tag)).toBe(true);
  });

  test("email CSS accepts only tag selectors and safe declarations", () => {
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
    const html = markdownToEmailHtml({ body: "# {{report_name}}\n\n{{detailsTable}}" }, parseEmailTheme("h1 { color: red }"));
    expect(html).toContain('<h1 style="color: red">{{report_name}}</h1>');
    expect(html).toContain("\n{{detailsTable}}\n");
  });

  test("without an org logo, report emails render the Argus logo alone (1 inline CID)", () => {
    const html = renderReport(input);
    expect(html).toContain(">Risky users</h1>");
    expect(html).toContain("3 users &lt;need&gt; a look");
    expect(html).toContain("a@contoso.com");
    expect(html).toContain('alt="Argus"');
    expect(html).not.toContain('alt="Organization logo"');
    expect(html).not.toContain("{{");

    const inlined = inlineDataImages(html);
    expect(inlined.attachments).toHaveLength(1);
    expect(inlined.html).toContain('src="cid:argus-img-1"');
  });

  test("with an org logo, report emails co-brand Argus + divider + org logo (2 inline CIDs)", () => {
    const html = renderReport({ ...input, organizationLogo: PNG });
    expect(html).toContain('alt="Argus"');
    expect(html).toContain("width:1px;height:28px;background:#e2e8f0");
    expect(html).toContain(`<img src="${PNG}" alt="Organization logo"`);

    const inlined = inlineDataImages(html);
    expect(inlined.attachments).toHaveLength(2);
    expect(inlined.html).toContain('src="cid:argus-img-1"');
    expect(inlined.html).toContain('src="cid:argus-img-2"');
  });

  test("invalid org logo falls back to the Argus logo alone", () => {
    const logoHtml = buildLogoHtml("data:image/svg+xml;base64,PHN2Zz4=");
    expect(logoHtml).toContain('alt="Argus"');
    expect(logoHtml).not.toContain("Organization logo");
  });

  test("organizationLogoSchema validates MIME types and 200 KB limit", () => {
    expect(organizationLogoSchema.safeParse(PNG).success).toBe(true);
    expect(organizationLogoSchema.safeParse("data:image/jpeg;base64,/9j/").success).toBe(true);
    expect(organizationLogoSchema.safeParse("data:image/gif;base64,R0lGODlh").success).toBe(true);
    expect(organizationLogoSchema.safeParse("data:image/svg+xml;base64,PHN2Zz4=").success).toBe(false);
    expect(organizationLogoSchema.safeParse("https://example.com/logo.png").success).toBe(false);
    expect(organizationLogoSchema.safeParse(`data:image/png;base64,${"A".repeat(280_000)}`).success).toBe(false);
  });

  test("a text token alone on a line stays a styled paragraph", () => {
    const html = markdownToEmailHtml({ body: "{{executiveSummary}}\n\n{{detailsTable}}" }, parseEmailTheme("p { color: red }"));
    expect(html).toContain('<p style="color: red">{{executiveSummary}}</p>');
    expect(html).toContain("\n{{detailsTable}}\n");
  });

  test("the built-in layout leaves no empty paragraph", () => {
    const html = renderReport(input);
    expect(html).not.toMatch(/<p[^>]*>\s*<\/p>/);
  });
});
