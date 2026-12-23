import { canonicalOrigin } from "@/lib/request-origin";
import { ARGUS_LOGO_PNG } from "./argus-logo";
import { STARTER_MARKDOWN_TEMPLATE } from "@/lib/markdown-template";
import { render, renderPlain, escapeHtml, type TemplateVars } from "./template";
import { inlineTheme, markdownToEmailHtml, parseMarkdownTemplate } from "./markdown";
import { loadEmailRules } from "./email-theme";
import { communityBody, type CommunityEmail } from "./community-email";

/** Default report email subject and plain-text alternative. */
export const DEFAULT_SUBJECT = "[Argus · {{categoryLabel}}] {{reportName}} — {{organization_name}}";

/** Default plain-text body (text/plain alternative). */
export const DEFAULT_TEXT_TEMPLATE = `{{reportName}}
{{organization_name}} · {{categoryLabel}} · {{timestamp}}

{{anomalyText}}{{diffText}}{{executiveSummary}}

Primary metric: {{count}}
Trend ({{trendCaption}}): {{trendArrow}} {{trendDisplay}}
Baseline average: {{baselineAvg}}
{{detailsText}}
— Sent by Argus · {{organization_name}} (execution {{executionId}})`;

export interface RenderInput {
  reportName: string;
  organizationName: string;
  /** Report category (identity/security/infrastructure/custom) → shown as a friendly label. */
  category?: string;
  executionId: string;
  count: number;
  executiveSummary: string;
  trendPercent: number;
  trendDirection: "up" | "down" | "flat";
  /** The run could not check everything: no trend is shown instead of a misleading 0%. */
  trendNotEvaluated?: boolean;
  isAnomaly: boolean;
  baselineMean: number;
  variables: TemplateVars;
  rows?: Record<string, string | number>[];
  isFirstRun?: boolean;
  addedCount?: number;
  removedCount?: number;
  totalCount?: number;
  timezone?: string;
  /** Optional organization logo (PNG/JPEG/GIF data URL) shown next to the Argus logo. */
  organizationLogo?: string | null;
  /** Where Argus is opened, saved by the web process. Used when ARGUS_PUBLIC_ORIGIN isn't set here (the separate worker). */
  publicOrigin?: string | null;
  /** Set for community reports: their email has its own layout (see community-email.ts). */
  community?: CommunityEmail;
}

const ARROWS = { up: "▲", down: "▼", flat: "■" } as const;

const ACRONYMS = new Set(["id", "ip", "upn", "mfa", "ca", "dlp", "sp", "sku", "url", "os", "m365"]);

/** Convert camelCase / snake_case object keys into crisp human-readable column headers. */
export function humanizeHeader(key: string): string {
  const spaced = key
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (!spaced) return key;
  return spaced
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function formatReportTimestamp(timezone?: string): string {
  const now = new Date();
  const tz = timezone && timezone.trim() ? timezone.trim() : "UTC";
  try {
    // Built from parts: the joining words of `format()` change between ICU versions
    // ("Jun 15, 2026, 12:00" vs "Jun 15, 2026 at 12:00").
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZoneName: "short",
    }).formatToParts(now);
    const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
    return `${p.month} ${p.day}, ${p.year}, ${p.hour}:${p.minute} ${p.timeZoneName}`;
  } catch {
    return now.toISOString();
  }
}

function anomalyBanner(isAnomaly: boolean, mean: number, count: number): string {
  if (!isAnomaly) return "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;margin-bottom:16px"><tr><td style="padding:12px 14px;background:#fff5f5;border-left:4px solid #c53030;border-radius:4px"><strong style="color:#9b2c2c;font-size:13px">Anomaly detected</strong><div style="font-size:13px;color:#742a2a;margin-top:2px">Current count (${escapeHtml(count)}) deviates significantly from the baseline average (${escapeHtml(mean.toFixed(1))}).</div></td></tr></table>`;
}

function diffBanner(added?: number, removed?: number): string {
  const add = added ?? 0;
  const rem = removed ?? 0;
  if (add === 0 && rem === 0) return "";
  const parts: string[] = [];
  if (add > 0) parts.push(`${escapeHtml(add)} new item${add === 1 ? "" : "s"}`);
  if (rem > 0) parts.push(`${escapeHtml(rem)} resolved item${rem === 1 ? "" : "s"}`);
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;margin-bottom:14px"><tr><td style="padding:10px 14px;background:#eff6ff;border-left:4px solid #2563eb;border-radius:4px;font-size:13px;color:#1e3a8a"><strong>Changes vs. previous snapshot:</strong> ${parts.join(" · ")}</td></tr></table>`;
}

