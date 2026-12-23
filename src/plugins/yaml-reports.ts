import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { GraphPage } from "@/services/graph/client";
import type { PluginIconKey, ReportPlugin, ReportSummary } from "@/services/reports/types";
import { PLUGIN_API_VERSION } from "./sdk";
import type { QuarantinedPlugin } from "./declarative";
import {
  buildGraphPath,
  buildGraphPathFromParams,
  buildRow,
  columnSchema,
  computeStats,
  computeValue,
  conditionSchema,
  deriveFields,
  explainCondition,
  FIELD_PATH_RE,
  getField,
  graphFromParamsSchema,
  graphQuerySchema,
  groupBySchema,
  groupRows,
  matchesAll,
  renderTemplate,
  sortRows,
  sortSchema,
  statSchema,
  unnestRows,
  unnestSchema,
  unpivotRows,
  unpivotSchema,
  type Row,
  type ValueEnv,
} from "./tools";

/**
 * Built-in reports written in YAML (`reports/<id>.yaml`).
 *
 * The same idea as community reports, with the full set of shared tools. A
 * YAML report only wires tools together and never runs code of its own:
 *
 *   fetch:      graph (or graphFromParams) → join → lookups + enrich → readEach
 *   summarize:  unpivot → keep → unnest → derive → where (matched)
 *               → stats (variables) → display (prefer, groupBy, sort, limit) → columns
 */

export const BUILTIN_REPORTS_DIR = join(process.cwd(), "reports");

const ICONS = ["entra", "defender", "conditional-access", "purview", "intune", "exchange", "teams", "sharepoint", "onedrive", "licenses", "credentials", "groups", "graph"] as const;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const columns = z.array(columnSchema).min(1).max(16);

const paramSchema = z
  .object({
    type: z.enum(["number", "string"]),
    default: z.union([z.number(), z.string()]).optional(),
    /** number: values that are not > 0 fall back to the default. */
    positive: z.literal(true).optional(),
  })
  .strict();

const joinSchema = z
  .object({
    graph: graphQuerySchema,
    /** Match keys, tried in order; a row matches on the first non-empty key found on the other side. */
    on: z.array(z.object({ left: z.string().regex(FIELD_PATH_RE), right: z.string().regex(FIELD_PATH_RE) }).strict()).min(1).max(3),
    ignoreCase: z.literal(true).optional(),
    /** The matched row is visible to `set` under this key (and dropped afterwards). */
    as: z.string().regex(NAME).default("other"),
    /** Fields added to every row (from the row and its match). */
    set: columns,
    /** Rows of the joined request that matched nothing and pass `where`, appended as new rows built by `set`. */
    appendUnmatched: z.object({ where: z.array(conditionSchema).max(6).optional(), set: columns }).strict().optional(),
    /**
     * A failed context read leaves every row unmatched (so `set` fields fall back to their
     * defaults, e.g. "unknown") and marks the result incomplete, instead of failing the run.
     * For reports whose join is enrichment context around primary evidence — never for joins
     * that decide whether a row is in scope.
     */
    optional: z.literal(true).optional(),
  })
  .strict();

/**
 * One more Graph list read per row (e.g. a user's authentication methods), after `enrich`.
 * `{{field}}` tokens in `path` are URL-encoded; a row without the value is not read. A failed read
 * keeps the row with an empty list, the error text in `<as>Error` and Graph's HTTP status in
 * `<as>ErrorCode`, so the row can show as "not checked", never as clean. Rows past `max` are not
 * read. Any of these marks the result incomplete (see `isIncomplete`). Rows whose path comes out
 * the same share one request.
 */
