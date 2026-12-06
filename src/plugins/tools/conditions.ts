import { z } from "zod";
import { coalesce, FIELD_PATH_RE, getField, isEmpty, type FieldContext, type Row } from "./fields";

/**
 * `where` tests shared by reports and automations. Each test names a field and
 * exactly one check, or groups other tests with `any` / `all`. Values are
 * compared as-is unless `ignoreCase` is set; `contains` is always case-insensitive.
 */
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** A number, or the path of a field holding the number to compare with. */
const numberOrField = z.union([z.number(), z.string().regex(FIELD_PATH_RE)]);

const CHECKS = [
  "equals",
  "notEquals",
  "in",
  "notIn",
  "inList",
  "notInList",
  "sameAs",
  "notSameAs",
  "isEmpty",
  "notEmpty",
  "exists",
  "truthy",
  "falsy",
  "contains",
  "notContains",
  "matches",
  "notMatches",
  "greaterThan",
  "atLeast",
  "lessThan",
  "atMost",
  "versionBelow",
  "withinDays",
  "olderThanDays",
  "moreThanDays",
] as const;

export interface Condition {
  field?: string;
  fields?: string[];
  any?: Condition[];
  all?: Condition[];
  equals?: string | number | boolean | null;
  notEquals?: string | number | boolean | null;
  in?: (string | number | boolean | null)[];
  notIn?: (string | number | boolean | null)[];
  inList?: string;
  notInList?: string;
  sameAs?: string;
  notSameAs?: string;
  ignoreCase?: true;
  isEmpty?: true;
  notEmpty?: true;
  exists?: true;
  versionBelow?: string;
  truthy?: true;
  falsy?: true;
  contains?: string | string[];
  notContains?: string | string[];
  matches?: string;
  notMatches?: string;
  greaterThan?: number | string;
  atLeast?: number | string;
  lessThan?: number | string;
  atMost?: number | string;
  withinDays?: number;
  olderThanDays?: number;
  moreThanDays?: number;
  orMissing?: true;
}

const regex = z.string().min(1).max(200).refine((v) => {
  try {
    new RegExp(v);
    return true;
  } catch {
    return false;
  }
}, "not a valid regular expression");

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z
    .object({
      field: z.string().regex(FIELD_PATH_RE).optional(),
      /** Several fields: the first non-empty one is tested (e.g. last sign-in, else created). */
      fields: z.array(z.string().regex(FIELD_PATH_RE)).min(1).max(5).optional(),
      /** At least one of these tests passes. */
      any: z.array(conditionSchema).min(1).max(8).optional(),
      /** Every one of these tests passes (to nest inside `any`). */
      all: z.array(conditionSchema).min(1).max(8).optional(),
      equals: scalar.optional(),
      notEquals: scalar.optional(),
      in: z.array(scalar).min(1).optional(),
      notIn: z.array(scalar).min(1).optional(),
      /** Like in / notIn, with the list read from a field (e.g. `input.excluded`). */
      inList: z.string().regex(FIELD_PATH_RE).optional(),
      notInList: z.string().regex(FIELD_PATH_RE).optional(),
      /** Equal to (or different from) another field's value. */
      sameAs: z.string().regex(FIELD_PATH_RE).optional(),
      notSameAs: z.string().regex(FIELD_PATH_RE).optional(),
      /** equals / notEquals / in / notIn / inList / notInList / sameAs / notSameAs compare text without case. */
      ignoreCase: z.literal(true).optional(),
      isEmpty: z.literal(true).optional(),
      notEmpty: z.literal(true).optional(),
      /** Not null/undefined (an empty list or text still exists). */
      exists: z.literal(true).optional(),
      /** A dotted version (e.g. 10.0.19045) lower than the version in this field. */
      versionBelow: z.string().regex(FIELD_PATH_RE).optional(),
      truthy: z.literal(true).optional(),
      falsy: z.literal(true).optional(),
      contains: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
      notContains: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
      /** Case-insensitive regular expression test on the text value. */
      matches: regex.optional(),
      notMatches: regex.optional(),
      greaterThan: numberOrField.optional(),
      atLeast: numberOrField.optional(),
      lessThan: numberOrField.optional(),
      atMost: numberOrField.optional(),
      /** Age in days is at most N. */
      withinDays: z.number().min(0).max(3650).optional(),
      /** Age in days is at least N. */
      olderThanDays: z.number().min(0).max(3650).optional(),
      /** Age in days is strictly more than N. */
      moreThanDays: z.number().min(0).max(3650).optional(),
      /** With a days test: a missing or unparseable date passes instead of failing. */
      orMissing: z.literal(true).optional(),
    })
    .strict()
    .refine((c) => {
      const sources = [c.field, c.fields, c.any, c.all].filter((x) => x !== undefined).length;
      return sources === 1;
    }, "a test needs exactly one of `field`, `fields`, `any` or `all`")
    .refine((c) => {
      const checks = CHECKS.filter((k) => (c as Record<string, unknown>)[k] !== undefined).length;
      return c.any || c.all ? checks === 0 : checks === 1;
    }, "each test needs exactly one check (none for any/all)"),
);

