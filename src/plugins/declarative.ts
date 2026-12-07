import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ReportPlugin } from "@/services/reports/types";
import { buildReportRuntime, type ReportPipeline } from "./yaml-reports";
import { PLUGIN_API_VERSION } from "./sdk";
import { isAllowedReadOnlyPermission, pluginManifestSchema } from "./security";

const declarativeQuerySchema = z.object({
  endpoint: z
    .string()
    .min(2)
    .max(500)
    .refine((v) => v.startsWith("/"), "Endpoint must be a relative Graph path starting with '/'")
    .refine((v) => !v.includes("://") && !v.includes(".."), "External URLs and '..' traversal are forbidden"),
  mode: z.enum(["json", "csv"]).default("json"),
  rowLimit: z.number().int().min(1).max(50).default(50),
  columns: z.array(z.string().min(1).max(64)).min(1).max(10),
  filterEquals: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  rowKeyColumn: z.string().min(1).max(64).optional(),
});

/**
 * Inline contract fixture for a declarative plugin (parity with built-in
 * `fixtures.json`). Used only by `plugin:validate` and the contract tests —
 * never by the runtime executor.
 */
export const declarativeFixtureSchema = z.object({
  params: z.record(z.string(), z.unknown()).optional(),
  rows: z.array(z.record(z.string(), z.unknown())).max(500).optional(),
  csvRows: z.array(z.record(z.string(), z.string())).max(500).optional(),
});

export const declarativePluginSchema = pluginManifestSchema.extend({
  query: declarativeQuerySchema,
  fixtures: declarativeFixtureSchema.optional(),
});

export type DeclarativePluginSpec = z.infer<typeof declarativePluginSchema>;

/** A successfully loaded declarative plugin with its validated manifest and source file. */
export interface DeclarativePluginEntry {
  plugin: ReportPlugin<Record<string, unknown>>;
  spec: DeclarativePluginSpec;
  file: string;
}

export interface QuarantinedPlugin {
  id: string;
  file?: string;
  errors: string[];
}

function parseYamlOrJson(raw: string, ext: ".json" | ".yaml" | ".yml"): unknown {
  if (ext === ".json") return JSON.parse(raw);
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/**
 * The same steps a built-in YAML report runs, from the shared tools: the
 * request as written, `filterEquals` as equals tests, up to `rowLimit` rows
 * with "—" for empty cells.
 */
export function declarativePipeline(spec: DeclarativePluginSpec): ReportPipeline {
  const { query } = spec;
  return {
    graph: { api: "v1.0", format: query.mode, path: query.endpoint },
    where: Object.entries(query.filterEquals ?? {}).map(([field, equals]) => ({ field, equals })),
    count: "matched",
    stats: {
      totalRecords: { count: "input" },
      matchedRecords: { count: "matched" },
      columns: { value: query.columns.join(", ") },
    } as ReportPipeline["stats"],
    display: { from: "matched", limit: query.rowLimit ?? 50 },
    columns: query.columns.map((c) => ({ key: c, field: c, default: "—" })) as ReportPipeline["columns"],
    ...(query.rowKeyColumn ? { rowKey: `{{${query.rowKeyColumn}}}` } : {}),
  };
}

/** Compile a validated declarative JSON/YAML plugin into a sandboxed `ReportPlugin`. */
export function buildDeclarativePlugin(spec: DeclarativePluginSpec): ReportPlugin<Record<string, unknown>> {
  const { query } = spec;
  return {
    apiVersion: PLUGIN_API_VERSION,
    id: spec.id,
    version: spec.version,
    name: spec.name,
    category: spec.category,
    description: spec.description,
    requiredPermissions: Object.freeze([...spec.requiredPermissions]) as string[],
    baselineSupport: spec.baselineSupport,
    maturity: spec.maturity,
    tags: spec.tags ? (Object.freeze([...spec.tags]) as string[]) : undefined,
    recommendedSchedule: spec.recommendedSchedule,
    recommendedGroup: spec.recommendedGroup,
    usageConcealmentNote: spec.usageConcealmentNote,
    source: "declarative",
    service: spec.service ?? "Microsoft Graph",
    icon: spec.icon ?? "graph",
    dataSource: spec.dataSource ?? (query.mode === "csv" ? "usage-csv" : "graph-v1"),
    metrics: spec.metrics ? (Object.freeze([...spec.metrics]) as string[]) : undefined,
    author: spec.author ?? "Custom Plugin",
    ...buildReportRuntime(declarativePipeline(spec)),
  };
}

/**
 * Safely load optional runtime declarative plugins (`*.json`, `*.yaml`, `*.yml`)
 * from `ARGUS_PLUGINS_DIR` (defaults to `./data/plugins`). Zero code execution:
 * plugins only declare read-only Graph paths, permissions, and columns. Invalid
 * or over-privileged manifests are quarantined cleanly without breaking boot.
 */
export function loadDeclarativePlugins(dirOverride?: string): {
  plugins: ReportPlugin<Record<string, unknown>>[];
  entries: DeclarativePluginEntry[];
  quarantined: QuarantinedPlugin[];
} {
  const dir = dirOverride ?? process.env.ARGUS_PLUGINS_DIR ?? join(process.cwd(), "data", "plugins");
  if (!existsSync(dir)) return { plugins: [], entries: [], quarantined: [] };

  const plugins: ReportPlugin<Record<string, unknown>>[] = [];
  const entries: DeclarativePluginEntry[] = [];
  const quarantined: QuarantinedPlugin[] = [];

  for (const entry of readdirSync(dir).sort()) {
    const lower = entry.toLowerCase();
    const ext = lower.endsWith(".json")
      ? ".json"
      : lower.endsWith(".yaml")
        ? ".yaml"
        : lower.endsWith(".yml")
          ? ".yml"
          : null;
    if (!ext) continue;

    const fullPath = join(dir, entry);
    try {
      const raw = readFileSync(fullPath, "utf8");
      const rawObj = parseYamlOrJson(raw, ext);
      const parsed = declarativePluginSchema.safeParse(rawObj);
      if (!parsed.success) {
        quarantined.push({
          id: entry,
          file: fullPath,
          errors: parsed.error.issues.map((i) => `${i.path.join(".") || "manifest"}: ${i.message}`),
        });
        continue;
      }

      const scopeErrors = parsed.data.requiredPermissions
        .filter((s) => !isAllowedReadOnlyPermission(s, parsed.data.id))
        .map((s) => `Forbidden or non-read-only Graph scope "${s}"`);

      if (scopeErrors.length > 0) {
        quarantined.push({ id: parsed.data.id, file: fullPath, errors: scopeErrors });
        continue;
      }

      const plugin = buildDeclarativePlugin(parsed.data);
      plugins.push(plugin);
      entries.push({ plugin, spec: parsed.data, file: fullPath });
    } catch (err) {
      quarantined.push({
        id: entry,
        file: fullPath,
        errors: [err instanceof Error ? err.message : String(err)],
      });
    }
  }

  return { plugins, entries, quarantined };
}