const readEachSchema = z
  .object({
    path: z.string().regex(/^\/[^?#]*$/).min(2).max(300),
    as: z.string().regex(NAME),
    /** Only rows passing these tests are read. */
    when: z.array(conditionSchema).max(6).optional(),
    /** Copy each item's `@odata.type` (without `#microsoft.graph.`) to this field: field paths can't read `@odata.type`. */
    typeAs: z.string().regex(NAME).optional(),
    max: z.number().int().min(1).max(20000).default(5000),
  })
  .strict();

/**
 * A second list appended to the main rows before join/enrich (e.g. the
 * SharePoint sites CSV behind the M365 groups CSV). Each appended row is
 * mapped through `set` (so it can carry a discriminator like kind=Site)
 * and kept when it passes `where`. A failed read fails the run — appended
 * rows are never silently dropped. Consolidated reports use this so one
 * job covers both variants while legacy report IDs stay resolvable.
 */
const appendSchema = z
  .object({
    graph: graphQuerySchema,
    set: columns,
    where: z.array(conditionSchema).max(6).optional(),
  })
  .strict();

/** Per-row reads run a few at a time: enough to finish, few enough to stay under Graph's throttling. */
const READ_EACH_CONCURRENCY = 4;

/**
 * Results that could not check everything: a per-row read failed or was skipped, or Graph stopped a
 * list at Argus's page limit in a report that reads per row. Row history must not compare them.
 */
const INCOMPLETE = new WeakSet<object>();
export function isIncomplete(rows: unknown): boolean {
  return typeof rows === "object" && rows !== null && INCOMPLETE.has(rows);
}

/** Every per-row read that was not made or failed, by reason: the full list, which the 50-row table can't hold. */
const NOT_READ = new WeakMap<object, Map<string, string[]>>();
export function notReadByReason(rows: unknown): Array<{ reason: string; paths: string[] }> {
  const m = typeof rows === "object" && rows !== null ? NOT_READ.get(rows) : undefined;
  return m ? [...m].map(([reason, paths]) => ({ reason, paths })) : [];
}

export const yamlReportSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,48}$/),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/),
    title: z.string().min(2).max(80),
    summary: z.string().min(10).max(600),
    category: z.enum(["identity", "security", "infrastructure", "custom"]),
    service: z.string().min(2).max(60),
    icon: z.enum(ICONS),
    dataSource: z.enum(["graph-v1", "graph-beta", "usage-csv"]).optional(),
    metrics: z.array(z.string().min(1)).min(1).max(6),
    permissions: z.array(z.string().min(1)).min(1).max(6),
    schedule: z.enum(["hourly", "daily", "weekly"]),
    group: z.string().min(1).max(80).optional(),
    /** Headline number for the dashboard trend: a stat name, or "count". */
    kpi: z
      .object({
        metric: z.string().regex(NAME),
        label: z.string().min(2).max(60),
        unit: z.literal("%").optional(),
        good: z.enum(["up", "down"]),
      })
      .strict()
      .optional(),
    tags: z.array(z.string().min(1).max(32)).max(8).optional(),
    maturity: z.enum(["stable", "preview"]).optional(),
    baselineSupport: z.boolean().default(true),
    concealmentNote: z.boolean().optional(),
    /** Licences or services the tenant needs for this to return data (e.g. "Microsoft Entra ID P1"). */
    prerequisites: z.array(z.string().min(2).max(120)).max(6).optional(),
    author: z.string().default("Argus Official"),

    /** Job parameters the report reads (Advanced settings on the job). */
    params: z.record(z.string().regex(NAME), paramSchema).optional(),
    graph: graphQuerySchema.optional(),
    graphFromParams: graphFromParamsSchema.optional(),
    append: appendSchema.optional(),
    join: joinSchema.optional(),
    /** Extra requests turned into tables keyed by a field, for `lookup` values in `enrich`. */
    lookups: z.record(z.string().regex(NAME), z.object({ graph: graphQuerySchema, key: z.string().regex(FIELD_PATH_RE) }).strict()).optional(),
    /** Fields added to every fetched row (can read `lookups` and `params`). */
    enrich: columns.optional(),
    readEach: readEachSchema.optional(),
    /** Fixed tables for `lookup` values, e.g. error code → text. */
    tables: z.record(z.string().regex(NAME), z.record(z.string(), z.unknown())).optional(),

    unpivot: unpivotSchema.optional(),
    /** Rows to keep at all (the rest are ignored, also by stats over `all`). */
    keep: z.array(conditionSchema).max(6).optional(),
    unnest: unnestSchema.optional(),
    /** Fields computed on every row before `where`. */
    derive: columns.optional(),
    where: z.array(conditionSchema).max(8).optional(),
    /** The report's main number: `matched` rows (default), `all` rows, or a stat name. */
    count: z.string().default("matched"),
    stats: z.record(z.string().regex(NAME), statSchema).default({}),
    display: z
      .object({
        from: z.enum(["matched", "all"]).default("matched"),
        /** Show only rows passing these tests, unless none do. */
        prefer: z.array(conditionSchema).max(4).optional(),
        groupBy: groupBySchema.optional(),
        sort: sortSchema.optional(),
        limit: z.number().int().min(1).max(50).default(50),
      })
      .strict()
      .default({ from: "matched", limit: 50 }),
    /** The table, or `{ auto: N }`: the first N fields of the first row as they are. */
    columns: z.union([columns, z.object({ auto: z.number().int().min(1).max(12) }).strict()]),
    /** Template over the output row, e.g. "{{user}}|{{app}}". */
    rowKey: z.string().min(3).max(200).optional(),
    /** Sample data for the contract test: JSON rows (`value`) or CSV rows, and job params. */
    fixture: z
      .object({
        params: z.record(z.string(), z.unknown()).optional(),
        value: z.array(z.record(z.string(), z.unknown())).min(1).max(200).optional(),
        csvRows: z.array(z.record(z.string(), z.string())).min(1).max(200).optional(),
      })
      .strict()
      .refine((f) => Boolean(f.value) !== Boolean(f.csvRows), "fixture needs exactly one of value or csvRows"),
  })
  .strict()
  .superRefine((spec, ctx) => {
    if (Boolean(spec.graph) === Boolean(spec.graphFromParams)) {
      ctx.addIssue({ code: "custom", path: ["graph"], message: "a report needs exactly one of graph or graphFromParams" });
    }
    if (Array.isArray(spec.columns)) {
      const keys = spec.columns.map((c) => c.key);
      if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["columns"], message: "column keys must be unique" });
    }
    if (!["matched", "all"].includes(spec.count) && !(spec.count in spec.stats)) {
      ctx.addIssue({ code: "custom", path: ["count"], message: "count must be matched, all, or the name of a stat" });
    }
  });