/** A run of characters this long has no place to wrap, and would widen the whole email. */
const LONG_RUN = /[^\s\-/?]{61,}/gu;
/** `<wbr>` lets mail apps wrap there; Outlook on Windows ignores it and needs a real line break. */
const WRAP_HERE = "<wbr><!--[if mso]><br><![endif]-->";

/** A cell's text, escaped, with places to wrap inside a very long name. Ordinary values are unchanged. */
function cellText(value: string | number): string {
  const text = String(value);
  let html = "";
  let from = 0;
  for (const run of text.matchAll(LONG_RUN)) {
    const parts = run[0].match(/.{1,30}/gu) ?? [];
    html += escapeHtml(text.slice(from, run.index)) + parts.map(escapeHtml).join(WRAP_HERE);
    from = run.index + run[0].length;
  }
  return html + escapeHtml(text.slice(from));
}

const COMPACT_COLUMNS = new Set([
  "ip",
  "ipaddress",
  "date",
  "detected",
  "status",
  "attempts",
  "country",
  "severity",
  "level",
  "state",
  "daysleft",
  "lastsignin",
  "score",
  "count",
  "remediatedat",
  "usedbytes",
  "quotabytes",
  "percent",
]);

function detailsTable(rows?: Record<string, string | number>[], totalCount?: number): string {
  if (!rows) return "";
  if (rows.length === 0) {
    return `<div style="margin:12px 0;padding:12px 14px;border:1px solid #e2e8f0;border-radius:6px;background:#f8fafc;color:#475569;font-size:13px">No matching items recorded in this run.</div>`;
  }
  const headerSet = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) headerSet.add(k);
  }
  const headers = [...headerSet];
  const head = headers
    .map(
      (h) =>
        `<th style="text-align:left;padding:8px 10px;border-bottom:2px solid #cbd5e1;font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#475569;background:#f8fafc;white-space:nowrap">${escapeHtml(humanizeHeader(h))}</th>`,
    )
    .join("");
  const body = rows
    .map(
      (r) =>
        `<tr>${headers
          .map((h) => {
            const compact = COMPACT_COLUMNS.has(h.toLowerCase());
            const cellStyle = compact
              ? "padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#1e293b;vertical-align:top;white-space:nowrap;word-break:normal"
              : "padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#1e293b;vertical-align:top;min-width:130px;max-width:280px;word-break:normal;overflow-wrap:break-word";
            return `<td style="${cellStyle}">${cellText(r[h] ?? "—")}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  const truncatedNote =
    typeof totalCount === "number" && totalCount > rows.length
      ? `<p style="margin:8px 0 0;font-size:12px;color:#475569">Showing ${escapeHtml(rows.length)} of ${escapeHtml(totalCount)} total items.</p>`
      : "";
  return `<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin-top:8px"><table style="width:100%;border-collapse:collapse"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${truncatedNote}</div>`;
}

/** `id`, `skuId`, `servicePrincipalId`: an object ID, not a name. */
const ID_COLUMN = /^(id|\w*[a-z]Id)$/;

/** The details table with no colors of its own, styled by the Markdown email style. */
function plainDetailsTable(rows?: Record<string, string | number>[], totalCount?: number): string {
  if (!rows || rows.length === 0) return detailsTable(rows, totalCount);
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const head = headers.map((h) => `<th>${escapeHtml(humanizeHeader(h))}</th>`).join("");
  // On a phone (PHONE_CSS) a row is a short block: this column is its title, and the
  // object IDs before it are left out. On a wider screen the classes do nothing.
  const title = Math.max(0, headers.findIndex((h) => !ID_COLUMN.test(h)));
  const cell = (r: Record<string, string | number>, h: string, i: number) => {
    const value = r[h] ?? "—";
    if (i === title) return `<td class="t">${cellText(value)}</td>`;
    if (i < title || value === "—" || value === "") return `<td class="e">${cellText(value)}</td>`;
    return `<td><span class="l" style="display:none;mso-hide:all">${escapeHtml(humanizeHeader(h))}: </span>${cellText(value)}</td>`;
  };
  const body = rows.map((r) => `<tr>${headers.map((h, i) => cell(r, h, i)).join("")}</tr>`).join("");
  const more =
    typeof totalCount === "number" && totalCount > rows.length
      ? `<p>Showing ${escapeHtml(rows.length)} of ${escapeHtml(totalCount)} total items.</p>`
      : "";
  return `<table class="rows"><thead><tr style="vertical-align:middle">${head}</tr></thead><tbody>${body}</tbody></table>${more}`;
}

