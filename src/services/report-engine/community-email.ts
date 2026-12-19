import { escapeHtml } from "./template";
import { humanizeHeader } from "./default-template";

/**
 * The email of a community report: one plain headline, a link to the report's
 * page on the Argus website ("Why it matters and what to do"), then each row as
 * a short card a phone can show without scrolling sideways. Object IDs stay in
 * Argus and its CSV export; the explanation lives only on the website.
 */

/** Where each community report's explanation lives: `<base>/<id>`. */
export const COMMUNITY_DOCS_BASE = "https://argus.griffin31.com/catalog/reports";

/** The public page for one community report. */
export function communityDocsUrl(id: string): string {
  return `${COMMUNITY_DOCS_BASE}/${encodeURIComponent(id)}`;
}

/** The column a report's `nextAction` fills in (same key as `NEXT_ACTION_COLUMN` in plugins/community.ts). */
const NEXT_ACTION_KEY = "What to do";

export interface CommunityEmail {
  id: string;
  title: string;
  /** The YAML `summary`. */
  summary: string;
  /** The YAML `headline` with `{{count}}` still in it, or undefined. */
  headline?: string;
  author?: string;
  permissions?: string[];
}

const FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const EMPTY = "—";

/** The headline: the contributor's `headline` with the count, or "<title>: N found". */
export function communityHeadline(report: CommunityEmail, count: number): string {
  if (report.headline) return report.headline.replace(/\{\{\s*count\s*\}\}/g, String(count));
  return count === 0 ? `${report.title}: nothing found` : `${report.title}: ${count} found`;
}

