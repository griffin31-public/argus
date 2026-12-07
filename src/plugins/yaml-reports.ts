import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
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
 *   fetch:      graph (or graphFromParams) → join → lookups + enrich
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
  })
  .strict();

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
    join: joinSchema.optional(),
    /** Extra requests turned into tables keyed by a field, for `lookup` values in `enrich`. */
    lookups: z.record(z.string().regex(NAME), z.object({ graph: graphQuerySchema, key: z.string().regex(FIELD_PATH_RE) }).strict()).optional(),
    /** Fields added to every fetched row (can read `lookups` and `params`). */
    enrich: columns.optional(),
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
      "params" | "graph" | "graphFromParams" | "join" | "lookups" | "enrich" | "tables" | "unpivot" | "keep" | "unnest" | "derive" | "where" | "rowKey"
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
      const get = async (q: z.infer<typeof graphQuerySchema>, order?: string[]) => (await transport.get<Row>(buildGraphPath(q, at, order))).value;
      let main: Promise<Row[]>;
      if (spec.graphFromParams) {
        main = transport.get<Row>(buildGraphPathFromParams(spec.graphFromParams, params)).then((p) => p.value);
      } else if (csv) {
        if (!transport.getCsv) throw new Error("This report requires CSV transport, which is unavailable.");
        main = transport.getCsv(buildGraphPath(spec.graph!, at, opts.graphKeyOrder)).then((r) => r.rows as Row[]);
      } else {
        main = get(spec.graph!, opts.graphKeyOrder);
      }
      const order = opts.keyOrders ?? {};
      const joined = spec.join ? get(spec.join.graph, order.join) : Promise.resolve([] as Row[]);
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
      if (spec.enrich) out = out.map((r) => deriveFields(spec.enrich, r, env));
      return out;
    },
    summarize(input): ReportSummary {
      const at = now();
      const env: ValueEnv = { now: at, tables };
      let rows = spec.unpivot ? unpivotRows(input, spec.unpivot) : input;
      if (spec.keep) rows = rows.filter((r) => matchesAll(r, spec.keep, at));
      if (spec.unnest) rows = unnestRows(rows, spec.unnest);
      if (spec.derive) rows = rows.map((r) => deriveFields(spec.derive, r, env));
      const matched = rows.filter((r) => matchesAll(r, spec.where, at));
      const variables = computeStats(spec.stats, { all: rows, matched, input }, [], at);
      const count = spec.count === "matched" ? matched.length : spec.count === "all" ? rows.length : Number(variables[spec.count] ?? 0);
      let shown = spec.display.from === "all" ? rows : matched;
      if (spec.display.prefer) {
        const preferred = shown.filter((r) => matchesAll(r, spec.display.prefer, at));
        if (preferred.length > 0) shown = preferred;
      }
      if (spec.display.groupBy) shown = groupRows(shown, spec.display.groupBy);
      if (spec.display.sort) shown = sortRows(shown, spec.display.sort);
      shown = shown.slice(0, spec.display.limit);
      const cols = spec.columns;
      const table = Array.isArray(cols)
        ? shown.map((r) => buildRow(cols, r, env))
        : shown.map((r) => autoRow(r, input[0] ? Object.keys(input[0]).slice(0, cols.auto) : []));
      return { count, variables, rows: table };
    },
    ...(spec.rowKey ? { rowKey: (row: Record<string, string | number>) => renderTemplate(spec.rowKey!, row) } : {}),
  };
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
    ...(spec.group ? { recommendedGroup: spec.group } : {}),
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
      const r = raw as { graph?: object; join?: { graph?: object }; lookups?: Record<string, { graph?: object }> };
      const graphKeyOrder = Object.keys(r.graph ?? {});
      const keyOrders: Record<string, string[]> = { join: Object.keys(r.join?.graph ?? {}) };
      for (const [n, l] of Object.entries(r.lookups ?? {})) keyOrders[`lookups.${n}`] = Object.keys(l?.graph ?? {});
      entries.push({ plugin: buildYamlReport(parsed.data, { graphKeyOrder, keyOrders, now: opts.now }), spec: parsed.data, file });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
