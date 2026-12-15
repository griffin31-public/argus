import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AUTOMATION_TARGET_TYPE_NAMES } from "@/services/automations/target-types";
import type { PluginIconKey } from "@/services/reports/types";
import type { AutomationRollbackSpec } from "@/db/schema";
import type {
  AutomationApplyResult,
  AutomationDefinition,
  AutomationPlanContext,
  AutomationPlanResult,
  PlannedAutomationAction,
  ProtectedAccounts,
} from "@/services/automations/types";
import { PartialApplyError } from "@/services/automations/types";
import { GraphApiError } from "@/lib/errors";
import type { QuarantinedPlugin } from "./declarative";
import {
  buildGraphPath,
  columnSchema,
  compileValueTree,
  conditionSchema,
  computeStats,
  computeValue,
  deriveFields,
  type ColumnSpec,
  FIELD_PATH_RE,
  getField,
  graphQuerySchema,
  matchesAll,
  renderTemplate,
  renderValue,
  statSchema,
  type Row,
  type ValueEnv,
} from "./tools";

/**
 * `optional` covers a feature the tenant lacks (Graph answers 4xx). Throttling and
 * outages (429, 5xx) still fail the plan: acting on an empty list could remove what
 * that list was read to spare, such as active PIM activations.
 */
function isTransient(err: unknown): boolean {
  return err instanceof GraphApiError && err.retryable;
}

/**
 * Catalog automations written in YAML (`automations/<id>.yaml`).
 *
 * Like the YAML reports, an automation only wires shared tools together:
 *
 *   inputs:  job params, normalised (numbers with a minimum, lists, flags)
 *   plan:    lookups (tables) → collect (lists) → stop cases → for each source: rows → row steps
 *            (derive / evaluate / where / per-row read / stats / fail) → actions built from
 *            value trees (one per row, or one per item with `forEach`) → summary
 *   apply:   require → the writes for one action → its after-state
 *
 * plan() only reads; every write lives in `apply.writes`.
 */

export const BUILTIN_AUTOMATIONS_DIR = join(process.cwd(), "automations");

const ICONS = ["entra", "defender", "conditional-access", "purview", "intune", "exchange", "teams", "sharepoint", "onedrive", "licenses", "credentials", "groups", "graph"] as const;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const columns = z.array(columnSchema).min(1).max(16);
const tree = z.unknown();

const paramFieldSchema = z
  .object({
    key: z.string().regex(NAME),
    label: z.string().min(1).max(80),
    type: z.enum(["string", "number", "boolean", "string_list", "select"]),
    description: z.string().min(1).max(400),
    required: z.boolean().optional(),
    defaultValue: z.unknown().optional(),
    placeholder: z.string().optional(),
    options: z.array(z.object({ value: z.string(), label: z.string() }).strict()).optional(),
    provision: z.object({ kind: z.literal("securityGroup"), displayName: z.string(), description: z.string() }).strict().optional(),
  })
  .strict();

/** A job param, normalised for the plan. Read in templates and fields as `input.<name>`. */
const inputSchema = z.union([
  /** Rounded number, at least `min`; anything that is not a number gives `default`. */
  z.object({ number: z.string().regex(NAME), default: z.number(), min: z.number().default(0) }).strict(),
  /** A list from an array or a comma / semicolon / newline separated string. */
  z.object({
    list: z.string().regex(NAME),
    default: z.array(z.string()).default([]),
    /** Keep only entries matching this (case-insensitive) regular expression, e.g. GUIDs. */
    matches: z.string().min(1).max(200).optional(),
    /**
     * When the param is empty, use the break-glass entries of the protected accounts list in
     * Settings: `users` (as typed), `groups` (object IDs) or `ids` (user and group object IDs).
     */
    orBreakGlass: z.enum(["users", "groups", "ids"]).optional(),
  }).strict(),
  z.object({ boolean: z.string().regex(NAME), default: z.boolean() }).strict(),
  z.object({ string: z.string().regex(NAME), default: z.string().default("") }).strict(),
  /** One of `options`; anything else gives `default`. */
  z.object({ choice: z.string().regex(NAME), options: z.array(z.string()).min(1), default: z.string() }).strict(),
]);

const writeSchema = z
  .object({
    method: z.enum(["POST", "PATCH", "DELETE"]),
    path: z.string().min(2).max(300).refine((v) => v.startsWith("/") && !v.includes("://"), "path must be a relative Graph path"),
    body: tree.optional(),
    /** Send this write only when these tests pass (they see the action and `input`). */
    when: z.array(conditionSchema).max(4).optional(),
    /** Send it once per item of this list in the action (e.g. `meta.removeGroupIds`), seen as `item`. */
    forEach: z.string().regex(FIELD_PATH_RE).optional(),
  })
  .strict();

