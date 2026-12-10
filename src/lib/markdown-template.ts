/** Markdown report templates: the parts the browser needs too (no file access). See services/report-engine/markdown.ts. */

export const DEFAULT_EMAIL_THEME = "argus";

/** A Markdown template starts with front matter (---); HTML templates never do. */
export const FRONT_MATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function isMarkdownTemplate(source: string): boolean {
  return FRONT_MATTER.test(source);
}

/** The theme a Markdown template asks for in its front matter. */
export function templateTheme(source: string): string {
  return source.match(FRONT_MATTER)?.[1]?.match(/^\s*theme\s*:\s*([a-z0-9-]+)\s*$/im)?.[1] ?? DEFAULT_EMAIL_THEME;
}

/** Set the theme in a Markdown template front matter. */
export function withTemplateTheme(source: string, theme: string): string {
  const m = source.match(FRONT_MATTER);
  if (!m) return source;
  const lines = (m[1] ?? "").split(/\r?\n/).filter((l) => l.trim() !== "" && !/^\s*theme\s*:/i.test(l));
  return `---\ntheme: ${theme}\n${lines.map((l) => l + "\n").join("")}---\n${source.slice(m[0].length)}`;
}

/** A starting point for a new Markdown template: the same facts as the default HTML one. */
export const STARTER_MARKDOWN_TEMPLATE = `---
theme: argus
---
{{logo}}

# {{reportName}}

{{organization_name}} · {{categoryLabel}} · {{timestamp}}

{{anomalyBanner}}

{{diffBanner}}

{{executiveSummary}}

| Primary metric | Trend |
|---|---|
| **{{count}}** | {{trendArrow}} {{trendDisplay}} ({{trendCaption}}) |

## Details

{{detailsTable}}

---

Questions about this report? Contact {{contact_email}}.
`;
