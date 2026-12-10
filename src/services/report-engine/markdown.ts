import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Marked } from "marked";
import { DEFAULT_EMAIL_THEME, FRONT_MATTER } from "@/lib/markdown-template";

export { DEFAULT_EMAIL_THEME, isMarkdownTemplate, STARTER_MARKDOWN_TEMPLATE } from "@/lib/markdown-template";

/**
 * Markdown report templates.
 *
 * A Markdown template starts with a front-matter block, which is how Argus tells it
 * apart from an HTML template:
 *
 *   ---
 *   theme: argus
 *   ---
 *   # {{reportName}}
 *
 * The body is turned into HTML, then the email theme (a CSS file in email-themes/)
 * is written inline on each tag, because Outlook and most mail apps ignore <style>.
 * {{variables}} work as in HTML templates and are filled in afterwards, so values
 * are never read as Markdown and pre-built blocks ({{detailsTable}}) are not themed.
 */

const THEMES_DIR = join(process.cwd(), "email-themes");
const THEME_ID = /^[a-z0-9-]+$/;
const TOKEN = /\{\{\s*([\w.]+)\s*\}\}/g;

export interface MarkdownTemplate {
  theme: string;
  body: string;
}

/** A Markdown template, or null for an HTML template (no front matter). */
export function parseMarkdownTemplate(source: string): MarkdownTemplate | null {
  const m = source.match(FRONT_MATTER);
  if (!m) return null;
  const meta = Object.fromEntries(
    (m[1] ?? "")
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/))
      .filter((x): x is RegExpMatchArray => x !== null)
      .map((x) => [x[1].toLowerCase(), x[2]]),
  );
  const theme = THEME_ID.test(meta.theme ?? "") ? meta.theme : DEFAULT_EMAIL_THEME;
  return { theme, body: source.slice(m[0].length) };
}

/** Email themes found in email-themes/, by file name (without .css). */
export function listEmailThemes(dir: string = THEMES_DIR): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".css"))
      .map((f) => f.slice(0, -4))
      .filter((id) => THEME_ID.test(id))
      .sort();
  } catch {
    return [];
  }
}

/** Read a theme file; an unknown theme falls back to the default one. */
export function loadEmailTheme(id: string, dir: string = THEMES_DIR): string {
  for (const name of [id, DEFAULT_EMAIL_THEME]) {
    if (!THEME_ID.test(name)) continue;
    try {
      return readFileSync(join(dir, `${name}.css`), "utf8");
    } catch {
      /* try the next one */
    }
  }
  return "";
}

/**
 * Parse a theme into tag → declarations. Only plain tag selectors are supported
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

/** Write the theme onto each opening tag's style attribute; styles already on a tag win. */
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

/**
 * Turn a Markdown template into themed HTML that still holds its {{tokens}}.
 * A token alone in a paragraph (a block such as {{detailsTable}}) loses the <p>.
 */
/** Tokens that become whole HTML blocks; alone on a line they are not wrapped in <p>. */
const BLOCK_TOKENS = new Set(["anomalyBanner", "diffBanner", "detailsTable"]);

export function markdownToEmailHtml(template: MarkdownTemplate, rules?: Map<string, string>): string {
  const tokens: string[] = [];
  const shielded = template.body.replace(TOKEN, (_m, key: string) => {
    tokens.push(key);
    return `argustoken${tokens.length - 1}x`;
  });
  const theme = rules ?? parseEmailTheme(loadEmailTheme(template.theme));
  const html = inlineTheme(marked.parse(shielded, { async: false }), theme);
  const container = theme.get("email") ?? "";
  const restored = html
    .replace(/<p[^>]*>\s*argustoken(\d+)x\s*<\/p>/g, (m, i: string) => (BLOCK_TOKENS.has(tokens[Number(i)]) ? `{{${tokens[Number(i)]}}}` : m))
    .replace(/argustoken(\d+)x/g, (_m, i: string) => `{{${tokens[Number(i)]}}}`);
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:680px;margin:0 auto"><tr><td style="${container}">\n${restored}</td></tr></table>`;
}

