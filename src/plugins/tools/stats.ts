import { z } from "zod";
import { conditionSchema, matchesAll, type Condition } from "./conditions";
import { coalesce, getField, isEmpty, type Row } from "./fields";

/**
 * Template variables computed over the fetched rows. Each stat reads `all`
 * rows (default) or only the report's `matched` rows, optionally narrowed by
 * its own `where`. Stats run in order, so `percent` can use earlier ones.
 */
const scope = z.enum(["all", "matched"]).default("all");
const where = z.array(conditionSchema).max(6).optional();

export const statSchema = z.union([
  z.object({ count: scope, where }).strict(),
  z.object({ distinct: z.string().min(1), from: scope, where, includeEmpty: z.literal(true).optional() }).strict(),
  z
    .object({
      list: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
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
      breakdown: z.string().min(1),
      from: scope,
      where,
      default: z.string().default("other"),
      separator: z.string().max(10).default(", "),
    })
    .strict(),
  z.object({ sum: z.string().min(1), from: scope, where }).strict(),
  z.object({ percent: z.tuple([z.string(), z.string()]) }).strict(),
  z.object({ difference: z.tuple([z.string(), z.string()]), min: z.number().optional() }).strict(),
  z.object({ value: z.union([z.string(), z.number()]) }).strict(),
]);

export type StatSpec = z.infer<typeof statSchema>;

function pick(all: Row[], matched: Row[], from: "all" | "matched", w: Condition[] | undefined, now: Date): Row[] {
  const base = from === "matched" ? matched : all;
  return w ? base.filter((r) => matchesAll(r, w, now)) : base;
}

function values(row: Row, path: string): unknown[] {
  const v = getField(row, path);
  // An array path over a missing array yields nothing, not one empty value.
  if (path.includes("[]")) return Array.isArray(v) ? v : [];
  return [v];
}

export function computeStats(
  specs: Record<string, StatSpec>,
  all: Row[],
  matched: Row[],
  now: Date,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [name, s] of Object.entries(specs)) {
    if ("count" in s) {
      out[name] = pick(all, matched, s.count, s.where, now).length;
    } else if ("distinct" in s) {
      const set = new Set<unknown>();
      for (const r of pick(all, matched, s.from, s.where, now)) {
        for (const v of values(r, s.distinct)) if (s.includeEmpty || !isEmpty(v)) set.add(v);
      }
      out[name] = set.size;
    } else if ("list" in s) {
      const paths = Array.isArray(s.list) ? s.list : [s.list];
      let items = pick(all, matched, s.from, s.where, now).map((r) => {
        const v = coalesce(r, paths);
        return v === undefined ? s.itemDefault : v;
      });
      if (s.unique) items = [...new Set(items)];
      out[name] = items.slice(0, s.limit).join(s.separator) || s.empty;
    } else if ("breakdown" in s) {
      const counts = new Map<string, number>();
      for (const r of pick(all, matched, s.from, s.where, now)) {
        for (const v of values(r, s.breakdown)) {
          const k = v === null || v === undefined ? s.default : String(v);
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
      }
      out[name] = [...counts].map(([k, v]) => `${k}: ${v}`).join(s.separator);
    } else if ("sum" in s) {
      out[name] = pick(all, matched, s.from, s.where, now).reduce((a, r) => a + (Number(getField(r, s.sum)) || 0), 0);
    } else if ("percent" in s) {
      const [part, whole] = s.percent.map((k) => Number(out[k] ?? 0));
      out[name] = whole ? Math.round((part / whole) * 100) : 0;
    } else if ("difference" in s) {
      const [a, b] = s.difference.map((k) => Number(out[k] ?? 0));
      out[name] = s.min !== undefined ? Math.max(s.min, a - b) : a - b;
    } else {
      out[name] = s.value;
    }
  }
  return out;
}