/** Text styles go once on the row instead of on every cell, so a long email stays under Gmail's cut-off. */
function rowRules(rules: Map<string, string>): Map<string, string> {
  const decls = (rules.get("td") ?? "").split(";").map((d) => d.replace(/:\s+/, ":"));
  const onRow = (d: string) => /^(color|font-size|line-height|font-family|vertical-align):/.test(d);
  return new Map(rules)
    .set("td", decls.filter((d) => !onRow(d)).join(";"))
    .set("tr", [rules.get("tr"), ...decls.filter(onRow)].filter(Boolean).join(";"));
}

const FIRST_RUN_ROWS = 10;

function emailRows(input: RenderInput) {
  return input.isFirstRun ? input.rows?.slice(0, FIRST_RUN_ROWS) : input.rows;
}

/** Scheduled runs have no trusted request host. Never link a preview or guess the server. */
function runReference(input: RenderInput) {
  if (!input.isFirstRun || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.executionId)) return null;
  const path = `/runs/${input.executionId}`;
  const origin = process.env.ARGUS_PUBLIC_ORIGIN?.trim() || input.publicOrigin;
  if (origin) {
    try {
      const url = canonicalOrigin(origin) + path;
      return { text: `View run results: ${url}`, html: `<a href="${escapeHtml(url)}">View run results in Argus</a>` };
    } catch {
      // An invalid optional origin must not stop delivery.
    }
  }
  const text = `Open this path on your Argus server: ${path}`;
  return { text, html: escapeHtml(text) };
}

function detailsText(rows?: Record<string, string | number>[], totalCount?: number): string {
  if (!rows || rows.length === 0) return "\nDetails: No matching items recorded in this run.\n";
  const slice = rows.slice(0, 25);
  const lines = slice.map((r, idx) => {
    const pairs = Object.entries(r)
      .map(([k, v]) => `${humanizeHeader(k)}: ${String(v ?? "—")}`)
      .join(" | ");
    return `  ${idx + 1}. ${pairs}`;
  });
  const suffix =
    typeof totalCount === "number" && totalCount > slice.length
      ? `\n  … showing ${slice.length} of ${totalCount} items\n`
      : "\n";
  return `\nDetails (${rows.length} row${rows.length === 1 ? "" : "s"}):\n${lines.join("\n")}${suffix}`;
}

/** Flat escaped variable map for {{token}} substitution (all reports + templates). */
export function buildVars(input: RenderInput): TemplateVars {
  const isFirst = Boolean(input.isFirstRun);
  const pct = Math.abs(input.trendPercent);
  const trendDisplay = isFirst ? "First run" : input.trendNotEvaluated ? "Not evaluated" : `${pct}%`;
  const trendCaption = input.trendNotEvaluated ? "some items could not be checked" : isFirst ? "baseline initialized" : "vs. previous run";
  const add = input.addedCount ?? 0;
  const rem = input.removedCount ?? 0;
  const anomalyText = input.isAnomaly
    ? `[ANOMALY] Count (${input.count}) deviates significantly from baseline (${input.baselineMean.toFixed(1)}).\n\n`
    : "";
  const diffParts: string[] = [];
  if (add > 0) diffParts.push(`${add} new`);
  if (rem > 0) diffParts.push(`${rem} resolved`);
  const diffText = diffParts.length > 0 ? `[CHANGES] ${diffParts.join(", ")} vs. previous run.\n\n` : "";

  return {
    ...input.variables,
    reportName: input.reportName,
    organization_name: input.organizationName,
    tenantName: input.organizationName, // legacy alias
    categoryLabel: input.category ? input.category.charAt(0).toUpperCase() + input.category.slice(1) : "Report",
    executionId: input.executionId,
    count: input.count,
    executiveSummary: input.executiveSummary,
    trendPercent: pct,
    trendArrow: ARROWS[input.trendDirection],
    trendDirection: input.trendDirection,
    trendDisplay,
    trendCaption,
    baselineAvg: isFirst ? "initializing" : Math.round(input.baselineMean * 10) / 10,
    addedCount: add,
    removedCount: rem,
    anomalyText,
    diffText,
    detailsText: detailsText(emailRows(input), input.isFirstRun ? input.totalCount ?? input.count : input.totalCount) +
      (runReference(input)?.text ?? ""),
    timestamp: formatReportTimestamp(input.timezone),
  };
}

const ORG_LOGO_PATTERN = /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+\/]+=*$/;

/** {{logo}} when no organization logo is set: the Argus logo alone. */
const DEFAULT_LOGO = `<img src="${ARGUS_LOGO_PNG}" alt="Argus" width="118" height="32" style="display:block;height:32px;width:118px;border:0;margin:0 0 16px">`;