const rollbackSchema = z
  .object({ method: z.enum(["POST", "PATCH", "DELETE"]), path: z.string().min(2).max(300), body: tree.optional(), description: z.string().min(1).max(300) })
  .strict();

const conditions = z.array(conditionSchema).max(8);
const columnSchemaKeyless = z.preprocess((v) => (v && typeof v === "object" ? { key: "v", ...(v as object) } : v), columnSchema);

/** One more read per row: `getOne` (an object) or, with `list`, a list read (its rows). */
const readEachSchema = z
  .object({
    path: z.string().min(2).max(300),
    as: z.string().regex(NAME),
    list: z.literal(true).optional(),
    when: conditions.optional(),
    /**
     * On a failed read: `skip` drops the row, `empty` goes on with an empty result, `mark` goes on
     * with an empty result and the error text in `<as>Error`. Default: the plan fails.
     */
    onError: z.enum(["skip", "empty", "mark"]).optional(),
    /** Read each distinct path once per plan. */
    cache: z.literal(true).optional(),
  })
  .strict();

/** Row steps, run in order over all rows: each step sees the fields added by earlier ones. */
const stepSchema = z.union([
  z.object({ derive: columns }).strict(),
  /** Rows that are looked at; the rows left after the last `evaluate` are the evaluated count. */
  z.object({ evaluate: conditions }).strict(),
  z.object({ where: conditions }).strict(),
  z.object({ read: readEachSchema }).strict(),
  /** Variables over the rows so far (e.g. how many approved admins remain), added to every row as `stats.*`. */
  z.object({ stats: z.record(z.string().regex(NAME), statSchema) }).strict(),
  /** Fail the plan with `message` (a template) on the first row where a case passes, e.g. a bad rule or a dynamic group. */
  z.object({ fail: z.array(z.object({ when: conditions, message: z.string().min(1).max(300) }).strict()).min(1).max(4) }).strict(),
]);

const actionSchema = z
  .object({
    /** One action per item of this list field (seen as `item`), instead of one per row. */
    forEach: z.string().regex(FIELD_PATH_RE).optional(),
    /** Fields for this action only (they see `item`). */
    derive: columns.optional(),
    /** Plan this action only when these tests pass. */
    when: conditions.optional(),
    /** One of AUTOMATION_TARGET_TYPES (src/services/automations/target-types.ts). */
    targetType: z.enum(AUTOMATION_TARGET_TYPE_NAMES),
    targetId: tree,
    targetLabel: tree,
    /** A fixed action type, or a value tree (e.g. `$if` on a mode). */
    actionType: tree,
    reason: tree,
    beforeState: tree,
    plannedAfterState: tree.optional(),
    /** The request that undoes the change; `null` when there is none (with `irreversible`). */
    rollback: z.union([rollbackSchema, z.object({ $if: z.unknown(), then: rollbackSchema, else: rollbackSchema }).strict(), z.null()]).optional(),
    irreversible: z.literal(true).optional(),
    reportOnly: z.literal(true).optional(),
    meta: tree.optional(),
    /**
     * The IDs / UPNs this action changes, checked against the protected accounts list in
     * Settings (a value tree giving a string or a list). Default: `targetId` and `targetLabel`.
     */
    principals: tree.optional(),
  })
  .strict();

/** Where actions come from: one read, its row steps, then the actions for each row left. */
const rowsShape = {
  /** A Graph list read… */
  read: graphQuerySchema.optional(),
  /** …or one object (`getOne`, the path is a template that sees `input`)… */
  readOne: z.string().min(2).max(300).optional(),
  /** …or the items of a list (e.g. `input.policyIds`), each seen as `value`. */
  rows: z.string().regex(FIELD_PATH_RE).optional(),
};

const sourceShape = {
  ...rowsShape,
  /** Shorthand steps, run as derive → evaluate → where → readEach (before any `steps`). */
  derive: columns.optional(),
  evaluate: conditions.optional(),
  where: conditions.optional(),
  readEach: readEachSchema.optional(),
  steps: z.array(stepSchema).max(12).optional(),
  action: actionSchema.optional(),
  actions: z.array(actionSchema).min(1).max(4).optional(),
};

const sourceSchema = z
  .object({
    /** Only read this source when these tests pass (they see `input`). */
    when: conditions.optional(),
    /** A failing read gives no rows instead of failing the plan (e.g. a tenant without Intune). */
    optional: z.literal(true).optional(),
    ...sourceShape,
  })
  .strict();

