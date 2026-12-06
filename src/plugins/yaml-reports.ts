import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { PluginIconKey, ReportPlugin, ReportSummary } from "@/services/reports/types";
import { PLUGIN_API_VERSION } from "./sdk";
import type { QuarantinedPlugin } from "./declarative";
import {
  buildGraphPath,
  buildRow,
  columnSchema,
  computeStats,
  conditionSchema,
  graphQuerySchema,
  matchesAll,
  renderTemplate,
  statSchema,
  type Row,
} from "./tools";

/**
 * Built-in reports written in YAML (`reports/<id>.yaml`).
 *
 * The same idea as community reports, with the full set of shared tools
 * (stats, cases, lists, templates). A YAML report only wires tools together:
 * one Graph GET, `where` tests, template variables (`stats`), the table
 * (`display` + `columns`) and a row key. It never runs code of its own.
 */

export const BUILTIN_REPORTS_DIR = join(process.cwd(), "reports");

const ICONS = ["entra", "defender", "conditional-access", "purview", "intune", "exchange", "teams", "sharepoint", "onedrive", "licenses", "credentials", "groups", "graph"] as const;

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
    tags: z.array(z.string().min(1).max(32)).max(8).optional(),
    maturity: z.enum(["stable", "preview"]).optional(),
    baselineSupport: z.boolean().default(true),
    concealmentNote: z.boolean().optional(),
    author: z.string().default("Argus Official"),

    graph: graphQuerySchema,
    where: z.array(conditionSchema).max(8).optional(),
    /** The report's main number: `matched` rows (default), `all` rows, or a stat name. */
    count: z.string().default("matched"),
    stats: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), statSchema).default({}),
    display: z
      .object({
        from: z.enum(["matched", "all"]).default("matched"),
        /** Show only rows passing these tests, unless none do. */
        prefer: z.array(conditionSchema).max(4).optional(),
        limit: z.number().int().min(1).max(50).default(50),
      })
      .strict()
      .default({ from: "matched", limit: 50 }),
    columns: z.array(columnSchema).min(1).max(12),
    /** Template over the output row, e.g. "{{user}}|{{app}}". */
    rowKey: z.string().min(3).max(200).optional(),
    fixture: z.object({ value: z.array(z.record(z.string(), z.unknown())).min(1).max(200) }).strict(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const keys = spec.columns.map((c) => c.key);
    if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["columns"], message: "column keys must be unique" });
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

/** Compile a validated spec into a normal catalog report. `now` is injectable for tests. */
export function buildYamlReport(
  spec: YamlReportSpec,
  opts: { graphKeyOrder?: string[]; now?: () => Date } = {},
): ReportPlugin<Row> {
  const now = opts.now ?? (() => new Date());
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
    ...(spec.concealmentNote ? { usageConcealmentNote: true } : {}),
    source: "builtin",
    service: spec.service,
    icon: spec.icon as PluginIconKey,
    dataSource: spec.dataSource ?? (spec.graph.api === "beta" ? "graph-beta" : "graph-v1"),
    metrics: Object.freeze([...spec.metrics]) as string[],
    author: spec.author,
    async fetch(transport) {
      return (await transport.get<Row>(buildGraphPath(spec.graph, now(), opts.graphKeyOrder))).value;
    },
    summarize(rows): ReportSummary {
      const at = now();
      const matched = rows.filter((r) => matchesAll(r, spec.where, at));
      const variables = computeStats(spec.stats, rows, matched, at);
      const count = spec.count === "matched" ? matched.length : spec.count === "all" ? rows.length : Number(variables[spec.count] ?? 0);
      let shown = spec.display.from === "all" ? rows : matched;
      if (spec.display.prefer) {
        const preferred = shown.filter((r) => matchesAll(r, spec.display.prefer, at));
        if (preferred.length > 0) shown = preferred;
      }
      return {
        count,
        variables,
        rows: shown.slice(0, spec.display.limit).map((r) => buildRow(spec.columns, r, at)),
      };
    },
    ...(spec.rowKey ? { rowKey: (row: Record<string, string | number>) => renderTemplate(spec.rowKey!, row) } : {}),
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
  if (!existsSync(dir)) return { entries: [], quarantined: [] };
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
      const graphKeyOrder = Object.keys((raw as { graph?: object }).graph ?? {});
      entries.push({ plugin: buildYamlReport(parsed.data, { graphKeyOrder, now: opts.now }), spec: parsed.data, file });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