/** Build the report email header logo: Argus alone, or Argus + vertical divider + org logo. */
export function buildLogoHtml(organizationLogo?: string | null): string {
  if (!organizationLogo || !ORG_LOGO_PATTERN.test(organizationLogo)) return DEFAULT_LOGO;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 0 16px"><tr><td style="vertical-align:middle;padding:0;border:0"><img src="${ARGUS_LOGO_PNG}" alt="Argus" width="118" height="32" style="display:block;height:32px;width:118px;border:0"></td><td style="vertical-align:middle;padding:0 14px;border:0"><div style="width:1px;height:28px;background:#e2e8f0"></div></td><td style="vertical-align:middle;padding:0;border:0"><img src="${organizationLogo}" alt="Organization logo" style="display:block;max-height:32px;max-width:180px;width:auto;height:auto;border:0"></td></tr></table>`;
}

/** Raw (unescaped) HTML fragments available to every template. */
export function buildRawFragments(input: RenderInput): Record<string, string> {
  return {
    logo: buildLogoHtml(input.organizationLogo),
    anomalyBanner: anomalyBanner(input.isAnomaly, input.baselineMean, input.count),
    diffBanner: diffBanner(input.addedCount, input.removedCount),
    detailsTable: detailsTable(input.rows, input.totalCount),
  };
}

/** Signature tagline appended under every rendered report. */
export const TAGLINE = "Powered by caffeine and questionable life choices.";

/** Render a report inside a light-safe HTML document wrapper using the built-in Markdown layout. */
export function renderReport(original: RenderInput, templateHtml?: string, target: "email" | "stored" = "email"): string {
  const preview = target === "email" && original.isFirstRun;
  const input = preview
    ? { ...original, rows: emailRows(original), totalCount: original.totalCount ?? original.count }
    : original;
  const reference = preview ? runReference(input) : null;
  const footer = reference
    ? `<p style="max-width:680px;margin:16px auto;font-family:Arial,sans-serif">${reference.html}</p>`
    : "";
  const vars = buildVars(input);
  const raw = buildRawFragments(input);
  if (input.community && !templateHtml) {
    const body = communityBody({
      report: input.community,
      firstRunPreview: preview,
      count: input.count,
      totalCount: input.totalCount,
      rows: input.rows,
      metaLine: `${input.organizationName} · ${vars.categoryLabel} · ${vars.timestamp}`,
      logo: raw.logo,
      timezone: input.timezone,
    });
    return wrapDocument(body, footer);
  }
  const source = templateHtml ?? STARTER_MARKDOWN_TEMPLATE;
  // A Markdown template (front matter first) becomes themed HTML; {{tokens}} are filled in below.
  const markdown = parseMarkdownTemplate(source);
  let body: string;
  if (markdown) {
    // The email style (defaults plus any theme file) covers the Markdown and the details
    // table; the banners keep their own colors.
    const rules = loadEmailRules();
    const styledRaw = { ...raw, detailsTable: inlineTheme(plainDetailsTable(input.rows, input.totalCount), rowRules(rules)) };
    body = render(markdownToEmailHtml(markdown, rules), vars, styledRaw);
  } else {
    body = render(source, vars, raw);
  }
  return wrapDocument(body, footer);
}

/**
 * Phones: a wide table makes mail apps shrink the whole email, so each row becomes a
 * short block, one "Label: value" per line. Apps that drop <style> keep the table.
 */
const PHONE_CSS = `<style>
@media only screen and (max-width:600px) {
.rows, .rows tbody, .rows tr, .rows td { display: block !important; width: auto !important; }
.rows thead { display: none !important; }
.rows tr { padding: 12px 0 !important; border-bottom: 1px solid #e2e8f0 !important; }
.rows td { padding: 2px 0 !important; border: 0 !important; font-size: 14px !important; line-height: 1.5 !important; word-break: break-word !important; overflow-wrap: anywhere !important; }
.rows td.t { font-size: 15px !important; font-weight: 600 !important; }
.rows td.e { display: none !important; }
.rows .l { display: inline !important; color: #64748b !important; }
}
</style>`;

/** The light-safe document around an email body, with the tagline under it. */
function wrapDocument(body: string, footer: string): string {
  const taglineHtml = `<p style="font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:680px;margin:12px auto 0;text-align:center;font-size:11px;font-style:italic;color:#64748b">${escapeHtml(TAGLINE)}</p>`;

  if (/<\/body>/i.test(body)) {
    return body.replace(/<\/body>/i, `${footer}${taglineHtml}\n</body>`);
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
${PHONE_CSS}
</head>
<body style="-webkit-text-size-adjust:100%;margin:0;padding:16px;background:#f8fafc;color:#1a202c">
${body}
${footer}${taglineHtml}
</body>
</html>`;
}

/** Render a subject line with the same variable set (plain text — not escaped). */
export function renderSubject(input: RenderInput, subjectTemplate?: string): string {
  return renderPlain(subjectTemplate ?? DEFAULT_SUBJECT, buildVars(input));
}