/** Rows gathered before the sources, visible on every row as `lists.<name>` (rows, or `value` per row with lists flattened). */
const collectSchema = z
  .object({
    /** Only collect when these tests pass (they see `input` and earlier lists); otherwise the list is empty. */
    when: conditions.optional(),
    /** A failing read gives an empty list instead of failing the plan (e.g. PIM data in a tenant without P2). */
    optional: z.literal(true).optional(),
    ...rowsShape,
    steps: z.array(stepSchema).max(8).optional(),
    value: columnSchemaKeyless.optional(),
    /** Drop repeated values. */
    unique: z.literal(true).optional(),
  })
  .strict();

/** A prior read turned into a table keyed by a field, for `lookup` values. */
const lookupReadSchema = z
  .object({ read: graphQuerySchema, key: z.string().regex(FIELD_PATH_RE), ignoreCase: z.literal(true).optional(), where: conditions.optional() })
  .strict();

const textCase = z.object({ when: conditions, text: z.string().min(1) }).strict();

export const yamlAutomationSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,60}$/),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/),
    title: z.string().min(2).max(80),
    summary: z.string().min(10).max(600),
    category: z.enum(["conditional-access", "identity", "security", "licensing", "governance", "devices"]),
    riskLevel: z.enum(["low", "medium", "high"]),
    service: z.string().min(2).max(60),
    icon: z.enum(ICONS),
    dataSource: z.enum(["graph-v1", "graph-beta"]).default("graph-v1"),
    permissions: z.array(z.string().min(1)).min(1).max(10),
    schedule: z.enum(["hourly", "daily", "weekly"]),
    recommendedMode: z.enum(["audit", "enforce"]),
    tags: z.array(z.string().min(1).max(40)).max(10),
    pairedReport: z.string().optional(),
    /** Licences or services the tenant needs for this to return data (e.g. "Microsoft Entra ID P1"). */
    prerequisites: z.array(z.string().min(2).max(120)).max(6).optional(),
    params: z.array(paramFieldSchema).max(20).default([]),
    /**
     * What it keeps off the protected accounts list in Settings: `users` (users, and members of
     * protected groups), `apps`, `breakGlass` (break-glass entries feed `orBreakGlass` inputs).
     * Required, so a new automation can't forget it; `[]` when it changes no account or app.
     */
    protects: z.array(z.enum(["users", "apps", "breakGlass"])).max(3),
    inputs: z.record(z.string().regex(NAME), inputSchema).default({}),

    plan: z
      .object({
        /** Read first; each becomes a table (`lookup: { table: <name> }`) and `lookups.<name>` (its size) for `stop`. */
        lookups: z.record(z.string().regex(NAME), lookupReadSchema).optional(),
        collect: z.record(z.string().regex(NAME), collectSchema).optional(),
        /** End the plan early, with no actions, when a case passes (tests see `input`, `lookups.*` and `counts.*`, the sizes of the lists). */
        stop: z.array(z.object({ when: conditions, summary: z.string().min(1) }).strict()).max(4).optional(),
        /** One source written inline (`read`, steps, `action`)… */
        ...(Object.fromEntries(Object.entries(sourceShape).map(([k, v]) => [k, v.optional()])) as {
          [K in keyof typeof sourceShape]: z.ZodOptional<(typeof sourceShape)[K]>;
        }),
        /** …or several, read in order. */
        sources: z.array(sourceSchema).min(1).max(4).optional(),
        /**
         * What the evaluated count is, when it isn't the rows each source evaluates: a list
         * (its size) or number among `lists.*`, `input.*` or `row.*` (the first row a source kept).
         */
        evaluated: z.string().regex(FIELD_PATH_RE).optional(),
        /**
         * Plan summary. Templates see `count` (actions), `targets` (distinct targets), `evaluated`,
         * `byType.<actionType>` (actions of that type), `row` (the first action's row), `counts.<list>` and `input`;
         * the first passing case wins.
         */
        summary: z.object({ cases: z.array(textCase).max(4).optional(), some: z.string().min(1), none: z.string().min(1) }).strict(),
      })
      .strict(),
    apply: z
      .object({
        /** Refuse to apply (throw `message`) unless these tests pass on the action. */
        require: z.object({ when: conditions, message: z.string().min(1) }).strict().optional(),
        /** Sent in order for each action; templates see the action (`targetId`, `meta.*`, …) and `input`. */
        writes: z.array(writeSchema).min(1).max(6),
        afterState: tree,
      })
      .strict(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    for (const [i, need] of protectsPermissionProblems(spec).entries()) ctx.addIssue({ code: "custom", path: ["permissions", i], message: need });
    const p = spec.plan;
    const hasRows = (r: { read?: unknown; readOne?: unknown; rows?: unknown }) => [r.read, r.readOne, r.rows].filter((x) => x !== undefined).length;
    if ((hasRows(p) > 0) === Boolean(p.sources)) ctx.addIssue({ code: "custom", path: ["plan"], message: "give either one source inline or sources" });
    for (const [name, c] of Object.entries(p.collect ?? {})) {
      if (hasRows(c) !== 1) ctx.addIssue({ code: "custom", path: ["plan", "collect", name], message: "give one of read, readOne or rows" });
    }
    const sources = p.sources ?? (hasRows(p) > 0 ? [p] : []);
    sources.forEach((src, i) => {
      const at = p.sources ? ["plan", "sources", i] : ["plan"];
      if (hasRows(src) !== 1) ctx.addIssue({ code: "custom", path: at, message: "give one of read, readOne or rows" });
      if (Boolean(src.action) === Boolean(src.actions)) ctx.addIssue({ code: "custom", path: at, message: "give either action or actions" });
      for (const a of src.actions ?? (src.action ? [src.action] : [])) {
        if (!a.rollback && !a.irreversible && !a.reportOnly) {
          ctx.addIssue({ code: "custom", path: at, message: "an action needs a rollback, or irreversible: true" });
        }
      }
    });
  });

