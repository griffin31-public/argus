import { describe, expect, test } from "bun:test";
import { renderReport, renderText, type RenderInput } from "@/services/report-engine/default-template";
import { inlineDataImages } from "@/services/dispatch/email";
import { settingsInputSchema } from "@/lib/validation";
import { ARGUS_EMAIL_LOGO } from "@/lib/argus-email-logo";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

const base: RenderInput = {
  reportName: "Risky users",
  organizationName: "Contoso",
  executionId: "exec-1",
  count: 2,
  executiveSummary: "2 item(s) detected.",
  trendPercent: 0,
  trendDirection: "flat",
  isAnomaly: false,
  baselineMean: 0,
  variables: {},
};

describe("report branding", () => {
  test("no logo uploaded: the Argus logo is used", () => {
    expect(renderReport({ ...base, branding: {} })).toBe(renderReport(base));
    expect(renderReport(base)).toContain(`<img src="${ARGUS_EMAIL_LOGO}" alt="Argus"`);
    expect(renderText({ ...base, branding: { contactEmail: " " } })).toBe(renderText(base));
  });

  test("logo goes on top and the contact line under the report", () => {
    const html = renderReport({ ...base, branding: { logo: PNG, contactEmail: "it@contoso.com" } });
    expect(html.indexOf(`<img src="${PNG}"`)).toBeGreaterThan(-1);
    expect(html.indexOf(`<img src="${PNG}"`)).toBeLessThan(html.indexOf("Risky users"));
    expect(html).not.toContain('alt="Argus"');
    expect(html).toContain('href="mailto:it@contoso.com"');
    expect(renderText({ ...base, branding: { contactEmail: "it@contoso.com" } })).toContain("Contact it@contoso.com");
  });

  test("anything but a PNG/JPEG/GIF data URL falls back to the Argus logo", () => {
    const html = renderReport({ ...base, branding: { logo: 'data:image/svg+xml;base64,PHN2Zz4=" onerror="x' } });
    expect(html).not.toContain("svg+xml");
    expect(html).toContain('alt="Argus"');
  });

  test("the contact address is escaped", () => {
    const html = renderReport({ ...base, branding: { contactEmail: '"><script>x</script>' } });
    expect(html).not.toContain("<script>");
  });

  test("data images become inline attachments", () => {
    const { html, attachments } = inlineDataImages(`<img src="${PNG}" alt="Logo">`);
    expect(html).toBe('<img src="cid:argus-img-1" alt="Logo">');
    expect(attachments).toEqual([
      expect.objectContaining({ contentId: "argus-img-1", contentType: "image/png", contentBytes: "iVBORw0KGgo=", isInline: true }),
    ]);
  });

  test("settings accept only small PNG/JPEG/GIF logos and a valid email", () => {
    expect(settingsInputSchema.safeParse({ reportLogo: PNG, reportContactEmail: "it@contoso.com" }).success).toBe(true);
    expect(settingsInputSchema.safeParse({ reportLogo: null, reportContactEmail: null }).success).toBe(true);
    expect(settingsInputSchema.safeParse({ reportLogo: "data:image/svg+xml;base64,PHN2Zz4=" }).success).toBe(false);
    expect(settingsInputSchema.safeParse({ reportLogo: `data:image/png;base64,${"A".repeat(300_000)}` }).success).toBe(false);
    expect(settingsInputSchema.safeParse({ reportContactEmail: "nope" }).success).toBe(false);
  });
});
