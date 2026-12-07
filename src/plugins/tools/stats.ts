import { z } from "zod";
import { htmlToText } from "./columns";
import { conditionSchema, matchesAll, type Condition } from "./conditions";
import { coalesce, FIELD_PATH_RE, getField, isEmpty, type Row } from "./fields";

/**
 * Template variables computed over the rows. Each stat reads `all` rows
 * (default), only the report's `matched` rows, or the `input` rows as fetched
 * (before unpivot / keep / unnest), optionally narrowed by its own `where`, or
 * by `prefer` (narrow only when some rows pass). Stats run in order, so later
 * ones can use earlier ones. A stat whose name starts with `_` is a helper and
 * is left out of the variables.
 */
const scope = z.enum(["all", "matched", "input"]).default("all");
const where = z.array(conditionSchema).max(6).optional();
const prefer = z.array(conditionSchema).max(4).optional();
const field = z.string().regex(FIELD_PATH_RE);
const name = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const round = z.literal(true).optional();

export const statSchema = z.union([
  z.object({ count: scope, where, prefer }).strict(),
  z.object({ distinct: field, from: scope, where, includeEmpty: z.literal(true).optional() }).strict(),
  z
    .object({
      list: z.union([field, z.array(field).min(1)]),
      from: scope,
      where,
      limit: z.number().int().min(1).max(50).default(5),
      unique: z.literal(true).optional(),
      itemDefault: z.string().optional(),
      separator: z.string().max(10).default(", "),
      empty: z.string().default("none"),
    })
    .strict(),
  z
    .object({
      breakdown: field,
      from: scope,
      where,
      default: z.string().default("other"),
      separator: z.string().max(10).default(", "),
      /** Text when there is nothing to break down (default ""). */
      empty: z.string().optional(),
    })
    .strict(),
  z.object({ sum: field, from: scope, where, prefer, round }).strict(),
  /** One row's value: row `index` (0 = first, -1 = last) of the scope. Arrays are joined. */
  z
    .object({
      pick: field,
      from: scope,
      index: z.number().int().min(-50).max(50).default(0),
      default: z.union([z.string(), z.number()]).optional(),
      format: z.enum(["date", "text"]).optional(),
      separator: z.string().max(10).default(", "),
      round,
    })
    .strict(),
  /** The first `keys` field names of the first row. */
  z.object({ keys: z.number().int().min(1).max(20), from: scope, separator: z.string().max(10).default(", "), empty: z.string().default("") }).strict(),
  z.object({ percent: z.tuple([name, name]) }).strict(),
  z.object({ difference: z.tuple([name, name]), min: z.number().optional(), round }).strict(),
  /** First case whose tests (over the variables so far) pass. */
  z
    .object({
      cases: z
        .array(
          z
            .object({
              when: z.array(conditionSchema).min(1).optional(),
              else: z.literal(true).optional(),
              value: z.union([z.string(), z.number()]).optional(),
              /** Copy an earlier variable (e.g. a `_hidden` difference) instead of a fixed value. */
              field: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
            })
            .strict()
            .refine((c) => (c.value === undefined) !== (c.field === undefined), "give value or field"),
        )
        .min(1)
        .max(10),
    })
    .strict(),
  z.object({ value: z.union([z.string(), z.number()]) }).strict(),
]);

export type StatSpec = z.infer<typeof statSchema>;

export interface StatRows {
  all: Row[];
  matched: Row[];
  /** Rows as fetched (defaults to `all`). */
  input?: Row[];
}

function base(rows: StatRows, from: "all" | "matched" | "input"): Row[] {
  return from === "matched" ? rows.matched : from === "input" ? (rows.input ?? rows.all) : rows.all;
}