export type YamlAutomationSpec = z.infer<typeof yamlAutomationSchema>;

/** Scopes that read what the protected accounts list needs (any one of each group). */
const PROTECTS_SCOPES: Record<string, { what: string; any: string[] }[]> = {
  users: [
    { what: "users", any: ["User.Read.All", "User.ReadWrite.All", "Directory.Read.All", "Directory.ReadWrite.All"] },
    { what: "group members", any: ["GroupMember.Read.All", "GroupMember.ReadWrite.All", "Group.Read.All", "Group.ReadWrite.All", "Directory.Read.All", "Directory.ReadWrite.All"] },
  ],
  apps: [{ what: "apps", any: ["Application.Read.All", "Application.ReadWrite.All", "Directory.Read.All", "Directory.ReadWrite.All"] }],
  breakGlass: [{ what: "break-glass users", any: ["User.Read.All", "User.ReadWrite.All", "Directory.Read.All", "Directory.ReadWrite.All"] }],
};

/** What `permissions` is missing to resolve the protected accounts list for `protects`. */
function protectsPermissionProblems(spec: { protects: string[]; permissions: string[] }): string[] {
  const have = new Set(spec.permissions.map((p) => p.toLowerCase()));
  const out: string[] = [];
  for (const kind of spec.protects) {
    for (const need of PROTECTS_SCOPES[kind] ?? []) {
      if (!need.any.some((p) => have.has(p.toLowerCase()))) out.push(`protects ${kind} needs a scope that reads ${need.what} (e.g. ${need.any[0]})`);
    }
  }
  return out;
}

export interface YamlAutomationEntry {
  definition: AutomationDefinition;
  spec: YamlAutomationSpec;
  file: string;
}

function listOf(v: unknown, fallback: string[]): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  if (typeof v === "string") return v.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
  return fallback;
}

export function resolveInputs(
  specs: YamlAutomationSpec["inputs"],
  params: Record<string, unknown>,
  prot?: ProtectedAccounts,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, s] of Object.entries(specs)) {
    if ("number" in s) {
      const v = params[s.number];
      const n = typeof v === "number" ? v : Number(v);
      out[name] = Number.isFinite(n) ? Math.max(s.min, Math.round(n)) : s.default;
    } else if ("list" in s) {
      let list = listOf(params[s.list], s.default);
      if (list.length === 0 && s.orBreakGlass && prot) {
        list =
          s.orBreakGlass === "users" ? [...prot.breakGlassUsers]
          : s.orBreakGlass === "groups" ? [...prot.breakGlassGroupIds]
          : [...prot.breakGlassUserIds, ...prot.breakGlassGroupIds];
      }
      out[name] = s.matches ? list.filter((x) => new RegExp(s.matches!, "i").test(x)) : list;
    } else if ("boolean" in s) {
      const v = params[s.boolean];
      out[name] = typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : s.default;
    } else if ("choice" in s) {
      const v = params[s.choice];
      out[name] = typeof v === "string" && s.options.includes(v) ? v : s.default;
    } else {
      const v = params[s.string];
      out[name] = typeof v === "string" && v.trim() ? v.trim() : s.default;
    }
  }
  return out;
}

type ActionSpec = z.infer<typeof actionSchema>;
type RowsFrom = { read?: z.infer<typeof graphQuerySchema>; readOne?: string; rows?: string; keyOrder?: string[] };
const SKIP = Symbol("skip");
type StepSpec = z.infer<typeof stepSchema>;
type Compiled = Record<string, unknown>;

/** A source's steps: the shorthand ones first, then `steps`. */
function stepsOf(src: { derive?: unknown; evaluate?: unknown; where?: unknown; readEach?: unknown; steps?: StepSpec[] }): StepSpec[] {
  const out: StepSpec[] = [];
  if (src.derive) out.push({ derive: src.derive } as StepSpec);
  if (src.evaluate) out.push({ evaluate: src.evaluate } as StepSpec);
  if (src.where) out.push({ where: src.where } as StepSpec);
  if (src.readEach) out.push({ read: src.readEach } as StepSpec);
  return [...out, ...(src.steps ?? [])];
}

