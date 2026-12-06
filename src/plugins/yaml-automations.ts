import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { PluginIconKey } from "@/services/reports/types";
import type { AutomationRollbackSpec } from "@/db/schema";
import type {
  AutomationApplyResult,
  AutomationDefinition,
  AutomationPlanResult,
  PlannedAutomationAction,
} from "@/services/automations/types";
import type { QuarantinedPlugin } from "./declarative";
import {
  buildGraphPath,
  columnSchema,
  compileValueTree,
  conditionSchema,
  deriveFields,
  graphQuerySchema,
  matchesAll,
  renderTemplate,
  renderValue,
  type Row,
  type ValueEnv,
} from "./tools";

/**
 * Catalog automations written in YAML (`automations/<id>.yaml`).
 *
 * Like the YAML reports, an automation only wires shared tools together:
 *
 *   inputs:  job params, normalised (numbers with a minimum, lists, flags)
 *   plan:    read → derive → evaluate (rows that count) → where (rows that need a change)
 *            → one action per row, built from a value tree → summary
 *   apply:   the writes for one action, then its after-state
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
  z.object({ list: z.string().regex(NAME), default: z.array(z.string()).default([]) }).strict(),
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
  })
  .strict();

const rollbackSchema = z
  .object({ method: z.enum(["POST", "PATCH", "DELETE"]), path: z.string().min(2).max(300), body: tree.optional(), description: z.string().min(1).max(300) })
  .strict();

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
    params: z.array(paramFieldSchema).max(20).default([]),
    inputs: z.record(z.string().regex(NAME), inputSchema).default({}),

    plan: z
      .object({
        read: graphQuerySchema,
        /** Fields computed on every row first (later ones see earlier ones). */
        derive: columns.optional(),
        /** Rows that are looked at (and counted as evaluated). */
        evaluate: z.array(conditionSchema).max(8).optional(),
        /** Evaluated rows that need a change: one action each. */
        where: z.array(conditionSchema).max(8).optional(),
        /** One more read per action row (e.g. the user's current state), visible as `<as>.*`. */
        readEach: z.object({ path: z.string().min(2).max(300), as: z.string().regex(NAME) }).strict().optional(),
        action: z
          .object({
            targetType: z.string().min(1),
            targetId: tree,
            targetLabel: tree,
            /** A fixed action type, or a value tree (e.g. `$if` on a mode). */
            actionType: tree,
            reason: tree,
            beforeState: tree,
            plannedAfterState: tree.optional(),
            rollback: z.union([rollbackSchema, z.object({ $if: z.unknown(), then: rollbackSchema, else: rollbackSchema }).strict()]).optional(),
            irreversible: z.literal(true).optional(),
            reportOnly: z.literal(true).optional(),
            meta: tree.optional(),
          })
          .strict(),
        /** Plan summary; templates see `count` (actions), `evaluated` and `input`. */
        summary: z.object({ some: z.string().min(1), none: z.string().min(1) }).strict(),
      })
      .strict(),
    apply: z
      .object({
        /** Sent in order for each action; templates see the action (`targetId`, `meta.*`, …) and `input`. */
        writes: z.array(writeSchema).min(1).max(6),
        afterState: tree,
      })
      .strict(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const a = spec.plan.action;
    if (!a.rollback && !a.irreversible && !a.reportOnly) {
      ctx.addIssue({ code: "custom", path: ["plan", "action"], message: "an action needs a rollback, or irreversible: true" });
    }
  });

export type YamlAutomationSpec = z.infer<typeof yamlAutomationSchema>;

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

