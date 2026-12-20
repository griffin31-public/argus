import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { checkGraphRead, splitPath } from "@/plugins/graph-schema/check";
import { isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import type { ConditionalRules } from "@/db/schema";
import { compareSemver } from "@/services/update/releases";
import pkg from "../../package.json";
import type { PluginIconKey, ReportPlugin } from "@/services/reports/types";
import { PLUGIN_API_VERSION } from "./sdk";
import { isAllowedReadOnlyPermission } from "./security";
import type { QuarantinedPlugin } from "./declarative";
import { buildGraphPath, resolveDateTokens, type Condition } from "./tools";
import { buildReportRuntime, type ReportPipeline } from "./yaml-reports";
import { locateYamlLine } from "./yaml-line-locator";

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

/** The catalog icon for a community report's `product`. */
export function communityIcon(product: string): PluginIconKey {
  return PRODUCT_ICON[product] ?? "graph";
}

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

/** Who a report is for (`recipient`): a role, never an address. */
export const REPORT_RECIPIENTS = ["identity-admins", "security", "helpdesk", "it-operations", "management"] as const;

/** `{{field}}` placeholders in `nextAction`. */
const NEXT_ACTION_TOKEN_RE = /\{\{\s*([^}]*?)\s*\}\}/g;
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
    argus: z
      .string()
      .regex(/^>=\d+\.\d+\.\d+$/, 'argus must be the oldest Argus that can run the report, e.g. ">=0.9.0"')
      .optional(),
    recipient: z.enum(REPORT_RECIPIENTS).optional(),
    headline: z
      .string()
      .min(5)
      .max(120)
      .refine((s) => !/\bTODO\b/.test(s), "headline still says TODO: say what was found, e.g. \"{{count}} users have no manager\"")
      .optional(),
    nextAction: z
      .string()
      .min(3)
      .max(200)
      .refine((s) => !/\bTODO\b/.test(s), "nextAction still says TODO: say what the recipient does for each row")
      .optional(),
    contributors: z
      .array(z.string().regex(GITHUB_HANDLE_RE, "contributors must be GitHub handles starting with @, e.g. @octocat"))
      .max(10)
      .optional(),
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
    for (const [, token] of spec.headline?.matchAll(NEXT_ACTION_TOKEN_RE) ?? []) {
      if (token !== "count") {
        ctx.addIssue({ code: "custom", path: ["headline"], message: `{{${token}}} can't be used in headline; only {{count}} (the number of rows found)` });
      }
    }
    for (const [, token] of spec.nextAction?.matchAll(NEXT_ACTION_TOKEN_RE) ?? []) {
      if (!fields.includes(token)) {
        ctx.addIssue({
          code: "custom",
          path: ["nextAction"],
          message: `{{${token}}} is not one of the report's columns; use one of: ${fields.join(", ")}`,
        });
      }
    }
    const handles = (spec.contributors ?? []).map((h) => h.toLowerCase());
    if (new Set(handles).size !== handles.length) {
      ctx.addIssue({ code: "custom", path: ["contributors"], message: "contributors lists the same handle twice" });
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

/** The column `nextAction` fills in for each row, last in the table and the email. */
export const NEXT_ACTION_COLUMN = "What to do";

function declaredKeys(spec: CommunityReportSpec): string[] {
  return spec.columns.map((c) => (typeof c === "string" ? c : (c.label ?? c.field)));
}

/** Output column keys every summarized row has, in order: the declared columns, then "What to do" when set. */
export function columnKeys(spec: CommunityReportSpec): string[] {
  return [...declaredKeys(spec), ...(spec.nextAction ? [NEXT_ACTION_COLUMN] : [])];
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
  const keys = declaredKeys(spec);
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
    columns: [
      ...fields.map((field, i) => ({ key: keys[i], field, default: "—" })),
      ...(spec.nextAction ? [{ key: NEXT_ACTION_COLUMN, template: spec.nextAction }] : []),
    ] as ReportPipeline["columns"],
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
    icon: communityIcon(spec.product),
    dataSource: spec.graph.api === "beta" ? "graph-beta" : "graph-v1",
    author: spec.author,
    severity: spec.severity,
    license: spec.license,
    recommendedRule: ruleFor(spec),
    ...(opts.docsPath ? { docsPath: opts.docsPath } : {}),
    ...(spec.headline ? { headline: spec.headline } : {}),
    ...buildReportRuntime(communityPipeline(spec), { now: opts.now }),
  };
}

