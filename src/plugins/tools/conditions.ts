import { z } from "zod";
import { coalesce, getField, isEmpty, type FieldContext, type Row } from "./fields";

/**
 * `where` tests shared by reports and automations. Each test names a field and
 * exactly one check. Values are compared as-is; `contains` is case-insensitive.
 */
const FIELD_RE = /^@?[A-Za-z_][A-Za-z0-9_]*(?:\[\])?(?:\.[A-Za-z_@][A-Za-z0-9_]*(?:\[\])?)*$/;
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const conditionSchema = z
  .object({
    field: z.string().regex(FIELD_RE).optional(),
    /** Several fields: the first non-empty one is tested (e.g. last sign-in, else created). */
    fields: z.array(z.string().regex(FIELD_RE)).min(1).max(5).optional(),
    equals: scalar.optional(),
    notEquals: scalar.optional(),
    in: z.array(scalar).min(1).optional(),
    notIn: z.array(scalar).min(1).optional(),
    isEmpty: z.literal(true).optional(),
    notEmpty: z.literal(true).optional(),
    truthy: z.literal(true).optional(),
    falsy: z.literal(true).optional(),
    contains: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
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
  .refine((c) => Boolean(c.field) !== Boolean(c.fields), "a test needs exactly one of `field` or `fields`")
  .refine(
    (c) =>
      ["equals", "notEquals", "in", "notIn", "isEmpty", "notEmpty", "truthy", "falsy", "contains", "withinDays", "olderThanDays", "moreThanDays"].filter(
        (k) => (c as Record<string, unknown>)[k] !== undefined,
      ).length === 1,
    "each test needs exactly one check",
  );

export type Condition = z.infer<typeof conditionSchema>;

const DAY_MS = 86_400_000;

export function testCondition(row: Row, c: Condition, now: Date, ctx: FieldContext = {}): boolean {
  const v = c.fields ? coalesce(row, c.fields, ctx) : getField(row, c.field!, ctx);
  if (c.equals !== undefined) return v === c.equals;
  if (c.notEquals !== undefined) return v !== c.notEquals;
  if (c.in) return c.in.includes(v as never);
  if (c.notIn) return !c.notIn.includes(v as never);
  if (c.isEmpty) return isEmpty(v);
  if (c.notEmpty) return !isEmpty(v);
  if (c.truthy) return Boolean(v);
  if (c.falsy) return !v;
  if (c.contains !== undefined) {
    const needles = (Array.isArray(c.contains) ? c.contains : [c.contains]).map((n) => n.toLowerCase());
    const hay = Array.isArray(v) ? v.map((x) => String(x).toLowerCase()) : [String(v ?? "").toLowerCase()];
    return needles.some((n) => hay.some((h) => h.includes(n)));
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
