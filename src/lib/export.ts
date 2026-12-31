/**
 * Pure CSV/export helpers. RFC-4180-ish: quote cells containing a comma,
 * quote, CR or LF; double embedded quotes; join rows with CRLF.
 */

export function csvEscape(value: string | number | boolean | null | undefined): string {
  let s = value == null ? "" : String(value);
  // Report rows carry tenant text (display names, subjects). A text cell that starts like a
  // formula would run as one when the file is opened in Excel, so it gets a leading quote.
  if (typeof value === "string" && /^[=+\-@\t\r]/u.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  return rows.map((r) => r.map(csvEscape).join(",")).join("\r\n");
}

/** Minimal shape of an execution needed to build its export. */
export interface ExportableExecution {
  id: string;
  jobId: string;
  status: string;
  startedAt: string;
  endedAt?: string | null;
  recordsProcessed: number;
  graphApiLatencyMs: number;
  emailSent: boolean;
  suppressionReason?: string | null;
  errorMessage?: string | null;
  baselineSnapshot?: Record<string, number> | null;
}

/**
 * Build the rows for an execution CSV: a `key,value` summary of the run plus
 * every persisted baseline-snapshot metric (the structured data we store).
 */
export function executionCsvRows(e: ExportableExecution): (string | number | boolean)[][] {
  const rows: (string | number | boolean)[][] = [["key", "value"]];
  rows.push(["executionId", e.id]);
  rows.push(["jobId", e.jobId]);
  rows.push(["status", e.status]);
  rows.push(["startedAt", e.startedAt]);
  rows.push(["endedAt", e.endedAt ?? ""]);
  rows.push(["recordsProcessed", e.recordsProcessed]);
  rows.push(["graphApiLatencyMs", e.graphApiLatencyMs]);
  rows.push(["emailSent", e.emailSent]);
  if (e.suppressionReason) rows.push(["suppressionReason", e.suppressionReason]);
  if (e.errorMessage) rows.push(["errorMessage", e.errorMessage]);
  for (const [metric, value] of Object.entries(e.baselineSnapshot ?? {})) {
    rows.push([`metric:${metric}`, value]);
  }
  return rows;
}

export function executionToCsv(e: ExportableExecution): string {
  return toCsv(executionCsvRows(e));
}

/** The day of an instant in a time zone, as YYYY-MM-DD. A zone Intl doesn't know gives the UTC day. */
function dayInZone(iso: string, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return iso.slice(0, 10);
  }
}

/** The most bytes a job's name may take, so the whole file name stays under the usual limit of 255. */
const MAX_NAME_BYTES = 200;

/**
 * The file name of a downloaded run without its extension: `argus`, the job's name and the day it
 * ran, like `argus-Risky-users-2026-12-27`. Spaces and characters that Windows or macOS refuse
 * become `-`, one for each group of them.
 */
export function runFileName(jobName: string, startedAt: string, timeZone: string): string {
  const chars = Array.from(
    jobName
      .replace(/[\p{Zs}\t\r\n]/gu, "-")
      // Control and invisible characters, such as the ones that reverse the text after them.
      .replace(/\p{C}/gu, "")
      .replace(/[<>:"/\\|?*-]+/g, "-")
      .replace(/^[.-]+/, ""),
  );
  while (new TextEncoder().encode(chars.join("")).length > MAX_NAME_BYTES) chars.pop();
  return `argus-${chars.join("").replace(/-$/, "") || "run"}-${dayInZone(startedAt, timeZone)}`;
}

/**
 * A Content-Disposition header that downloads as `fileName`. A header holds only plain ASCII, so
 * browsers read the full name from `filename*` (RFC 6266), and older tools get `filename`.
 */
export function attachmentHeader(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\%]/gu, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** A report row as stored for a run (execution_rows.row_data). */
export type ReportRow = Record<string, string | number | boolean | null | undefined>;

/**
 * The rows a report found, as a table: one header line with every column in the order it
 * first appears, then one line per row. Columns a row doesn't have are left empty.
 */
export function reportRowsCsv(rows: ReportRow[]): string {
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return toCsv([cols, ...rows.map((r) => cols.map((c) => r[c]))]);
}