/** Compile a validated spec into a catalog automation. `now` is injectable for tests. */
export function buildYamlAutomation(
  spec: YamlAutomationSpec,
  opts: { readKeyOrders?: Record<string, string[]>; now?: () => Date } = {},
): AutomationDefinition {
  const now = opts.now ?? (() => new Date());
  const order = (k: string) => opts.readKeyOrders?.[k];
  const compile = (v: unknown, at: string) => {
    const c = compileValueTree(v, at);
    if (c.errors.length) throw new Error(c.errors.join("; "));
    return c.tree;
  };
  const compileAction = (a: ActionSpec, at: string): ActionSpec & { compiled: Compiled } => {
    const compiled: Compiled = {};
    for (const k of ["targetId", "targetLabel", "actionType", "reason", "beforeState", "plannedAfterState", "rollback", "meta", "principals"] as const) {
      if (a[k] !== undefined) compiled[k] = compile(a[k], `${at}.${k}`);
    }
    return { ...a, compiled };
  };
  const p = spec.plan;
  const sources = (p.sources ?? [p]).map((src, i) => {
    const at = p.sources ? `plan.sources[${i}]` : "plan";
    const list = src.actions ?? [src.action!];
    return {
      when: "when" in src ? (src.when as z.infer<typeof conditions> | undefined) : undefined,
      optional: "optional" in src ? Boolean(src.optional) : false,
      from: { read: src.read, readOne: src.readOne, rows: src.rows, keyOrder: order(p.sources ? `sources.${i}` : "read") },
      steps: stepsOf(src),
      actions: list.map((a, j) => compileAction(a, src.actions ? `${at}.actions[${j}]` : `${at}.action`)),
    };
  });
  const collect = Object.entries(p.collect ?? {}).map(([name, c]) => [
    name,
    {
      when: c.when,
      optional: c.optional,
      unique: c.unique,
      from: { read: c.read, readOne: c.readOne, rows: c.rows, keyOrder: order(`collect.${name}`) },
      steps: c.steps ?? [],
      value: c.value as ColumnSpec | undefined,
    },
  ] as const);
  const writes = spec.apply.writes.map((w, i) => ({
    ...(compile({ method: w.method, path: w.path, body: w.body }, `apply.writes[${i}]`) as { method: string; path: string; body?: unknown }),
    when: w.when,
    forEach: w.forEach,
  }));
  const afterState = compile(spec.apply.afterState, "apply.afterState");

  return {
    apiVersion: "argus.automation/v1",
    id: spec.id,
    version: spec.version,
    name: spec.title,
    category: spec.category,
    riskLevel: spec.riskLevel,
    description: spec.summary,
    requiredPermissions: [...spec.permissions],
    recommendedSchedule: spec.schedule,
    recommendedMode: spec.recommendedMode,
    service: spec.service,
    icon: spec.icon as PluginIconKey,
    dataSource: spec.dataSource,
    tags: [...spec.tags],
    ...(spec.prerequisites ? { prerequisites: [...spec.prerequisites] } : {}),
    ...(spec.pairedReport ? { pairedReportId: spec.pairedReport } : {}),
    paramSchema: structuredClone(spec.params) as AutomationDefinition["paramSchema"],
    protects: [...spec.protects],

    async plan(transport, params, context?: AutomationPlanContext): Promise<AutomationPlanResult> {
      const at = now();
      const prot = context?.protected;
      const input = resolveInputs(spec.inputs, params, prot);
      // The protected accounts list: targets on it are never changed.
      const guarded = new Set<string>([
        ...(prot && spec.protects.includes("users") ? prot.users : []),
        ...(prot && spec.protects.includes("apps") ? prot.apps : []),
      ]);
      const env: ValueEnv = { now: at, params, tables: {} };
      const cache = new Map<string, { got: unknown; error?: string }>();
      // A list Graph cut off at the page cap. Lookups, collections and per-row reads decide
      // what is excluded or matched, so a partial one fails the plan; a partial main source
      // only means fewer candidates, so it plans and says so.
      let partialSource = false;
      const readList = async (path: string, strict = true): Promise<Row[]> => {
        const res = await transport.get<Row>(path);
        if (res.truncated) {
          if (strict) throw new Error(`Graph returned more items than Argus reads in one run for ${path.split("?")[0]}, so Argus did not plan from a partial list.`);
          partialSource = true;
        }
        return res.value;
      };

      /** Rows from a list read, one object, or a list field; `base` fields go on every row. */
      const fetchRows = async (from: RowsFrom, base: Row, strict = true): Promise<Row[]> => {
        if (from.read) return (await readList(buildGraphPath(from.read, at, from.keyOrder), strict)).map((r) => ({ ...r, ...base }));
        if (from.readOne) return [{ ...(await transport.getOne<Row>(renderTemplate(from.readOne, base))).data, ...base }];
        const items = getField(base, from.rows!);
        return (Array.isArray(items) ? items : []).map((value) => ({ value, ...base }));
      };

      /** One row through steps (until a `stats` barrier); null when a step drops it. */
      const stepRow = async (start: Row, steps: StepSpec[], lastEvaluate: number, offset: number, counted: { n: number }): Promise<Row | null> => {
        let r = start;
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i];
          if ("derive" in step) r = deriveFields(step.derive, r, env);
          else if ("evaluate" in step || "where" in step) {
            if (!matchesAll(r, "evaluate" in step ? step.evaluate : step.where, at)) return null;
          } else if ("fail" in step) {
            const hit = step.fail.find((f) => matchesAll(r, f.when, at));
            if (hit) throw new Error(renderTemplate(hit.message, r));
          } else if ("read" in step) {
            const rd = step.read;
            if (!matchesAll(r, rd.when, at)) continue;
            const path = renderTemplate(rd.path, r);
            // A cached read keeps its error, so every row that reads a failed path is marked, not just the first.
            let hit = rd.cache ? cache.get(path) : undefined;
            if (!hit) {
              try {
                hit = { got: rd.list ? await readList(path) : (await transport.getOne<Row>(path)).data };
              } catch (err) {
                if (!rd.onError) throw err;
                hit = { got: rd.onError === "skip" ? SKIP : rd.list ? [] : {} };
                if (rd.onError === "mark") hit.error = err instanceof Error ? err.message : String(err);
              }
              if (rd.cache) cache.set(path, hit);
            }
            if (hit.got === SKIP) return null;
            if (hit.error !== undefined) r = { ...r, [`${rd.as}Error`]: hit.error };
            r = { ...r, [rd.as]: hit.got };
          }
          if (offset + i === lastEvaluate) counted.n++;
        }
        return r;
      };

      /**
       * Run row steps: each row goes through them in turn (so per-row reads keep row order),
       * with `stats` as a barrier over all rows. Returns the rows left and how many passed the
       * last `evaluate` (all rows when there is none).
       */
      const runSteps = async (start: Row[], steps: StepSpec[]): Promise<{ rows: Row[]; seen: number }> => {
        const lastEvaluate = steps.map((st) => "evaluate" in st).lastIndexOf(true);
        const counted = { n: lastEvaluate < 0 ? start.length : 0 };
        let rows = start;
        let from = 0;
        while (from <= steps.length) {
          let to = steps.findIndex((st, i) => i >= from && "stats" in st);
          if (to < 0) to = steps.length;
          const part = steps.slice(from, to);
          const next: Row[] = [];
          for (const r of rows) {
            const out = await stepRow(r, part, lastEvaluate, from, counted);
            if (out) next.push(out);
          }
          rows = next;
          if (to < steps.length) {
            const st = steps[to] as { stats: Record<string, z.infer<typeof statSchema>> };
            const stats = computeStats(st.stats, rows, rows, at);
            rows = rows.map((r) => ({ ...r, stats }));
          }
          from = to + 1;
        }
        return { rows, seen: counted.n };
      };

      // Lookups: prior reads turned into tables.
      const sizes: Record<string, number> = {};
      for (const [name, l] of Object.entries(p.lookups ?? {})) {
        const table: Record<string, unknown> = {};
        for (const r of await readList(buildGraphPath(l.read, at, order(`lookups.${name}`)))) {
          if (!matchesAll({ ...r, input }, l.where, at)) continue;
          const k = getField(r, l.key);
          if (k === null || k === undefined || k === "") continue;
          table[l.ignoreCase ? String(k).toLowerCase() : String(k)] = r;
        }
        env.tables![name] = table;
        sizes[name] = Object.keys(table).length;
      }
      // Collections: rows gathered first, visible later as `lists.<name>`.
      const lists: Record<string, unknown[]> = {
        protected: prot && spec.protects.includes("users") ? [...prot.users] : [],
        protectedApps: prot && spec.protects.includes("apps") ? [...prot.apps] : [],
      };
      const counts: Record<string, number> = {};
      for (const [name, c] of collect) {
        let list: unknown[] = [];
        if (matchesAll({ input, lists }, c.when, at)) {
          let fetched: Row[] = [];
          try {
            fetched = await fetchRows(c.from, { input, lists });
          } catch (err) {
            if (!c.optional || isTransient(err)) throw err;
          }
          const { rows } = await runSteps(fetched, c.steps);
          list = c.value
            ? rows.flatMap((r) => computeValue(c.value!, r, {}, env) as unknown)
            : rows.map(({ input: _i, lists: _l, ...rest }) => rest);
          if (c.unique) list = [...new Set(list)];
        }
        lists[name] = list;
        counts[name] = list.length;
      }

      const stopVars = { input, lookups: sizes, counts };
      const stop = p.stop?.find((s) => matchesAll(stopVars, s.when, at));
      if (stop) return { evaluatedCount: 0, summary: renderTemplate(stop.summary, stopVars), actions: [] };

      const actions: PlannedAutomationAction[] = [];
      const actionRows: Row[] = [];
      const protectedHits: PlannedAutomationAction[] = [];
      let firstRow: Row | undefined;
      let evaluated = 0;
      for (const src of sources) {
        const base: Row = { input, lists };
        if (!matchesAll(base, src.when, at)) continue;
        let fetched: Row[];
        try {
          fetched = await fetchRows(src.from, base, false);
        } catch (err) {
          if (!src.optional || isTransient(err)) throw err;
          continue;
        }
        const { rows, seen } = await runSteps(fetched, src.steps);
        evaluated += seen;
        firstRow ??= rows[0];
        for (const row of rows) {
          for (const a of src.actions) {
            const items = a.forEach ? getField(row, a.forEach) : [undefined];
            for (const item of Array.isArray(items) ? items : []) {
              let ctx = a.forEach ? { ...row, item } : row;
              ctx = deriveFields(a.derive, ctx, env);
              if (!matchesAll(ctx, a.when, at)) continue;
              const planned = planAction(a, ctx, env);
              if (guarded.size && !planned.reportOnly && principalsOf(a, planned, ctx, env).some((x) => guarded.has(x))) {
                protectedHits.push(planned);
                continue;
              }
              actions.push(planned);
              actionRows.push(ctx);
            }
          }
        }
      }

      if (p.evaluated) {
        const v = getField({ input, lists, row: firstRow ?? {} }, p.evaluated);
        evaluated = Array.isArray(v) ? v.length : Number(v) || 0;
      }
      const byType: Record<string, number> = {};
      for (const a of actions) byType[a.actionType] = (byType[a.actionType] ?? 0) + 1;
      const vars = { count: actions.length, targets: new Set(actions.map((a) => a.targetId)).size, evaluated, byType, row: actionRows[0] ?? {}, counts, input };
      const hit = p.summary.cases?.find((c) => matchesAll(vars, c.when, at));
      let summary = renderTemplate(hit ? hit.text : actions.length ? p.summary.some : p.summary.none, vars);
      if (partialSource) summary += " Graph returned more items than Argus reads in one run, so only the first part was checked.";
      if (protectedHits.length) {
        const n = new Set(protectedHits.map((a) => a.targetId)).size;
        summary += ` Skipped ${n} protected target${n === 1 ? "" : "s"} (Settings → Protected accounts).`;
        if (prot?.mode !== "skip") actions.push(...protectedHits.map(protectedSkip));
      }
      return { evaluatedCount: evaluated, summary, actions };
    },

    async apply(transport, plannedAction, params): Promise<AutomationApplyResult> {
      const at = now();
      const input = resolveInputs(spec.inputs, params);
      const env: ValueEnv = { now: at, params };
      const row = { ...plannedAction, input } as Row;
      if (spec.apply.require && !matchesAll(row, spec.apply.require.when, at)) throw new Error(spec.apply.require.message);
      const completed: string[] = [];
      for (const w of writes) {
        if (!matchesAll(row, w.when, at)) continue;
        const items = w.forEach ? getField(row, w.forEach) : [undefined];
        for (const item of Array.isArray(items) ? items : []) {
          const ctx = w.forEach ? { ...row, item } : row;
          const path = String(renderValue(w.path, ctx, env));
          const body = w.body === undefined ? undefined : renderValue(w.body, ctx, env);
          try {
            if (w.method === "PATCH") await transport.patch(path, body);
            else if (w.method === "POST") await transport.post(path, body);
            else await transport.delete(path);
          } catch (err) {
            // Nothing landed yet: an ordinary failure. Otherwise the tenant changed.
            if (completed.length === 0) throw err;
            throw new PartialApplyError(completed, `${w.method} ${path}`, err);
          }
          completed.push(`${w.method} ${path}`);
        }
      }
      return {
        afterState: renderValue(afterState, row, env) as Record<string, unknown>,
        rollbackPayload: plannedAction.rollbackPayload ?? null,
      };
    },
  };
}