function pick(rows: StatRows, from: "all" | "matched" | "input", w: Condition[] | undefined, p: Condition[] | undefined, now: Date): Row[] {
  let out = base(rows, from);
  if (w) out = out.filter((r) => matchesAll(r, w, now));
  if (p) {
    const preferred = out.filter((r) => matchesAll(r, p, now));
    if (preferred.length > 0) out = preferred;
  }
  return out;
}

function values(row: Row, path: string): unknown[] {
  const v = getField(row, path);
  // An array path over a missing array yields nothing, not one empty value.
  if (path.includes("[]")) return Array.isArray(v) ? v : [];
  return [v];
}

const r = (n: number, on?: true) => (on ? Math.round(n) : n);

export function computeStats(specs: Record<string, StatSpec>, all: Row[] | StatRows, matched: Row[] = [], now: Date = new Date()): Record<string, string | number> {
  const rows: StatRows = Array.isArray(all) ? { all, matched } : all;
  const out: Record<string, string | number> = {};
  for (const [key, s] of Object.entries(specs)) {
    if ("count" in s) {
      out[key] = pick(rows, s.count, s.where, s.prefer, now).length;
    } else if ("distinct" in s) {
      const set = new Set<unknown>();
      for (const row of pick(rows, s.from, s.where, undefined, now)) {
        for (const v of values(row, s.distinct)) if (s.includeEmpty || !isEmpty(v)) set.add(v);
      }
      out[key] = set.size;
    } else if ("list" in s) {
      const paths = Array.isArray(s.list) ? s.list : [s.list];
      let items = pick(rows, s.from, s.where, undefined, now).map((row) => {
        const v = coalesce(row, paths);
        return v === undefined ? s.itemDefault : v;
      });
      if (s.unique) items = [...new Set(items)];
      out[key] = items.slice(0, s.limit).join(s.separator) || s.empty;
    } else if ("breakdown" in s) {
      const counts = new Map<string, number>();
      for (const row of pick(rows, s.from, s.where, undefined, now)) {
        for (const v of values(row, s.breakdown)) {
          const k = v === null || v === undefined ? s.default : String(v);
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
      }
      out[key] = [...counts].map(([k, v]) => `${k}: ${v}`).join(s.separator) || (s.empty ?? "");
    } else if ("sum" in s) {
      out[key] = r(pick(rows, s.from, s.where, s.prefer, now).reduce((a, row) => a + (Number(getField(row, s.sum)) || 0), 0), s.round);
    } else if ("pick" in s) {
      const list = base(rows, s.from);
      const row = list[s.index < 0 ? list.length + s.index : s.index];
      let v = row ? getField(row, s.pick) : undefined;
      if (Array.isArray(v)) v = v.join(s.separator);
      if (typeof v === "string" && s.format === "date") v = v.slice(0, 10);
      if (typeof v === "string" && s.format === "text") v = htmlToText(v);
      if (isEmpty(v) && s.default !== undefined) v = s.default;
      out[key] = typeof v === "number" ? r(v, s.round) : ((v ?? "") as string);
    } else if ("keys" in s) {
      const first = base(rows, s.from)[0];
      out[key] = (first ? Object.keys(first).slice(0, s.keys) : []).join(s.separator) || s.empty;
    } else if ("percent" in s) {
      const [part, whole] = s.percent.map((k) => Number(out[k] ?? 0));
      out[key] = whole ? Math.round((part / whole) * 100) : 0;
    } else if ("difference" in s) {
      const [a, b] = s.difference.map((k) => Number(out[k] ?? 0));
      out[key] = r(s.min !== undefined ? Math.max(s.min, a - b) : a - b, s.round);
    } else if ("cases" in s) {
      const hit = s.cases.find((c) => c.else || matchesAll(out, c.when, now));
      out[key] = !hit ? "" : hit.field !== undefined ? (out[hit.field] as string | number) : (hit.value as string | number);
    } else {
      out[key] = s.value;
    }
  }
  for (const k of Object.keys(out)) if (k.startsWith("_")) delete out[k];
  return out;
}