const DAY_MS = 86_400_000;

/** Numeric dotted-version compare: <0, 0 or >0. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const pb = b.split(".").map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function same(a: unknown, b: unknown, ignoreCase?: true): boolean {
  if (ignoreCase && typeof a === "string" && typeof b === "string") return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

function compareTo(row: Row, target: number | string, ctx: FieldContext): number {
  return typeof target === "number" ? target : Number(getField(row, target, ctx));
}

export function testCondition(row: Row, c: Condition, now: Date, ctx: FieldContext = {}): boolean {
  if (c.any) return c.any.some((x) => testCondition(row, x, now, ctx));
  if (c.all) return c.all.every((x) => testCondition(row, x, now, ctx));
  const v = c.fields ? coalesce(row, c.fields, ctx) : getField(row, c.field!, ctx);
  if (c.equals !== undefined) return same(v, c.equals, c.ignoreCase);
  if (c.notEquals !== undefined) return !same(v, c.notEquals, c.ignoreCase);
  if (c.in) return c.in.some((x) => same(v, x, c.ignoreCase));
  if (c.notIn) return !c.notIn.some((x) => same(v, x, c.ignoreCase));
  if (c.inList !== undefined || c.notInList !== undefined) {
    const list = getField(row, (c.inList ?? c.notInList)!, ctx);
    const hit = Array.isArray(list) && v !== undefined && v !== null && list.some((x) => same(v, x, c.ignoreCase));
    return c.inList !== undefined ? hit : !hit;
  }
  if (c.sameAs !== undefined) return same(v, getField(row, c.sameAs, ctx), c.ignoreCase);
  if (c.notSameAs !== undefined) return !same(v, getField(row, c.notSameAs, ctx), c.ignoreCase);
  if (c.isEmpty) return isEmpty(v);
  if (c.notEmpty) return !isEmpty(v);
  if (c.exists) return v !== null && v !== undefined;
  if (c.versionBelow !== undefined) {
    const min = getField(row, c.versionBelow, ctx);
    if (isEmpty(v) || isEmpty(min)) return false;
    return compareVersions(String(v), String(min)) < 0;
  }
  if (c.truthy) return Boolean(v);
  if (c.falsy) return !v;
  if (c.contains !== undefined || c.notContains !== undefined) {
    const want = (c.contains ?? c.notContains)!;
    const needles = (Array.isArray(want) ? want : [want]).map((n) => n.toLowerCase());
    const hay = Array.isArray(v) ? v.map((x) => String(x).toLowerCase()) : [String(v ?? "").toLowerCase()];
    const hit = needles.some((n) => hay.some((h) => h.includes(n)));
    return c.contains !== undefined ? hit : !hit;
  }
  if (c.matches !== undefined) return new RegExp(c.matches, "i").test(String(v ?? ""));
  if (c.notMatches !== undefined) return !new RegExp(c.notMatches, "i").test(String(v ?? ""));
  if (c.greaterThan !== undefined || c.atLeast !== undefined || c.lessThan !== undefined || c.atMost !== undefined) {
    // A missing value never passes a numeric test (as `undefined > 5` is false).
    if (v === null || v === undefined || v === "") return false;
    const n = Number(v);
    if (c.greaterThan !== undefined) return n > compareTo(row, c.greaterThan, ctx);
    if (c.atLeast !== undefined) return n >= compareTo(row, c.atLeast, ctx);
    if (c.lessThan !== undefined) return n < compareTo(row, c.lessThan, ctx);
    return n <= compareTo(row, c.atMost!, ctx);
  }
  const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
  if (Number.isNaN(t)) return Boolean(c.orMissing);
  const age = (now.getTime() - t) / DAY_MS;
  if (c.withinDays !== undefined) return age <= c.withinDays;
  if (c.olderThanDays !== undefined) return age >= c.olderThanDays;
  return age > c.moreThanDays!;
}

/** All tests pass (an empty list passes). */
export function matchesAll(row: Row, conditions: readonly Condition[] | undefined, now: Date, ctx: FieldContext = {}): boolean {
  return (conditions ?? []).every((c) => testCondition(row, c, now, ctx));
}