/** The lower-cased IDs / UPNs an action changes: `principals`, or its target ID and label. */
function principalsOf(a: ActionSpec & { compiled: Compiled }, planned: PlannedAutomationAction, row: Row, env: ValueEnv): string[] {
  const raw = "principals" in a.compiled ? renderValue(a.compiled.principals, row, env, { targetId: planned.targetId, targetLabel: planned.targetLabel }) : [planned.targetId, planned.targetLabel];
  return (Array.isArray(raw) ? raw : [raw])
    .flat()
    .map((x) => String(x ?? "").trim().toLowerCase())
    .filter(Boolean);
}

/** A planned change on a protected target, shown as a skipped, report-only line. */
function protectedSkip(a: PlannedAutomationAction): PlannedAutomationAction {
  return {
    targetType: a.targetType,
    targetId: a.targetId,
    targetLabel: a.targetLabel,
    actionType: "skip_protected",
    reason: `On the protected accounts list in Settings, so Argus did not plan ${a.actionType}.`,
    beforeState: a.beforeState,
    reportOnly: true,
    meta: { skippedActionType: a.actionType },
  };
}

function planAction(a: ActionSpec & { compiled: Compiled }, row: Row, env: ValueEnv): PlannedAutomationAction {
  const c = a.compiled;
  const out: Record<string, unknown> = {};
  out.targetId = String(renderValue(c.targetId, row, env, out));
  out.targetLabel = String(renderValue(c.targetLabel, row, env, out));
  const planned: PlannedAutomationAction = {
    targetType: a.targetType,
    targetId: out.targetId as string,
    targetLabel: out.targetLabel as string,
    actionType: String(renderValue(c.actionType, row, env, out)),
    reason: String(renderValue(c.reason, row, env, out)),
    beforeState: renderValue(c.beforeState, row, env, out) as Record<string, unknown>,
  };
  if (a.reportOnly) planned.reportOnly = true;
  if (a.irreversible) planned.irreversible = true;
  if ("plannedAfterState" in c) planned.plannedAfterState = renderValue(c.plannedAfterState, row, env, out) as Record<string, unknown>;
  if ("rollback" in c) planned.rollbackPayload = (c.rollback === null ? null : renderValue(c.rollback, row, env, out)) as AutomationRollbackSpec | null;
  if ("meta" in c) planned.meta = renderValue(c.meta, row, env, out) as Record<string, unknown>;
  return planned;
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/** Query keys of every read as written (Zod does not keep input order), so request strings stay exact. */
function readKeyOrders(raw: unknown): Record<string, string[]> {
  const plan = (raw as { plan?: { read?: object; lookups?: Record<string, { read?: object }>; sources?: { read?: object }[] } }).plan ?? {};
  const out: Record<string, string[]> = { read: Object.keys(plan.read ?? {}) };
  for (const [n, l] of Object.entries(plan.lookups ?? {})) out[`lookups.${n}`] = Object.keys(l?.read ?? {});
  for (const [n, c] of Object.entries((plan as { collect?: Record<string, { read?: object }> }).collect ?? {})) out[`collect.${n}`] = Object.keys(c?.read ?? {});
  (plan.sources ?? []).forEach((s, i) => (out[`sources.${i}`] = Object.keys(s?.read ?? {})));
  return out;
}

/** Load every `automations/*.yaml`. Invalid files are quarantined (and fail `plugin:validate`). */
export function loadYamlAutomations(dirOverride?: string, opts: { now?: () => Date } = {}): {
  entries: YamlAutomationEntry[];
  quarantined: QuarantinedPlugin[];
} {
  const dir = dirOverride ?? process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR ?? BUILTIN_AUTOMATIONS_DIR;
  if (!existsSync(dir)) {
    // A test may point at a folder that isn't there; the built-in folder must exist.
    if (dirOverride !== undefined) return { entries: [], quarantined: [] };
    console.error(`[argus] built-in automations folder not found: ${dir} (set ARGUS_BUILTIN_AUTOMATIONS_DIR or start Argus from its install folder)`);
    return { entries: [], quarantined: [{ id: "automations", file: dir, errors: [`built-in automations folder not found: ${dir}`] }] };
  }
  const entries: YamlAutomationEntry[] = [];
  const quarantined: QuarantinedPlugin[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/i.test(name)) continue;
    const file = join(dir, name);
    const stem = name.replace(/\.ya?ml$/i, "");
    try {
      const raw = parseYaml(readFileSync(file, "utf8"));
      const parsed = yamlAutomationSchema.safeParse(raw);
      if (!parsed.success) {
        quarantined.push({ id: stem, file, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "automation"}: ${i.message}`) });
        continue;
      }
      if (parsed.data.id !== stem) {
        quarantined.push({ id: stem, file, errors: [`file name must be ${parsed.data.id}.yaml (matches id)`] });
        continue;
      }
      entries.push({ definition: buildYamlAutomation(parsed.data, { readKeyOrders: readKeyOrders(raw), now: opts.now }), spec: parsed.data, file });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