export function resolveInputs(specs: YamlAutomationSpec["inputs"], params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, s] of Object.entries(specs)) {
    if ("number" in s) {
      const v = params[s.number];
      const n = typeof v === "number" ? v : Number(v);
      out[name] = Number.isFinite(n) ? Math.max(s.min, Math.round(n)) : s.default;
    } else if ("list" in s) {
      out[name] = listOf(params[s.list], s.default);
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

/** Compile a validated spec into a catalog automation. `now` is injectable for tests. */
export function buildYamlAutomation(
  spec: YamlAutomationSpec,
  opts: { readKeyOrder?: string[]; now?: () => Date } = {},
): AutomationDefinition {
  const now = opts.now ?? (() => new Date());
  const compile = (v: unknown, at: string) => {
    const c = compileValueTree(v, at);
    if (c.errors.length) throw new Error(c.errors.join("; "));
    return c.tree;
  };
  const a = spec.plan.action;
  const action = {
    targetId: compile(a.targetId, "plan.action.targetId"),
    targetLabel: compile(a.targetLabel, "plan.action.targetLabel"),
    reason: compile(a.reason, "plan.action.reason"),
    actionType: compile(a.actionType, "plan.action.actionType"),
    beforeState: compile(a.beforeState, "plan.action.beforeState"),
    plannedAfterState: a.plannedAfterState === undefined ? undefined : compile(a.plannedAfterState, "plan.action.plannedAfterState"),
    rollback: a.rollback ? compile(a.rollback, "plan.action.rollback") : undefined,
    meta: a.meta === undefined ? undefined : compile(a.meta, "plan.action.meta"),
  };
  const writes = spec.apply.writes.map((w, i) => ({
    ...(compile({ method: w.method, path: w.path, body: w.body }, `apply.writes[${i}]`) as { method: string; path: string; body?: unknown }),
    when: w.when,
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
    ...(spec.pairedReport ? { pairedReportId: spec.pairedReport } : {}),
    paramSchema: structuredClone(spec.params) as AutomationDefinition["paramSchema"],

    async plan(transport, params): Promise<AutomationPlanResult> {
      const at = now();
      const input = resolveInputs(spec.inputs, params);
      const env: ValueEnv = { now: at, params };
      const res = await transport.get<Row>(buildGraphPath(spec.plan.read, at, opts.readKeyOrder));
      const actions: PlannedAutomationAction[] = [];
      let evaluated = 0;
      for (const raw of res.value) {
        let row = deriveFields(spec.plan.derive, { ...raw, input }, env);
        if (!matchesAll(row, spec.plan.evaluate, at)) continue;
        evaluated++;
        if (!matchesAll(row, spec.plan.where, at)) continue;
        if (spec.plan.readEach) {
          const path = renderTemplate(spec.plan.readEach.path, row);
          row = { ...row, [spec.plan.readEach.as]: (await transport.getOne<Row>(path)).data };
        }
        const out: Record<string, unknown> = {};
        out.targetId = String(renderValue(action.targetId, row, env, out));
        out.targetLabel = String(renderValue(action.targetLabel, row, env, out));
        const planned: PlannedAutomationAction = {
          targetType: a.targetType,
          targetId: out.targetId as string,
          targetLabel: out.targetLabel as string,
          actionType: String(renderValue(action.actionType, row, env, out)),
          reason: String(renderValue(action.reason, row, env, out)),
          beforeState: renderValue(action.beforeState, row, env, out) as Record<string, unknown>,
        };
        if (a.reportOnly) planned.reportOnly = true;
        if (a.irreversible) planned.irreversible = true;
        if (action.plannedAfterState !== undefined) planned.plannedAfterState = renderValue(action.plannedAfterState, row, env, out) as Record<string, unknown>;
        if (action.rollback) planned.rollbackPayload = renderValue(action.rollback, row, env, out) as AutomationRollbackSpec;
        if (action.meta !== undefined) planned.meta = renderValue(action.meta, row, env, out) as Record<string, unknown>;
        actions.push(planned);
      }
      const vars = { count: actions.length, evaluated, input };
      return {
        evaluatedCount: evaluated,
        summary: renderTemplate(actions.length ? spec.plan.summary.some : spec.plan.summary.none, vars),
        actions,
      };
    },

    async apply(transport, plannedAction, params): Promise<AutomationApplyResult> {
      const at = now();
      const input = resolveInputs(spec.inputs, params);
      const env: ValueEnv = { now: at, params };
      const row = { ...plannedAction, input } as Row;
      for (const w of writes) {
        if (!matchesAll(row, w.when, at)) continue;
        const path = String(renderValue(w.path, row, env));
        const body = w.body === undefined ? undefined : renderValue(w.body, row, env);
        if (w.method === "PATCH") await transport.patch(path, body);
        else if (w.method === "POST") await transport.post(path, body);
        else await transport.delete(path);
      }
      return {
        afterState: renderValue(afterState, row, env) as Record<string, unknown>,
        rollbackPayload: plannedAction.rollbackPayload ?? null,
      };
    },
  };
}

function parseYaml(raw: string): unknown {
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse?: (s: string) => unknown } } }).Bun?.YAML?.parse;
  if (typeof bunYaml === "function") return bunYaml(raw);
  throw new Error("YAML parsing requires Bun runtime");
}

/** Load every `automations/*.yaml`. Invalid files are quarantined (and fail `plugin:validate`). */
export function loadYamlAutomations(dirOverride?: string, opts: { now?: () => Date } = {}): {
  entries: YamlAutomationEntry[];
  quarantined: QuarantinedPlugin[];
} {
  const dir = dirOverride ?? process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR ?? BUILTIN_AUTOMATIONS_DIR;
  if (!existsSync(dir)) return { entries: [], quarantined: [] };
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
      const readKeyOrder = Object.keys((raw as { plan?: { read?: object } }).plan?.read ?? {});
      entries.push({ definition: buildYamlAutomation(parsed.data, { readKeyOrder, now: opts.now }), spec: parsed.data, file });
    } catch (err) {
      quarantined.push({ id: stem, file, errors: [err instanceof Error ? err.message : String(err)] });
    }
  }
  return { entries, quarantined };
}
