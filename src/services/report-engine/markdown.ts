import { Marked } from "marked";
import { FRONT_MATTER } from "@/lib/markdown-template";

export { isMarkdownTemplate, STARTER_MARKDOWN_TEMPLATE } from "@/lib/markdown-template";

/**
 * Markdown report templates.
 *
 * A Markdown template starts with a front-matter block, which is how Argus tells it
 * apart from an HTML template:
 *
 *   ---
 *   format: markdown
 *   ---
 *   # {{reportName}}
 *
 * The body is turned into HTML, then the email style below is written inline on each
 * tag, because Outlook and most mail apps ignore <style>. {{variables}} work as in HTML
 * templates and are filled in afterwards, so values are never read as Markdown.
 *
 * To change how Markdown emails look, put an email-theme.css next to the database
 * (see email-theme.ts; plain tag selectors only, plus `email` for the box around the
 * message), or plug in your own EmailRenderer with setEmailRenderer.
 */

export const EMAIL_CSS = `
email { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 24px; font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1a202c; }
h1 { font-size: 20px; line-height: 1.3; margin: 0 0 4px; color: #0f172a; }
h2 { font-size: 16px; line-height: 1.35; margin: 20px 0 8px; color: #0f172a; }
h3 { font-size: 14px; margin: 16px 0 6px; color: #0f172a; }
p { font-size: 14px; line-height: 1.55; margin: 0 0 14px; color: #1e293b; }
a { color: #2563eb; text-decoration: underline; }
strong { color: #0f172a; }
ul, ol { margin: 0 0 14px; padding-left: 22px; }
li { font-size: 14px; line-height: 1.55; color: #1e293b; }
blockquote { margin: 0 0 14px; padding: 10px 14px; border-left: 4px solid #2563eb; background: #eff6ff; color: #1e3a8a; }
hr { border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0; }
img { max-width: 100%; height: auto; border: 0; }
table { width: 100%; border-collapse: collapse; margin: 0 0 14px; }
th { text-align: left; padding: 8px 10px; border-bottom: 2px solid #cbd5e1; font-size: 12px; color: #475569; background: #f8fafc; }
td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 13px; color: #1e293b; vertical-align: top; }
code { font-family: Consolas, Menlo, monospace; font-size: 13px; background: #f1f5f9; padding: 1px 4px; border-radius: 4px; }
`;

const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;

export interface MarkdownTemplate {
  body: string;
}

/** A Markdown template, or null for an HTML template (no front matter). */
export function parseMarkdownTemplate(source: string): MarkdownTemplate | null {
  const m = source.match(FRONT_MATTER);
  return m ? { body: source.slice(m[0].length) } : null;
}

/**
 * Parse email CSS into tag → declarations. Only plain tag selectors are supported
 * (h1, p, a, table, th, td, ...), plus `email` for the outer container: that is
 * all an email can rely on once the CSS is written inline.
 */
export function parseEmailTheme(css: string): Map<string, string> {
  const rules = new Map<string, string>();
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = m[2]
      .split(";")
      .map((d) => d.trim())
      .filter((d) => /^[a-z-]+\s*:[^<>"]+$/i.test(d))
      .join(";");
    if (!decls) continue;
    for (const sel of m[1].split(",").map((s) => s.trim().toLowerCase())) {
      if (!/^[a-z][a-z0-9]*$/.test(sel)) continue;
      rules.set(sel, rules.has(sel) ? `${rules.get(sel)};${decls}` : decls);
    }
  }
  return rules;
}

export const EMAIL_RULES = parseEmailTheme(EMAIL_CSS);

/**
 * Add a theme's rules to the defaults. A theme's declarations come after the
 * defaults on the same tag, so they win once written inline.
 */
export function mergeEmailRules(base: Map<string, string>, theme: Map<string, string>): Map<string, string> {
  const merged = new Map(base);
  for (const [tag, decls] of theme) merged.set(tag, merged.has(tag) ? `${merged.get(tag)};${decls}` : decls);
  return merged;
}

/** Write the styles onto each opening tag's style attribute; styles already on a tag win. */
export function inlineTheme(html: string, rules: Map<string, string>): string {
  return html.replace(/<([a-z][a-z0-9]*)(\s[^>]*?)?(\/?)>/gi, (whole, tag: string, attrs = "", slash: string) => {
    const decls = rules.get(tag.toLowerCase());
    if (!decls) return whole;
    const style = attrs.match(/\sstyle\s*=\s*"([^"]*)"/i);
    if (style) {
      return `<${tag}${attrs.replace(style[0], ` style="${decls};${style[1]}"`)}${slash}>`;
    }
    return `<${tag}${attrs} style="${decls}"${slash}>`;
  });
}

const marked = new Marked({ gfm: true });

/** Tokens that become whole HTML blocks; alone on a line they are not wrapped in <p>. */
const BLOCK_TOKENS = new Set(["anomalyBanner", "diffBanner", "detailsTable", "logo"]);

/** Turn a Markdown template into styled HTML that still holds its {{tokens}}. */
export function markdownToEmailHtml(template: MarkdownTemplate, rules: Map<string, string> = EMAIL_RULES): string {
  const tokens: string[] = [];
  const shielded = template.body.replace(TOKEN, (_m, key: string) => {
    tokens.push(key);
    return `argustoken${tokens.length - 1}x`;
  });
  const html = inlineTheme(marked.parse(shielded, { async: false }), rules);
  const container = rules.get("email") ?? "";
  const restored = html
    .replace(/<p[^>]*>\s*argustoken(\d+)x\s*<\/p>/g, (m, i: string) => (BLOCK_TOKENS.has(tokens[Number(i)]) ? `{{${tokens[Number(i)]}}}` : m))
    .replace(/argustoken(\d+)x/g, (_m, i: string) => `{{${tokens[Number(i)]}}}`);
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:680px;margin:0 auto"><tr><td style="${container}">\n${restored}</td></tr></table>`;
}

/**
 * Turns a Markdown template into email HTML that still holds its {{tokens}}; Argus
 * fills them in afterwards. `rules` is the email style (tag → declarations), already
 * merged with any theme file. Plug in another renderer (MJML, a design system, ...)
 * with setEmailRenderer, for example from a plugin or instrumentation hook.
 */
export interface EmailRenderer {
  name: string;
  render(template: MarkdownTemplate, rules: Map<string, string>): string;
}

/** The built-in renderer: marked, then the style written inline (Outlook-safe). */
export const defaultEmailRenderer: EmailRenderer = {
  name: "default",
  render: (template, rules) => markdownToEmailHtml(template, rules),
};

let emailRenderer: EmailRenderer = defaultEmailRenderer;

/** Use another email renderer for Markdown templates; null goes back to the built-in one. */
export function setEmailRenderer(renderer: EmailRenderer | null): void {
  emailRenderer = renderer ?? defaultEmailRenderer;
}

/** The email renderer in use. */
export function getEmailRenderer(): EmailRenderer {
  return emailRenderer;
}