/** "PendingAcceptance" → "Pending acceptance"; "notCompliant" → "Not compliant"; other text unchanged. */
export function humanizeValue(value: string): string {
  if (!/^[A-Za-z]+$/.test(value) || !/[a-z][A-Z]/.test(value)) return value;
  const words = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** An ISO date or date-time as "Dec 17, 2026" in the organization's time zone; other text unchanged. */
export function readableDate(value: string, timezone?: string): string {
  if (!ISO_DATE.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const tz = timezone?.trim() || "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "short", day: "numeric" }).format(d);
  } catch {
    return value.slice(0, 10);
  }
}

const GOOD = /^(accepted|enabled|compliant|success|succeeded|active|healthy|resolved|on)$/i;
const WAIT = /^(pending|in progress|unknown|not started|grace period|warning)/i;
const BAD = /(fail|error|expired|disabled|blocked|not compliant|noncompliant|denied|risk|off$)/i;

function pill(text: string): string {
  const [bg, fg] = GOOD.test(text) ? ["#dcfce7", "#166534"] : WAIT.test(text) ? ["#fef3c7", "#92400e"] : BAD.test(text) ? ["#fee2e2", "#991b1b"] : ["#f1f5f9", "#334155"];
  return `<span style="display:inline-block;padding:1px 8px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:600;line-height:1.6;white-space:nowrap">${escapeHtml(text)}</span>`;
}

const isStateColumn = (key: string) => /(state|status)$/i.test(key.replace(/\s+/g, ""));

export interface RowLayout {
  title?: string;
  states: string[];
  details: string[];
  next?: string;
  hidden: string[];
}

/**
 * Which columns go where: the first shown column is the card's title, state and
 * status columns become labels next to it, "What to do" gets its own line, and a
 * column holding only object IDs is left out of the email.
 */
export function layoutColumns(rows: Record<string, string | number>[]): RowLayout {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const hidden = keys.filter((k) => {
    const values = rows.map((r) => String(r[k] ?? EMPTY)).filter((v) => v !== EMPTY);
    return values.length > 0 && values.every((v) => GUID.test(v));
  });
  const shown = keys.filter((k) => !hidden.includes(k));
  const next = shown.includes(NEXT_ACTION_KEY) ? NEXT_ACTION_KEY : undefined;
  const rest = shown.filter((k) => k !== next);
  const title = rest.find((k) => !isStateColumn(k));
  return {
    title,
    states: rest.filter((k) => k !== title && isStateColumn(k)),
    details: rest.filter((k) => k !== title && !isStateColumn(k)),
    next,
    hidden,
  };
}

function cardHtml(row: Record<string, string | number>, layout: RowLayout, timezone?: string): string {
  const value = (k: string) => readableDate(String(row[k] ?? EMPTY), timezone);
  const title = layout.title ? value(layout.title) : "";
  const states = layout.states
    .map((k) => humanizeValue(value(k)))
    .filter((v) => v !== EMPTY)
    .map(pill)
    .join(" ");
  const details = layout.details
    .filter((k) => value(k) !== EMPTY)
    .map(
      (k) =>
        `<span style="display:inline-block;max-width:100%"><span style="color:#64748b">${escapeHtml(humanizeHeader(k))}</span> ${escapeHtml(value(k))}</span>`,
    )
    .join(`<span style="color:#cbd5e1"> · </span>`);
  const next = layout.next && value(layout.next) !== EMPTY ? value(layout.next) : "";
  return `<tr><td style="padding:12px 0;border-bottom:1px solid #e2e8f0;font-family:${FONT}">
<div style="font-size:15px;font-weight:600;color:#0f172a;line-height:1.5;word-break:break-word">${escapeHtml(title)}${states ? ` ${states}` : ""}</div>${
    details ? `\n<div style="font-size:13px;color:#1e293b;line-height:1.55;margin-top:2px;word-break:break-word">${details}</div>` : ""
  }${next ? `\n<div style="font-size:13px;color:#1e3a8a;line-height:1.55;margin-top:4px;word-break:break-word"><strong>${escapeHtml(NEXT_ACTION_KEY)}:</strong> ${escapeHtml(next)}</div>` : ""}
</td></tr>`;
}

export interface CommunityBodyInput {
  report: CommunityEmail;
  count: number;
  totalCount?: number;
  rows?: Record<string, string | number>[];
  /** Organization · category · time line under the logo. */
  metaLine: string;
  /** Trend line, e.g. "First run, so there is no trend yet." */
  trendLine: string;
  /** Why the email was sent (or "Preview only: nothing was sent"). */
  decisionReason?: string;
  logo: string;
  anomalyBanner: string;
  diffBanner: string;
  timezone?: string;
}

/** The inner HTML of a community report email (inside the shared document wrapper). */
export function communityBody(input: CommunityBodyInput): string {
  const rows = input.rows ?? [];
  const layout = layoutColumns(rows);
  const p = (style: string, html: string) => `<p style="font-family:${FONT};${style}">${html}</p>`;
  const list =
    rows.length === 0
      ? p("font-size:14px;color:#475569;margin:0 0 18px", "Nothing matched in this run.")
      : `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;margin:0 0 16px">${rows
          .map((r) => cardHtml(r, layout, input.timezone))
          .join("\n")}</table>`;
  const more =
    typeof input.totalCount === "number" && input.totalCount > rows.length
      ? `Showing ${escapeHtml(rows.length)} of ${escapeHtml(input.totalCount)}. `
      : "";
  const idNote = layout.hidden.length > 0 || more ? "The full list, with object IDs, is in the run in Argus and its CSV export." : "";
  const author = input.report.author ? ` by ${escapeHtml(input.report.author)}` : "";
  const perms = input.report.permissions?.length ? `, needs ${escapeHtml(input.report.permissions.join(", "))}` : "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:680px;margin:0 auto"><tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;font-family:${FONT};color:#1a202c">
${input.logo}
${p("font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:#64748b;margin:0 0 6px", escapeHtml(input.metaLine))}
<h1 style="font-family:${FONT};font-size:22px;line-height:1.3;margin:0 0 8px;color:#0f172a">${escapeHtml(communityHeadline(input.report, input.count))}</h1>
${p("font-size:14px;line-height:1.55;margin:0 0 14px;color:#334155", escapeHtml(input.report.summary))}
${p("font-size:14px;margin:0 0 18px", `<a href="${escapeHtml(communityDocsUrl(input.report.id))}" style="color:#2563eb;text-decoration:underline;font-weight:600">Why it matters and what to do →</a>`)}
${input.anomalyBanner}${input.diffBanner}${list}
${p("font-size:12px;line-height:1.5;color:#64748b;margin:0 0 4px", escapeHtml(`${more}${input.trendLine}${input.decisionReason ? ` ${input.decisionReason}.` : ""} ${idNote}`.trim()))}
${p("font-size:12px;line-height:1.5;color:#64748b;margin:0", `Community report <strong>${escapeHtml(input.report.title)}</strong>${author} · reads only${perms}`)}
</td></tr></table>`;
}