/** Problems with a `<id>.md` companion doc (`md` null = missing file, or required headings missing). */
export function checkCommunityDoc(name: string, md: string | null): string[] {
  if (md === null) return [`missing ${name} (every report needs a .md: what it finds, why, how to fix)`];
  const errors = REQUIRED_DOC_HEADINGS.filter((h) => !md.includes(h)).map((h) => `${name}: missing heading "${h}"`);
  if (/\bTODO\b/.test(md)) errors.push(`${name}: still contains TODO`);
  return errors;
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/** One problem with a report's files: what to change, and where when known. */
export interface ReportProblem {
  /** Dotted path in the YAML, e.g. `graph.filter` or `columns.2.field`. */
  path?: string;
  /** 1-based line in the YAML the path starts on. */
  line?: number;
  message: string;
}

/** "Line 14, graph.filter: can't contain & # or ?" */
export function formatProblem(p: ReportProblem): string {
  const where = p.line ? `Line ${p.line}, ` : "";
  return p.path ? `${where}${p.path}: ${p.message}` : `${where}${p.message}`;
}

/** The value at a parsed-YAML path, or undefined when any step is absent. */
function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);
}

/**
 * Every per-file check a community report must pass, on the file texts: the
 * minimum Argus version, automation-like keys, the strict schema, the file
 * name, read-only scopes from the Reporting app's list, Graph path rules and
 * the `.md`. The loader uses it, and anything else that accepts report files
 * must too, so the checks never drift apart.
 *
 * @param stem the file name without `.yaml`, which must equal the id.
 * @param md the `.md` text, or null when there is none.
 * @param allowedScopes the Reporting app's read list (scopes the built-in reports already use).
 * @param appVersion the running Argus version (package.json).
 */
