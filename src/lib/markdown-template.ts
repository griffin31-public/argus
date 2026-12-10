/** Markdown report templates: the parts the browser needs too. See services/report-engine/markdown.ts. */

/** A Markdown template starts with front matter (---); HTML templates never do. */
export const FRONT_MATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

export function isMarkdownTemplate(source: string): boolean {
  return FRONT_MATTER.test(source);
}

/** The shipped default report template (Markdown): the same facts as the older HTML one. */
export const STARTER_MARKDOWN_TEMPLATE = `---
format: markdown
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
`;