export type YamlReportSpec = z.infer<typeof yamlReportSchema>;

export interface YamlReportEntry {
  plugin: ReportPlugin<Row>;
  spec: YamlReportSpec;
  file: string;
}

function resolveParams(defs: YamlReportSpec["params"], raw: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(raw ?? {}) };
  for (const [name, p] of Object.entries(defs ?? {})) {
    const v = raw?.[name];
    if (p.type === "number") {
      const n = Number(v);
      const ok = v !== undefined && v !== null && v !== "" && Number.isFinite(n) && (!p.positive || n > 0);
      out[name] = ok ? n : p.default;
    } else {
      out[name] = typeof v === "string" && v ? v : p.default;
    }
  }
  return out;
}

function keyText(v: unknown, ignoreCase?: true): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return ignoreCase ? s.toLowerCase() : s;
}

/** Join the main rows with a second request (see `join` in the schema). */
function joinRows(left: Row[], right: Row[], spec: z.infer<typeof joinSchema>, env: ValueEnv): Row[] {
  const indexes = spec.on.map((on) => {
    const m = new Map<string, Row>();
    for (const r of right) {
      const k = keyText(getField(r, on.right), spec.ignoreCase);
      if (k) m.set(k, r); // later rows win, like a Map built from the list
    }
    return m;
  });
  const seen = spec.on.map(() => new Set<string>());
  const joined = left.map((row) => {
    let match: Row | undefined;
    spec.on.forEach((on, i) => {
      const k = keyText(getField(row, on.left), spec.ignoreCase);
      if (!k) return;
      seen[i].add(k);
      if (!match) match = indexes[i].get(k);
    });
    const withMatch = { ...row, [spec.as]: match };
    const next = deriveFields(spec.set, withMatch, env);
    delete next[spec.as];
    return next;
  });
  if (!spec.appendUnmatched) return joined;
  const extra = right
    .filter((r) => spec.on.every((on, i) => !seen[i].has(keyText(getField(r, on.right), spec.ignoreCase))))
    .filter((r) => matchesAll(r, spec.appendUnmatched!.where, env.now))
    .map((r) => {
      // Every field is computed from the unmatched row itself (earlier ones are `@key`).
      const out: Row = {};
      for (const c of spec.appendUnmatched!.set) out[c.key] = computeValue(c, r, out, env);
      return out;
    });
  return [...joined, ...extra];
}