export function validateReportFiles(input: {
  stem: string;
  yaml: string;
  md: string | null;
  allowedScopes: ReadonlySet<string>;
  appVersion?: string;
  /** Check graph.select against Microsoft's Graph types, as plugin:validate does (drafts, report:test). */
  checkGraphFields?: boolean;
}): { spec?: CommunityReportSpec; problems: ReportProblem[] } {
  const { stem, yaml, md, allowedScopes, appVersion = pkg.version, checkGraphFields = false } = input;
  const at = (path: PropertyKey[], message: string): ReportProblem => ({
    path: path.map(String).join(".") || "report",
    line: locateYamlLine(yaml, path),
    message,
  });

  let raw: unknown;
  try {
    raw = parseYaml(yaml);
  } catch (err) {
    return { problems: [{ message: `not valid YAML: ${err instanceof Error ? err.message : String(err)}` }] };
  }
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;

  // Before the strict parse: a report written for a newer Argus may use fields this one doesn't know.
  const needs = typeof obj?.argus === "string" ? /^>=(\d+\.\d+\.\d+)$/.exec(obj.argus)?.[1] : undefined;
  if (needs && compareSemver(`v${needs}`, `v${appVersion}`) > 0) {
    return { problems: [at(["argus"], `needs Argus ${needs} or later (this is ${appVersion})`)] };
  }

  const problems: ReportProblem[] = [];
  for (const k of Object.keys(obj ?? {})) {
    if (FORBIDDEN_KEYS.includes(k.toLowerCase())) {
      problems.push(at([k], `"${k}" is not allowed: community YAML reports are read-only and can never define an automation`));
    }
  }
  const parsed = communityReportSchema.safeParse(raw);
  if (!parsed.success) {
    problems.push(
      ...parsed.error.issues.map((i) => {
        const key = i.path.at(-1);
        const parent = i.path.slice(0, -1);
        const absent =
          i.code === "invalid_type" &&
          typeof key === "string" &&
          valueAt(raw, parent) !== undefined &&
          valueAt(raw, i.path) === undefined;
        if (!absent) return at(i.path, i.message);
        // A missing key has no line of its own: point at its parent's line, if it has one.
        const under = parent.length ? ` under ${parent.map(String).join(".")}` : "";
        return {
          line: parent.length ? locateYamlLine(yaml, parent) : undefined,
          message: `${i.path.map(String).join(".")} is missing: add "${key}:"${under}`,
        };
      }),
    );
    return { problems };
  }
  const spec = parsed.data;
  if (spec.id !== stem) problems.push(at(["id"], `file name must be ${spec.id}.yaml (matches id)`));
  spec.permissions.forEach((scope, i) => {
    if (!isAllowedReadOnlyPermission(scope)) {
      problems.push(
        at(
          ["permissions", i],
          `permission "${scope}" is not allowed: use a read-only application permission name like User.Read.All (no Write/ReadWrite, no delegated-only names)`,
        ),
      );
    } else if (!allowedScopes.has(scope)) {
      problems.push(
        at(
          ["permissions", i],
          `permission "${scope}" is not in the Reporting app's read list — use one the app already has, or ask a maintainer to add it`,
        ),
      );
    }
  });
  problems.push(...checkPathPermissions(spec.graph.path, spec.permissions).map((m) => at(["graph", "path"], m)));
  if (checkGraphFields) {
    // Same field check plugin:validate runs, so a typo in graph.select shows on the draft, not after the PR.
    // Only field problems: a path without a Graph type here is plugin:validate's to report.
    const select = spec.graph.select ?? [];
    for (const problem of checkGraphRead({ file: "", path: splitPath(spec.graph.path).path, api: spec.graph.api, select })) {
      const field = /^: "([^"]+)" is not a field of (.+)$/.exec(problem);
      if (field) problems.push(at(["graph", "select", select.indexOf(field[1])], `"${field[1]}" is not a field of ${field[2]}`));
    }
  }
  if (spec.author === "@your-github-handle") problems.push(at(["author"], "set your own GitHub handle"));
  if (/\bTODO\b/.test(`${spec.title} ${spec.summary}`)) problems.push({ message: "title/summary still contain TODO" });
  const keys = columnKeys(spec);
  if (new Set(keys).size !== keys.length) problems.push(at(["columns"], "columns must have unique names/labels"));
  problems.push(...checkCommunityDoc(`${stem}.md`, md).map((message) => ({ message })));
  return { spec, problems };
}

/**
 * Load every `community-reports/*.yaml`. Anything invalid — schema errors,
 * a permission outside the Reporting app's read list, a missing or incomplete
 * `.md`, a file name that is not `<id>.yaml`, any automation-like key, or a
 * newer minimum Argus version — is quarantined (and fails `plugin:validate`)
 * instead of being registered. The checks are `validateReportFiles`.
 *
 * @param allowedScopes the Reporting app's read list (scopes the built-in reports already use).
 */
