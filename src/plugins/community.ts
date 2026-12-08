import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ConditionalRules } from "@/db/schema";
import type { PluginIconKey, ReportPlugin } from "@/services/reports/types";
import { PLUGIN_API_VERSION } from "./sdk";
import { isAllowedReadOnlyPermission } from "./security";
import type { QuarantinedPlugin } from "./declarative";
import { buildGraphPath, resolveDateTokens, type Condition } from "./tools";
import { buildReportRuntime, type ReportPipeline } from "./yaml-reports";

/**
 * Community reports (`community-reports/<id>.yaml` + `<id>.md`).
 *
 * A contributor-friendly, read-only YAML format that compiles into a normal
 * `argus.report/v1` catalog report. It deliberately cannot run code, cannot
 * call anything but a Graph GET, cannot ask for a permission the Reporting app
 * does not already hold, and can never define an automation.
 *
 * Every report ships:
 *  - `<id>.yaml` — metadata, the Graph query, columns, the default alert rule,
 *    and a `fixture` (a fake Graph response) used by `plugin:validate` and
 *    `bun run report:test <id>`;
 *  - `<id>.md`   — what it finds, why it matters, how to fix it.
 */

export const COMMUNITY_REPORTS_DIR = join(process.cwd(), "community-reports");

/** Headings every `<id>.md` must contain (checked by the loader → plugin:validate). */
export const REQUIRED_DOC_HEADINGS = ["## What it finds", "## Why it matters", "## How to fix"] as const;

/** Keys that would turn a report into something that changes the tenant. Never allowed in YAML. */
const FORBIDDEN_KEYS = ["automation", "automations", "action", "actions", "remediate", "remediation", "write", "method", "body"];

const PRODUCT_ICON: Record<string, PluginIconKey> = {
  "Entra ID": "entra",
  "Conditional Access": "conditional-access",
  "Exchange Online": "exchange",
  SharePoint: "sharepoint",
  OneDrive: "onedrive",
  Teams: "teams",
  Intune: "intune",
  Defender: "defender",
  Purview: "purview",
  Licensing: "licenses",
  Groups: "groups",
  "Microsoft 365": "graph",
};
export const COMMUNITY_PRODUCTS = Object.keys(PRODUCT_ICON) as [string, ...string[]];

/**
 * Which application permissions can read which Graph paths. A community report's
 * `graph.path` must start with one of these prefixes and list at least one of the
 * matching permissions, so a report can't claim one scope and call another API.
 * New prefixes are added by a maintainer (keep the most specific prefix first).
 */
export const PATH_PERMISSIONS: ReadonlyArray<readonly [prefix: string, scopes: readonly string[]]> = [
  ["/identityProtection/riskyServicePrincipals", ["IdentityRiskyServicePrincipal.Read.All"]],
  ["/identityProtection/servicePrincipalRiskDetections", ["IdentityRiskyServicePrincipal.Read.All"]],
  ["/identityProtection/riskyUsers", ["IdentityRiskyUser.Read.All"]],
  ["/identityProtection/riskDetections", ["IdentityRiskEvent.Read.All"]],
  ["/identity/conditionalAccess", ["Policy.Read.ConditionalAccess", "Policy.Read.All"]],
  ["/reports/authenticationMethods", ["AuditLog.Read.All", "Reports.Read.All"]],
  ["/reports", ["Reports.Read.All"]],
  ["/auditLogs", ["AuditLog.Read.All"]],
  ["/users", ["User.Read.All", "Directory.Read.All"]],
  ["/groups", ["Group.Read.All", "Directory.Read.All"]],
  ["/applications", ["Application.Read.All", "Directory.Read.All"]],
  ["/servicePrincipals", ["Application.Read.All", "Directory.Read.All"]],
  ["/devices", ["Device.Read.All", "Directory.Read.All"]],
  ["/directoryRoles", ["RoleManagement.Read.Directory", "Directory.Read.All"]],
  ["/roleManagement/directory", ["RoleManagement.Read.Directory", "Directory.Read.All"]],
  ["/organization", ["Organization.Read.All", "Directory.Read.All"]],
  ["/subscribedSkus", ["Organization.Read.All", "Directory.Read.All"]],
  ["/domains", ["Domain.Read.All", "Directory.Read.All"]],
  ["/deviceManagement/managedDevices", ["DeviceManagementManagedDevices.Read.All"]],
  ["/security/alerts_v2", ["SecurityAlert.Read.All"]],
  ["/security/secureScores", ["SecurityEvents.Read.All"]],
];

