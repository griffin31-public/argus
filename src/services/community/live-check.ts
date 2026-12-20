import type { GraphPage, GraphTransport } from "@/services/graph/client";
import { buildGraphRequest, buildCommunityPlugin, communityPipeline, columnKeys, type CommunityReportSpec } from "@/plugins/community";
import { buildRow, type ColumnSpec, type Row } from "@/plugins/tools";
import { explainRows, type ExplainedRow } from "@/plugins/yaml-reports";
import { renderReport, renderSubject } from "@/services/report-engine/default-template";
import { buildRenderInput, type RenderContext, type RenderFacts } from "@/services/report-engine/render-input";
import { evaluateCondition } from "@/services/report-engine/conditions";

/**
 * Live tenant check of a community report: fetch real Graph data with the
 * Reporting app, then say for every row whether the report would include it,
 * leave it out, or can't tell (a value it tests is missing), and why.
 *
 * It only reads. It stores no run, makes no job and sends no email: the email
 * a real run would send is rendered for the screen only.
 */

/** Rows returned to the screen; the counts always cover every row. */
export const LIVE_CHECK_ROW_LIMIT = 200;

export type LiveCheckStatus = ExplainedRow["status"];

export interface LiveCheckRow {
  status: LiveCheckStatus;
  reason: string;
  missing: string[];
  /** The report's own columns, as a real run would show them. */
  cells: Record<string, string | number>;
}

export interface LiveCheckResult {
  reportId: string;
  /** The Graph request the report made (relative, `/beta/` prefix for beta). */
  request: string;
  checkedAt: string;
  columns: string[];
  counts: { total: number; included: number; excluded: number; uncertain: number };
  /** Same number a real run would count and alert on. */
  reportCount: number;
  /** Graph had more pages than Argus reads in one run, so the counts are a lower bound. */
  truncated: boolean;
  /** Uncertain first, then included, then excluded; at most LIVE_CHECK_ROW_LIMIT. */
  rows: LiveCheckRow[];
  rowsShown: number;
  /** The email a real run would send now, rendered with the same template. Never sent. */
  email: { subject: string; html: string };
  /** Whether the report's default rule would send that email on a first run, and why. */
  rule: RuleResult;
  /** What to do about rows that can't be told; empty when there are none. */
  uncertainAdvice: string;
}

/**
 * Advice for rows a missing value leaves out: select the field when the report
 * doesn't read it, else say Graph returned nothing for it.
 */
export function uncertainAdvice(spec: CommunityReportSpec, rows: readonly { missing: string[] }[]): string {
  const missing = [...new Set(rows.flatMap((r) => r.missing))];
  if (missing.length === 0) return "";
  const selected = spec.graph.select;
  const notRead = selected ? missing.filter((f) => !selected.includes(f.split(".")[0])) : [];
  if (notRead.length) return `The report doesn't read ${notRead.join(", ")}: add ${notRead.length === 1 ? "it" : "them"} to graph.select.`;
  return `Graph returned no value for ${missing.join(", ")} on these rows. If that should count, test another field; if not, leaving them out is right.`;
}

export interface RuleResult {
  when: CommunityReportSpec["rule"]["when"];
  send: boolean;
  text: string;
}

/**
 * The report's default rule applied to this check as a first run (a draft has
 * no earlier run): the same decision the engine makes, in plain words.
 */
export function ruleResult(spec: CommunityReportSpec, count: number): RuleResult {
  const { when } = spec.rule;
  const threshold = spec.rule.threshold ?? 0;
  const { send } = evaluateCondition(when === "count_gt" ? { mode: "count_gt", threshold } : { mode: when }, {
    count,
    previousCount: null,
    isAnomaly: false,
    newItemCount: count,
  });
  const rows = `${count} row${count === 1 ? "" : "s"}`;
  const outcome = send ? "the email would go out" : "Argus would stay silent";
  const text =
    when === "always"
      ? `Sends after every run: ${outcome}.`
      : when === "count_gt"
        ? `Sends when there are more than ${threshold} rows. ${rows}: ${outcome}.`
        : when === "new_items"
          ? `Sends when there are new rows. On a first run every row is new. ${rows}: ${outcome}. Later runs send only for rows that weren't there before.`
          : `Sends when the count changes. A first run has nothing to compare with: ${outcome}. Later runs send only when the count differs from the last run.`;
  return { when, send, text };
}