function autoRow(row: Row, keys: string[]): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const k of keys) {
    const v = row[k];
    out[k] = (typeof v === "object" ? JSON.stringify(v) : v) as string | number;
  }
  return out;
}

/**
 * The steps every report runs, whatever format it was written in: built-in
 * `reports/`, community reports and `data/plugins` files all compile into this.
 */
export type ReportPipeline = Pick<YamlReportSpec, "count" | "stats" | "display" | "columns"> &
  Partial<
    Pick<
      YamlReportSpec,
      "params" | "graph" | "graphFromParams" | "append" | "join" | "lookups" | "enrich" | "readEach" | "tables" | "unpivot" | "keep" | "unnest" | "derive" | "where" | "rowKey"
    >
  >;

type ReportRuntime = Pick<ReportPlugin<Row>, "fetch" | "summarize" | "rowKey">;

/** fetch / summarize / rowKey for a pipeline, built only from the shared tools. `now` is injectable for tests. */
export function buildReportRuntime(
  spec: ReportPipeline,
  opts: { graphKeyOrder?: string[]; keyOrders?: Record<string, string[]>; now?: () => Date } = {},
): ReportRuntime {
  const now = opts.now ?? (() => new Date());
  const tables = spec.tables ?? {};
  const csv = spec.graph?.format === "csv";
  return {
    async fetch(transport, rawParams) {
      const at = now();
      const params = resolveParams(spec.params, rawParams);
      const env: ValueEnv = { now: at, params, tables: { ...tables } };
      // Graph stopped some list at the page limit (only acted on by reports that read per row).
      let cut = false;
      const get = async (q: z.infer<typeof graphQuerySchema>, order?: string[]) => {
        const page = await transport.get<Row>(buildGraphPath(q, at, order));
        if (page.truncated) cut = true;
        return page.value;
      };
      let main: Promise<Row[]>;
      if (spec.graphFromParams) {
        main = transport.get<Row>(buildGraphPathFromParams(spec.graphFromParams, params)).then((p) => {
          if (p.truncated) cut = true;
          return p.value;
        });
      } else if (csv) {
        if (!transport.getCsv) throw new Error("This report requires CSV transport, which is unavailable.");
        main = transport.getCsv(buildGraphPath(spec.graph!, at, opts.graphKeyOrder)).then((r) => r.rows as Row[]);
      } else {
        main = get(spec.graph!, opts.graphKeyOrder);
      }
      const order = opts.keyOrders ?? {};
      let joinFailed = false;
      const joined = spec.join
        ? get(spec.join.graph, order.join).catch((err) => {
            if (!spec.join!.optional) throw err;
            joinFailed = true;
            return [] as Row[];
          })
        : Promise.resolve([] as Row[]);
      const lookupNames = Object.keys(spec.lookups ?? {});
      const lookupRows = Promise.all(lookupNames.map((n) => get(spec.lookups![n].graph, order[`lookups.${n}`])));
      const [rows, other, looked] = await Promise.all([main, joined, lookupRows]);
      lookupNames.forEach((n, i) => {
        const table: Record<string, unknown> = {};
        for (const r of looked[i]) {
          const k = getField(r, spec.lookups![n].key);
          if (k !== undefined && k !== null) table[String(k)] = r;
        }
        env.tables![n] = table;
      });
      let out = spec.join ? joinRows(rows, other, spec.join, env) : rows;
      if (spec.append) {
        const aq = spec.append.graph;
        const aRows =
          aq.format === "csv"
            ? ((await transport.getCsv!(buildGraphPath(aq, at, order.append))).rows as Row[])
            : await get(aq, order.append);
        const appended = aRows
          .map((r) => deriveFields(spec.append!.set, r, env))
          .filter((r) => matchesAll(r, spec.append!.where, at));
        out = [...out, ...appended];
      }
      if (spec.enrich) out = out.map((r) => deriveFields(spec.enrich, r, env));
      if (spec.readEach) {
        const rd = spec.readEach;
        let incomplete = cut;
        const targets = out.map((_r, i) => i).filter((i) => matchesAll(out[i], rd.when, at));
        const notRead = new Map<string, string[]>();
        const fail = (i: number, message: string, code = "", path?: string) => {
          incomplete = true;
          out[i] = { ...out[i], [rd.as]: [], [`${rd.as}Error`]: message, [`${rd.as}ErrorCode`]: code };
          const reason = code ? `${message} (${code})` : message;
          notRead.set(reason, [...(notRead.get(reason) ?? []), path ?? renderTemplate(rd.path, out[i])]);
        };
        // Rows that ask for the same path (e.g. several detections of one app) share one read.
        const pages = new Map<string, Promise<GraphPage<Row>>>();
        const readOne = async (i: number) => {
          let empty = false;
          const path = rd.path.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (_m, name: string) => {
            const v = getField(out[i], name);
            if (v === undefined || v === null || String(v).trim() === "") empty = true;
            return encodeURIComponent(String(v ?? ""));
          });
          if (empty) return fail(i, "Not read: the row has no value for the request path");
          try {
            if (!pages.has(path)) pages.set(path, transport.get<Row>(path));
            const page = await pages.get(path)!;
            if (page.truncated) return fail(i, "Not read: Graph returned more items than Argus reads in one run", "", path);
            const items = rd.typeAs
              ? page.value.map((item) => {
                  const t = item["@odata.type"];
                  return { ...item, [rd.typeAs!]: typeof t === "string" ? t.replace(/^#microsoft\.graph\./, "") : null };
                })
              : page.value;
            out[i] = { ...out[i], [rd.as]: items };
          } catch (err) {
            const status = (err as { graphStatus?: number })?.graphStatus;
            fail(i, err instanceof Error ? err.message : String(err), status ? String(status) : "", path);
          }
        };
        const toRead = targets.slice(0, rd.max);
        for (let n = 0; n < toRead.length; n += READ_EACH_CONCURRENCY) {
          await Promise.all(toRead.slice(n, n + READ_EACH_CONCURRENCY).map(readOne));
        }
        for (const i of targets.slice(rd.max)) fail(i, `Not read: more than ${rd.max} rows to read in one run`);
        if (incomplete) INCOMPLETE.add(out);
        if (notRead.size) NOT_READ.set(out, notRead);
      }
      if (joinFailed) INCOMPLETE.add(out);
      return out;
    },
    summarize(input): ReportSummary {
      const at = now();
      const env: ValueEnv = { now: at, tables };
      const rows = prepareRows(spec, input, env);
      const matched = rows.filter((r) => matchesAll(r, spec.where, at));
      const variables = computeStats(spec.stats, { all: rows, matched, input }, [], at);
      // A count variable holding a non-numeric marker (e.g. "unavailable" when no evidence
      // arrived) counts as 0 rows rather than NaN; the variable itself stays honest.
      const countRaw = Number(variables[spec.count] ?? 0);
      const count = spec.count === "matched" ? matched.length : spec.count === "all" ? rows.length : Number.isFinite(countRaw) ? countRaw : 0;
      let shown = spec.display.from === "all" ? rows : matched;
      if (spec.display.prefer) {
        const preferred = shown.filter((r) => matchesAll(r, spec.display.prefer, at));
        if (preferred.length > 0) shown = preferred;
      }
      if (spec.display.groupBy) shown = groupRows(shown, spec.display.groupBy);
      if (spec.display.sort) shown = sortRows(shown, spec.display.sort);
      const cols = spec.columns;
      const table = Array.isArray(cols)
        ? shown.map((r) => buildRow(cols, r, env))
        : shown.map((r) => autoRow(r, input[0] ? Object.keys(input[0]).slice(0, cols.auto) : []));
      const { limit } = spec.display;
      return { count, variables, ...(table.length > limit ? { rows: table.slice(0, limit), allRows: table } : { rows: table }) };
    },
    ...(spec.rowKey ? { rowKey: (row: Record<string, string | number>) => renderTemplate(spec.rowKey!, row) } : {}),
  };
}

/** The rows `where` sees: the fetched rows after unpivot, keep, unnest and derive. */
function prepareRows(spec: ReportPipeline, input: Row[], env: ValueEnv): Row[] {
  let rows = spec.unpivot ? unpivotRows(input, spec.unpivot) : input;
  if (spec.keep) rows = rows.filter((r) => matchesAll(r, spec.keep, env.now));
  if (spec.unnest) rows = unnestRows(rows, spec.unnest);
  if (spec.derive) rows = rows.map((r) => deriveFields(spec.derive, r, env));
  return rows;
}

export interface ExplainedRow {
  row: Row;
  status: "included" | "excluded" | "uncertain";
  /** Plain words: why it is in, or the first test that left it out, or which values are missing. */
  reason: string;
  /** Fields with no value, when `uncertain`. */
  missing: string[];
}

/**
 * Explain every row against the report's `where` tests, with the same steps
 * `summarize` runs first. A row is included when every test passes; excluded
 * with the first test that clearly fails; uncertain when nothing clearly fails
 * but a test needs a value the row doesn't have (a real run leaves those rows
 * out without saying so). Included always equals what a real run matches.
 *
 * Pass the report's own `summarize(input)` as `summary` to check that: when
 * the report counts matched rows, a different count throws instead of
 * showing an explanation that disagrees with a real run.
 */
export function explainRows(
  spec: ReportPipeline,
  input: Row[],
  opts: { now?: Date; summary?: ReportSummary } = {},
): ExplainedRow[] {
  const at = opts.now ?? new Date();
  const rows = prepareRows(spec, input, { now: at, tables: spec.tables ?? {} });
  const explained = rows.map((row): ExplainedRow => {
    const tests = (spec.where ?? []).map((c) => explainCondition(row, c, at));
    const failed = tests.find((t) => t.result === "fail");
    if (failed) return { row, status: "excluded", reason: failed.reason, missing: [] };
    const unsure = tests.filter((t) => t.result === "uncertain");
    if (unsure.length > 0) {
      const missing = [...new Set(unsure.flatMap((t) => t.missing))];
      return { row, status: "uncertain", reason: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing`, missing };
    }
    return { row, status: "included", reason: tests.map((t) => t.reason).join("; ") || "No tests: every row is included", missing: [] };
  });
  const included = explained.filter((r) => r.status === "included").length;
  if (opts.summary && (spec.count ?? "matched") === "matched" && opts.summary.count !== included) {
    throw new Error(`Row explanations disagree with the report: ${included} included, but the report counts ${opts.summary.count}`);
  }
  return explained;
}

/** Compile a validated spec into a normal catalog report. `now` is injectable for tests. */
export function buildYamlReport(
  spec: YamlReportSpec,
  opts: { graphKeyOrder?: string[]; keyOrders?: Record<string, string[]>; now?: () => Date } = {},
): ReportPlugin<Row> {
  const csv = spec.graph?.format === "csv";
  return {
    apiVersion: PLUGIN_API_VERSION,
    id: spec.id,
    version: spec.version,
    name: spec.title,
    category: spec.category,
    description: spec.summary,
    requiredPermissions: Object.freeze([...spec.permissions]) as string[],
    baselineSupport: spec.baselineSupport,
    ...(spec.maturity ? { maturity: spec.maturity } : {}),
    ...(spec.tags ? { tags: Object.freeze([...spec.tags]) as string[] } : {}),
    recommendedSchedule: spec.schedule,
    ...(spec.kpi ? { kpi: { ...spec.kpi } } : {}),
    ...(spec.concealmentNote ? { usageConcealmentNote: true } : {}),
    ...(spec.prerequisites ? { prerequisites: Object.freeze([...spec.prerequisites]) as string[] } : {}),
    source: "builtin",
    service: spec.service,
    icon: spec.icon as PluginIconKey,
    dataSource: spec.dataSource ?? (csv ? "usage-csv" : spec.graph?.api === "beta" ? "graph-beta" : "graph-v1"),
    metrics: Object.freeze([...spec.metrics]) as string[],
    author: spec.author,
    ...buildReportRuntime(spec, opts),
  };
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/** Load every `reports/*.yaml`. Invalid files are quarantined (and fail `plugin:validate`). */
export function loadYamlReports(dirOverride?: string, opts: { now?: () => Date } = {}): {
  entries: YamlReportEntry[];
  quarantined: QuarantinedPlugin[];
} {
  const dir = dirOverride ?? process.env.ARGUS_BUILTIN_REPORTS_DIR ?? BUILTIN_REPORTS_DIR;
  if (!existsSync(dir)) {
    // A test may point at a folder that isn't there; the built-in folder must exist.
    if (dirOverride !== undefined) return { entries: [], quarantined: [] };
    console.error(`[argus] built-in reports folder not found: ${dir} (set ARGUS_BUILTIN_REPORTS_DIR or start Argus from its install folder)`);
    return { entries: [], quarantined: [{ id: "reports", file: dir, errors: [`built-in reports folder not found: ${dir}`] }] };
  }
  const entries: YamlReportEntry[] = [];
  const quarantined: QuarantinedPlugin[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const file = join(dir, name);
    const stem = name.replace(/\.ya?ml$/i, "");
    try {
      const raw = parseYaml(readFileSync(file, "utf8"));
      const parsed = yamlReportSchema.safeParse(raw);
      if (!parsed.success) {
        quarantined.push({ id: stem, file, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`) });
        continue;
      }
      if (parsed.data.id !== stem) {
        quarantined.push({ id: stem, file, errors: [`file name must be ${parsed.data.id}.yaml (matches id)`] });
        continue;
      }
      // Query options are emitted in the order written, so requests stay byte-identical.
      const r = raw as { graph?: object; append?: { graph?: object }; join?: { graph?: object }; lookups?: Record<string, { graph?: object }> };
      const graphKeyOrder = Object.keys(r.graph ?? {});
      const keyOrders: Record<string, string[]> = { join: Object.keys(r.join?.graph ?? {}), append: Object.keys(r.append?.graph ?? {}) };
      for (const [n, l] of Object.entries(r.lookups ?? {})) keyOrders[`lookups.${n}`] = Object.keys(l?.graph ?? {});
      entries.push({ plugin: buildYamlReport(parsed.data, { graphKeyOrder, keyOrders, now: opts.now }), spec: parsed.data, file });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