/** Errors when a report's Graph path and its listed permissions don't match. */
export function checkPathPermissions(path: string, permissions: readonly string[]): string[] {
  const hit = PATH_PERMISSIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}(`));
  if (!hit) {
    return [`graph.path "${path}" is not in the list of supported Graph paths yet — ask a maintainer to add it (src/plugins/community.ts, PATH_PERMISSIONS)`];
  }
  const [prefix, scopes] = hit;
  if (!permissions.some((p) => scopes.includes(p))) {
    return [`graph.path "${prefix}…" needs one of these permissions: ${scopes.join(", ")}`];
  }
  return [];
}

const GITHUB_HANDLE_RE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

const columnSchema = z.union([
  z.string().regex(FIELD_RE, "column must be a Graph field name, e.g. displayName or manager.id"),
  z
    .object({
      field: z.string().regex(FIELD_RE, "field must be a Graph field name, e.g. displayName or manager.id"),
      label: z.string().min(1).max(40).optional(),
    })
    .strict(),
]);

const whereSchema = z
  .object({
    field: z.string().regex(FIELD_RE),
    equals: z.union([z.string(), z.number(), z.boolean()]).optional(),
    notEquals: z.union([z.string(), z.number(), z.boolean()]).optional(),
    isEmpty: z.literal(true).optional(),
    notEmpty: z.literal(true).optional(),
    withinDays: z.number().int().min(1).max(3650).optional(),
    olderThanDays: z.number().int().min(1).max(3650).optional(),
  })
  .strict()
  .refine(
    (w) =>
      ["equals", "notEquals", "isEmpty", "notEmpty", "withinDays", "olderThanDays"].filter(
        (k) => (w as Record<string, unknown>)[k] !== undefined,
      ).length === 1,
    "each `where` entry needs exactly one test: equals, notEquals, isEmpty, notEmpty, withinDays or olderThanDays",
  );

export const communityReportSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,48}$/, "id must be 3-49 chars lowercase kebab-case"),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/, "version must follow semver (e.g. 1.0.0)")
      .default("1.0.0"),
    title: z.string().min(2).max(80),
    summary: z.string().min(10).max(500),
    author: z.string().regex(GITHUB_HANDLE_RE, "author must be a GitHub handle starting with @, e.g. @octocat"),
    product: z.enum(COMMUNITY_PRODUCTS),
    category: z.enum(["identity", "security", "infrastructure", "custom"]),
    severity: z.enum(["info", "low", "medium", "high", "critical"]),
    license: z.string().min(2).max(80),
    permissions: z.array(z.string().min(1)).min(1).max(5),
    graph: z
      .object({
        api: z.enum(["v1.0", "beta"]).default("v1.0"),
        path: z
          .string()
          .min(2)
          .max(200)
          .refine((v) => v.startsWith("/"), "path must start with '/', e.g. /users")
          .refine((v) => !v.includes("://") && !v.includes(".."), "external URLs and '..' are forbidden")
          .refine((v) => !v.includes("?"), "put query options in filter/select, not in path")
          .refine((v) => !v.startsWith("/beta/") && !v.startsWith("/v1.0/"), "set the version with `api`, not in path")
          .refine(
            (v) => /^\/[A-Za-z0-9_/()'=,.$-]+$/.test(v) && !v.split("/").some((seg) => seg === "." || seg === ".."),
            "path may only use letters, digits and / ( ) ' = , . $ - _ (no %-encoding, no . or .. segments)",
          ),
        filter: z
          .string()
          .min(1)
          .max(500)
          .refine((v) => !v.includes("://"), "filter can't contain a URL (\"://\"): Graph would read it as a link")
          .refine((v) => !/[&#?]/.test(v), "filter can't contain & # or ? (they would add or cut query options)")
          .optional(),
        select: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/)).min(1).max(20).optional(),
        expand: z
          .string()
          .min(1)
          .max(200)
          .refine((v) => !v.includes("://"), "expand can't contain a URL")
          .refine((v) => !/[&#?]/.test(v), "expand can't contain & # or ?")
          .optional(),
        top: z.number().int().min(1).max(999).optional(),
      })
      .strict(),
    where: z.array(whereSchema).max(5).optional(),
    columns: z.array(columnSchema).min(1).max(10),
    rowKey: z.string().regex(FIELD_RE).optional(),
    rule: z
      .object({
        when: z.enum(["always", "count_gt", "count_changed", "new_items"]),
        threshold: z.number().int().min(0).optional(),
      })
      .strict()
      .default({ when: "count_gt", threshold: 0 }),
    schedule: z.enum(["hourly", "daily", "weekly"]).default("weekly"),
    tags: z.array(z.string().min(1).max(32)).max(8).optional(),
    maturity: z.enum(["stable", "preview"]).default("preview"),
    fixture: z
      .object({
        value: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
      })
      .strict(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const fields = spec.columns.map((c) => (typeof c === "string" ? c : c.field));
    if (spec.rowKey && !fields.includes(spec.rowKey)) {
      ctx.addIssue({ code: "custom", path: ["rowKey"], message: "rowKey must be one of the columns' fields" });
    }
    if (spec.rule.when === "new_items" && !spec.rowKey) {
      ctx.addIssue({ code: "custom", path: ["rowKey"], message: "rule `new_items` needs a rowKey (usually id) to tell rows apart" });
    }
  });

export type CommunityReportSpec = z.infer<typeof communityReportSchema>;

export interface CommunityReportEntry {
  plugin: ReportPlugin<Record<string, unknown>>;
  spec: CommunityReportSpec;
  file: string;
  docFile: string;
  /** Output column keys every summarized row has, in order. */
  columns: string[];
}

/** Resolve `{{daysAgo:N}}` / `{{now}}` tokens in a Graph filter to ISO timestamps. */
export function resolveTokens(text: string, now: Date = new Date()): string {
  return resolveDateTokens(text, now);
}

/** The Graph request a community report makes (relative path, `/beta/` prefix for beta). */
export function buildGraphRequest(spec: CommunityReportSpec, now: Date = new Date()): string {
  return buildGraphPath({ ...spec.graph, format: "json" }, now);
}

export function columnKeys(spec: CommunityReportSpec): string[] {
  return spec.columns.map((c) => (typeof c === "string" ? c : (c.label ?? c.field)));
}

function ruleFor(spec: CommunityReportSpec): ConditionalRules {
  const { when, threshold } = spec.rule;
  return when === "count_gt" ? { mode: "count_gt", threshold: threshold ?? 0 } : { mode: when };
}

/**
 * The same steps a built-in YAML report runs, from the shared tools: the Graph
 * request, the `where` tests, up to 50 rows with "—" for empty cells, and the
 * variables every community template can use.
 */
export function communityPipeline(spec: CommunityReportSpec): ReportPipeline {
  const keys = columnKeys(spec);
  const fields = spec.columns.map((c) => (typeof c === "string" ? c : c.field));
  const rowKeyColumn = spec.rowKey ? keys[fields.indexOf(spec.rowKey)] : undefined;
  return {
    graph: { ...spec.graph, format: "json" },
    where: spec.where as Condition[] | undefined,
    count: "matched",
    stats: {
      totalRecords: { count: "input" },
      matchedRecords: { count: "matched" },
      severity: { value: spec.severity },
      author: { value: spec.author },
    } as ReportPipeline["stats"],
    display: { from: "matched", limit: 50 },
    columns: fields.map((field, i) => ({ key: keys[i], field, default: "—" })) as ReportPipeline["columns"],
    ...(rowKeyColumn ? { rowKey: `{{${rowKeyColumn}}}` } : {}),
  };
}

/**
 * Compile a validated community YAML spec into a sandboxed report plugin.
 * `now` is injectable so fixture runs are deterministic.
 */
export function buildCommunityPlugin(
  spec: CommunityReportSpec,
  opts: { now?: () => Date; docsPath?: string } = {},
): ReportPlugin<Record<string, unknown>> {
  return {
    apiVersion: PLUGIN_API_VERSION,
    id: spec.id,
    version: spec.version,
    name: spec.title,
    category: spec.category,
    description: spec.summary,
    requiredPermissions: Object.freeze([...spec.permissions]) as string[],
    baselineSupport: true,
    maturity: spec.maturity,
    tags: Object.freeze(["community", ...(spec.tags ?? [])]) as string[],
    recommendedSchedule: spec.schedule,
    source: "community",
    service: spec.product,
    icon: PRODUCT_ICON[spec.product] ?? "graph",
    dataSource: spec.graph.api === "beta" ? "graph-beta" : "graph-v1",
    author: spec.author,
    severity: spec.severity,
    license: spec.license,
    recommendedRule: ruleFor(spec),
    ...(opts.docsPath ? { docsPath: opts.docsPath } : {}),
    ...buildReportRuntime(communityPipeline(spec), { now: opts.now }),
  };
}

/** Problems with a `<id>.md` companion doc (missing file or required headings). */
export function checkCommunityDoc(docPath: string): string[] {
  if (!existsSync(docPath)) return [`missing ${docPath.split("/").pop()} (every report needs a .md: what it finds, why, how to fix)`];
  const md = readFileSync(docPath, "utf8");
  const name = docPath.split("/").pop();
  const errors = REQUIRED_DOC_HEADINGS.filter((h) => !md.includes(h)).map((h) => `${name}: missing heading "${h}"`);
  if (/\bTODO\b/.test(md)) errors.push(`${name}: still contains TODO`);
  return errors;
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/**
 * Load every `community-reports/*.yaml`. Anything invalid — schema errors,
 * a permission outside the Reporting app's read list, a missing or incomplete
 * `.md`, a file name that is not `<id>.yaml`, or any automation-like key — is
 * quarantined (and fails `plugin:validate`) instead of being registered.
 *
 * @param allowedScopes the Reporting app's read list (scopes the built-in reports already use).
 */
export function loadCommunityReports(
  allowedScopes: ReadonlySet<string>,
  dirOverride?: string,
  opts: { now?: () => Date } = {},
): { entries: CommunityReportEntry[]; quarantined: QuarantinedPlugin[] } {
  const dir = dirOverride ?? process.env.ARGUS_COMMUNITY_REPORTS_DIR ?? COMMUNITY_REPORTS_DIR;
  if (!existsSync(dir)) return { entries: [], quarantined: [] };

  const entries: CommunityReportEntry[] = [];
  const quarantined: QuarantinedPlugin[] = [];

  for (const name of readdirSync(dir).sort()) {
    const lower = name.toLowerCase();
    if (!lower.endsWith(".yaml") && !lower.endsWith(".yml")) continue;
    const file = join(dir, name);
    const stem = name.replace(/\.ya?ml$/i, "");
    try {
      const raw = parseYaml(readFileSync(file, "utf8"));
      const errors: string[] = [];
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const k of Object.keys(raw)) {
          if (FORBIDDEN_KEYS.includes(k.toLowerCase())) {
            errors.push(`"${k}" is not allowed: community YAML reports are read-only and can never define an automation`);
          }
        }
      }
      const parsed = communityReportSchema.safeParse(raw);
      if (!parsed.success) {
        errors.push(...parsed.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`));
        quarantined.push({ id: stem, file, errors });
        continue;
      }
      const spec = parsed.data;
      if (spec.id !== stem) errors.push(`file name must be ${spec.id}.yaml (matches id)`);
      for (const scope of spec.permissions) {
        if (!isAllowedReadOnlyPermission(scope, spec.id)) {
          errors.push(
            `permission "${scope}" is not allowed: use a read-only application permission name like User.Read.All (no Write/ReadWrite, no delegated-only names)`,
          );
        } else if (!allowedScopes.has(scope)) {
          errors.push(
            `permission "${scope}" is not in the Reporting app's read list — use one the app already has, or ask a maintainer to add it`,
          );
        }
      }
      errors.push(...checkPathPermissions(spec.graph.path, spec.permissions));
      if (spec.author === "@your-github-handle") errors.push("author: set your own GitHub handle");
      if (/\bTODO\b/.test(`${spec.title} ${spec.summary}`)) errors.push("title/summary still contain TODO");
      const keys = columnKeys(spec);
      if (new Set(keys).size !== keys.length) errors.push("columns must have unique names/labels");
      const docFile = join(dir, `${stem}.md`);
      errors.push(...checkCommunityDoc(docFile));
      if (errors.length > 0) {
        quarantined.push({ id: spec.id, file, errors });
        continue;
      }
      const plugin = buildCommunityPlugin(spec, { now: opts.now, docsPath: `community-reports/${stem}.md` });
      entries.push({ plugin, spec, file, docFile, columns: keys });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}