export function loadCommunityReports(
  allowedScopes: ReadonlySet<string>,
  dirOverride?: string,
  opts: { now?: () => Date; appVersion?: string; checkGraphFields?: boolean } = {},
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
    const docFile = join(dir, `${stem}.md`);
    try {
      const { spec, problems } = validateReportFiles({
        stem,
        yaml: readFileSync(file, "utf8"),
        md: existsSync(docFile) ? readFileSync(docFile, "utf8") : null,
        allowedScopes,
        appVersion: opts.appVersion,
        checkGraphFields: opts.checkGraphFields,
      });
      if (!spec || problems.length > 0) {
        quarantined.push({ id: spec?.id ?? stem, file, errors: problems.map(formatProblem) });
        continue;
      }
      const plugin = buildCommunityPlugin(spec, { now: opts.now, docsPath: `community-reports/${stem}.md` });
      entries.push({ plugin, spec, file, docFile, columns: columnKeys(spec) });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}

/**
 * Report drafts: `<id>.yaml` + `<id>.md` someone (usually their coding agent)
 * puts in `data/community-drafts/` to try on their own tenant before opening a
 * pull request. Argus lists them apart from the catalog: a draft never joins
 * the report list. It runs for a live check, or as a job an admin schedules
 * from it (`draft:<id>`, read from the file on every run).
 */
export const COMMUNITY_DRAFTS_DIR = join(process.cwd(), "data", "community-drafts");

export function communityDraftsDir(): string {
  return process.env.ARGUS_COMMUNITY_DRAFTS_DIR ?? COMMUNITY_DRAFTS_DIR;
}

/** The drafts folder as people see it: relative to the install folder when inside it. */
export function draftsFolderLabel(): string {
  const dir = communityDraftsDir();
  const rel = relative(process.cwd(), dir);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : dir;
}

export interface CommunityDraft {
  /** The file name without `.yaml`; the report's id once it is valid. */
  id: string;
  /** File name inside the drafts folder, e.g. `stale-guests.yaml`. */
  fileName: string;
  /** Set when every check passes. */
  spec?: CommunityReportSpec;
  /** What to fix before the draft can be checked, each with its YAML line when known. */
  problems: string[];
  /** Last change to the `.yaml` or `.md`, ISO-8601. */
  updatedAt: string;
  /** The pull request it was submitted in: `<id>.pr` next to it, written by the contributor's agent. */
  submittedPr?: string;
}

/** The only pull request links a draft's `<id>.pr` may hold: pull requests on the Argus repository. */
const SUBMITTED_PR_RE = /^https:\/\/github\.com\/griffin31-public\/argus\/pull\/\d{1,7}$/;

/** The pull request link in `<id>.pr`, or undefined when there is none or it isn't an Argus pull request. */
function readSubmittedPr(dir: string, stem: string): string | undefined {
  const file = join(dir, `${stem}.pr`);
  if (!existsSync(file)) return undefined;
  const url = readFileSync(file, "utf8").trim().split(/\s+/)[0] ?? "";
  return SUBMITTED_PR_RE.test(url) ? url : undefined;
}

const DRAFT_STEM_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

/**
 * Read every draft, valid or not, with the same checks as the catalog
 * (`validateReportFiles`). Read from disk on every call, so a draft an agent
 * just edited shows its new state without a restart.
 */
export function loadCommunityDrafts(
  allowedScopes: ReadonlySet<string>,
  dir: string = communityDraftsDir(),
  opts: { appVersion?: string } = {},
): CommunityDraft[] {
  if (!existsSync(dir)) return [];
  const drafts: CommunityDraft[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const stem = name.replace(/\.ya?ml$/i, "");
    if (!DRAFT_STEM_RE.test(stem)) continue;
    const file = join(dir, name);
    const docFile = join(dir, `${stem}.md`);
    try {
      const md = existsSync(docFile) ? readFileSync(docFile, "utf8") : null;
      const { spec, problems } = validateReportFiles({
        stem,
        yaml: readFileSync(file, "utf8"),
        md,
        allowedScopes,
        appVersion: opts.appVersion,
        checkGraphFields: true,
      });
      const times = [statSync(file).mtimeMs, md === null ? 0 : statSync(docFile).mtimeMs];
      const submittedPr = readSubmittedPr(dir, stem);
      drafts.push({
        id: stem,
        fileName: name,
        ...(spec && problems.length === 0 ? { spec } : {}),
        problems: problems.map(formatProblem),
        updatedAt: new Date(Math.max(...times)).toISOString(),
        ...(submittedPr ? { submittedPr } : {}),
      });
    } catch (err) {
      drafts.push({ id: stem, fileName: name, problems: [err instanceof Error ? err.message : String(err)], updatedAt: new Date(0).toISOString() });
    }
  }
  return drafts;
}

/**
 * Delete a draft's files (`<id>.yaml` or `.yml`, `<id>.md` and the `<id>.pr` link) from the drafts
 * folder. Returns the file names removed; none when the id is not a draft.
 */
export function deleteCommunityDraft(id: string, dir: string = communityDraftsDir()): string[] {
  if (!DRAFT_STEM_RE.test(id) || !existsSync(dir)) return [];
  const removed: string[] = [];
  for (const name of [`${id}.yaml`, `${id}.yml`, `${id}.md`, `${id}.pr`]) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    rmSync(file);
    removed.push(name);
  }
  return removed;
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