/** Shown where a real run says why its rule sent the email. */
export const PREVIEW_REASON = "Preview only: nothing was sent";

const ORDER: Record<LiveCheckStatus, number> = { uncertain: 0, included: 1, excluded: 2 };

/** Explain rows that were already fetched. Pure, so tests can run it on a fixture. */
export function explainCommunityRows(
  spec: CommunityReportSpec,
  input: Row[],
  now: Date,
  context: RenderContext = { organizationName: "Your organization" },
): Omit<LiveCheckResult, "truncated"> {
  const pipeline = communityPipeline(spec);
  const plugin = buildCommunityPlugin(spec, { now: () => now });
  const summary = plugin.summarize(input);
  // Throws when an explanation would disagree with a real run.
  const explained = explainRows(pipeline, input, { now, summary });
  const cols = pipeline.columns as readonly ColumnSpec[];
  const counts = { total: explained.length, included: 0, excluded: 0, uncertain: 0 };
  for (const r of explained) counts[r.status] += 1;
  const rows = explained
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ORDER[a.r.status] - ORDER[b.r.status] || a.i - b.i)
    .slice(0, LIVE_CHECK_ROW_LIMIT)
    .map(({ r }) => ({ status: r.status, reason: r.reason, missing: r.missing, cells: buildRow(cols, r.row, now) }));
  return {
    reportId: spec.id,
    request: buildGraphRequest(spec, now),
    checkedAt: now.toISOString(),
    columns: columnKeys(spec),
    counts,
    reportCount: summary.count,
    rows,
    rowsShown: rows.length,
    email: previewEmail(plugin, summary, context),
    rule: ruleResult(spec, summary.count),
    uncertainAdvice: uncertainAdvice(spec, explained),
  };
}

function previewEmail(
  report: RenderFacts["report"],
  summary: ReturnType<ReturnType<typeof buildCommunityPlugin>["summarize"]>,
  context: RenderContext,
): LiveCheckResult["email"] {
  const input = buildRenderInput({
    report,
    summary,
    executionId: "preview",
    decisionReason: PREVIEW_REASON,
    incomplete: false,
    previousCount: null,
    context,
  });
  return { subject: renderSubject(input), html: renderReport(input) };
}

/** Fetch with `transport` (the live Reporting app in production) and explain every row. */
export async function runLiveCheck(
  spec: CommunityReportSpec,
  transport: GraphTransport,
  opts: { now?: Date; timeoutMs?: number; context?: RenderContext } = {},
): Promise<LiveCheckResult> {
  const now = opts.now ?? new Date();
  let truncated = false;
  const watched: GraphTransport = {
    ...transport,
    async get<T>(path: string): Promise<GraphPage<T>> {
      const page = await transport.get<T>(path);
      if (page.truncated) truncated = true;
      return page;
    },
  };
  const plugin = buildCommunityPlugin(spec, { now: () => now });
  const timeoutMs = opts.timeoutMs ?? 25_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const input = (await Promise.race([
      plugin.fetch(watched, {}),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new LiveCheckTimeoutError(timeoutMs)), timeoutMs);
      }),
    ])) as Row[];
    return { ...explainCommunityRows(spec, input, now, opts.context), truncated };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class LiveCheckTimeoutError extends Error {
  constructor(ms: number) {
    super(`Microsoft Graph did not answer within ${Math.round(ms / 1000)}s. Try again, or narrow the report's filter.`);
    this.name = "LiveCheckTimeoutError";
  }
}