function resolveDeep(value: unknown, now: Date): unknown {
  if (typeof value === "string") return resolveTokens(value, now);
  if (Array.isArray(value)) return value.map((v) => resolveDeep(v, now));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveDeep(v, now)]));
  }
  return value;
}

/**
 * The report's fake Graph response with `{{daysAgo:N}}` / `{{now}}` resolved,
 * so date-based fixtures stay valid whenever they run.
 */
export function materializeFixture(spec: CommunityReportSpec, now: Date = new Date()): Record<string, unknown>[] {
  return resolveDeep(spec.fixture.value, now) as Record<string, unknown>[];
}

/** What a community report's `.md` tells an admin, as plain text for the catalog drawer. */
export interface CommunityGuide {
  finds: string;
  fix: string[];
}

const plain = (s: string) => s.replace(/\*\*?([^*]+)\*\*?/g, "$1").replace(/`([^`]+)`/g, "$1").trim();

/** Guides ship with the image and never change while Argus runs: parse each once. */
const guideCache = new Map<string, CommunityGuide | null>();

/** Read `<id>.md`: the "What it finds" text and the numbered "How to fix" steps. Null when the file is missing. */
export function readCommunityGuide(id: string, dir = COMMUNITY_REPORTS_DIR): CommunityGuide | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const file = join(dir, `${id}.md`);
  if (!guideCache.has(file)) guideCache.set(file, parseGuide(file));
  return guideCache.get(file) ?? null;
}

function parseGuide(file: string): CommunityGuide | null {
  if (!existsSync(file)) return null;
  const sections = new Map(
    readFileSync(file, "utf8")
      .split(/^## /m)
      .slice(1)
      .map((chunk) => [chunk.slice(0, chunk.indexOf("\n")).trim().toLowerCase(), chunk.slice(chunk.indexOf("\n") + 1)] as const),
  );
  const finds = plain((sections.get("what it finds") ?? "").trim().split(/\n\s*\n/)[0] ?? "");
  const fix = (sections.get("how to fix") ?? "")
    .split("\n")
    .map((l) => /^\d+\.\s+(.*)$/.exec(l.trim())?.[1])
    .filter((l): l is string => !!l)
    .map(plain);
  return { finds, fix };
}
