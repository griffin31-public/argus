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

/** Why one row passed or failed one test. `uncertain`: it failed only because a value the test needs is missing. */
export interface ConditionExplanation {
  result: "pass" | "fail" | "uncertain";
  reason: string;
  /** Fields with no value, when `uncertain`. */
  missing: string[];
}

const missingValue = (v: unknown) => v === null || v === undefined || v === "";

function show(v: unknown): string {
  const text = Array.isArray(v) ? v.map((x) => String(x)).join(", ") : typeof v === "string" ? `"${v}"` : String(v);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

const list = (xs: readonly unknown[]) => xs.map(show).join(", ");

/** Plain words for one leaf test and the value it saw. */
function describe(c: Condition, f: string, v: unknown, pass: boolean, row: Row, now: Date, ctx: FieldContext): string {
  const is = missingValue(v) ? `${f} is missing` : `${f} is ${show(v)}`;
  if (c.equals !== undefined) return pass ? is : `${is}, not ${show(c.equals)}`;
  if (c.notEquals !== undefined) return pass ? `${is}, not ${show(c.notEquals)}` : is;
  if (c.in) return pass ? is : `${is}, not one of ${list(c.in)}`;
  if (c.notIn) return pass ? `${is}, not one of ${list(c.notIn)}` : is;
  if (c.inList !== undefined) return pass ? `${is}, which is in ${c.inList}` : `${is}, which is not in ${c.inList}`;
  if (c.notInList !== undefined) return pass ? `${is}, which is not in ${c.notInList}` : `${is}, which is in ${c.notInList}`;
  if (c.sameAs !== undefined) return pass ? `${f} is the same as ${c.sameAs}` : `${f} differs from ${c.sameAs}`;
  if (c.notSameAs !== undefined) return pass ? `${f} differs from ${c.notSameAs}` : `${f} is the same as ${c.notSameAs}`;
  if (c.isEmpty) return pass ? `${f} is empty` : `${f} is set`;
  if (c.notEmpty) return pass ? `${f} is set` : `${f} is empty`;
  if (c.exists) return pass ? `${f} is set` : `${f} is missing`;
  if (c.versionBelow !== undefined) {
    const min = getField(row, c.versionBelow, ctx);
    return `${is}, ${pass ? "below" : "not below"} ${show(min)}`;
  }
  if (c.truthy || c.falsy) return is;
  if (c.contains !== undefined) return `${f} ${pass ? "contains" : "doesn't contain"} ${show(c.contains)}`;
  if (c.notContains !== undefined) return `${f} ${pass ? "doesn't contain" : "contains"} ${show(c.notContains)}`;
  if (c.matches !== undefined) return `${f} ${pass ? "matches" : "doesn't match"} /${c.matches}/`;
  if (c.notMatches !== undefined) return `${f} ${pass ? "doesn't match" : "matches"} /${c.notMatches}/`;
  const numeric: [keyof Condition, string, string][] = [
    ["greaterThan", "over", "not over"],
    ["atLeast", "at least", "under"],
    ["lessThan", "under", "not under"],
    ["atMost", "at most", "over"],
  ];
  for (const [k, yes, no] of numeric) {
    const t = c[k] as number | string | undefined;
    if (t !== undefined) return `${is}, ${pass ? yes : no} ${typeof t === "number" ? t : show(getField(row, t, ctx))}`;
  }
  if (missingValue(v)) return `${f} is missing (counted as a match)`;
  const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
  if (Number.isNaN(t)) return `${f} is not a date`;
  const days = Math.floor((now.getTime() - t) / DAY_MS);
  const ago = `${f} was ${days} day${days === 1 ? "" : "s"} ago`;
  if (c.withinDays !== undefined) return `${ago} (${pass ? "within" : "more than"} ${c.withinDays})`;
  if (c.olderThanDays !== undefined) return `${ago} (${pass ? `${c.olderThanDays} or more` : `under ${c.olderThanDays}`})`;
  return `${ago} (${pass ? `over ${c.moreThanDays}` : `${c.moreThanDays} or less`})`;
}

/** Fields a leaf test reads besides its own value (the other side of a comparison). */
function otherFields(c: Condition): string[] {
  const targets = [c.inList, c.notInList, c.sameAs, c.notSameAs, c.versionBelow];
  for (const k of ["greaterThan", "atLeast", "lessThan", "atMost"] as const) {
    if (typeof c[k] === "string") targets.push(c[k] as string);
  }
  return targets.filter((t): t is string => t !== undefined);
}

/** Tests where a missing value is itself the answer, never a reason to be unsure. */
const answersMissing = (c: Condition) => Boolean(c.isEmpty || c.notEmpty || c.exists || c.falsy || c.orMissing);

/**
 * `testCondition` with its reason. The result always agrees with
 * `testCondition` (pass = true); a failure is `uncertain` instead of `fail`
 * when the row has no value for a field the test needs.
 */
export function explainCondition(row: Row, c: Condition, now: Date, ctx: FieldContext = {}): ConditionExplanation {
  const pass = testCondition(row, c, now, ctx);
  if (c.any || c.all) {
    const parts = (c.any ?? c.all)!.map((x) => explainCondition(row, x, now, ctx));
    if (c.all) {
      if (pass) return { result: "pass", reason: parts.map((p) => p.reason).join("; "), missing: [] };
      const failed = parts.find((p) => p.result === "fail");
      if (failed) return failed;
    } else {
      if (pass) return parts.find((p) => p.result === "pass")!;
      if (!parts.some((p) => p.result === "uncertain")) {
        return { result: "fail", reason: parts.map((p) => p.reason).join("; "), missing: [] };
      }
    }
    const unsure = parts.filter((p) => p.result === "uncertain");
    return { result: "uncertain", reason: unsure.map((p) => p.reason).join("; "), missing: [...new Set(unsure.flatMap((p) => p.missing))] };
  }

  const name = c.fields ? c.fields.join(" or ") : c.field!;
  const v = c.fields ? coalesce(row, c.fields, ctx) : getField(row, c.field!, ctx);
  if (!pass && !answersMissing(c)) {
    const missing = [
      ...(missingValue(v) ? (c.fields ?? [c.field!]) : []),
      ...otherFields(c).filter((f) => missingValue(getField(row, f, ctx))),
    ];
    if (missing.length > 0) return { result: "uncertain", reason: `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing`, missing };
  }
  return { result: pass ? "pass" : "fail", reason: describe(c, name, v, pass, row, now, ctx), missing: [] };
}
