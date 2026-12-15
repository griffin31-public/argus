import { z } from "zod";
import { FIELD_PATH_RE, getField, type Row } from "./fields";
import { renderTemplate } from "./template";

/**
 * Row-shaping steps that YAML reports wire together: unpivot, unnest,
 * group-by and sort. Each takes rows and returns new rows; none mutates input.
 */
const field = z.string().regex(FIELD_PATH_RE);

// ── unpivot ────────────────────────────────────────────────────────────────
/**
 * Wide CSV rows ("Exchange Active", "Exchange Inactive", "Teams Active", …)
 * to one row per prefix. `suffixes` maps each header suffix to the output key
 * holding its cell; `nameKey` receives the prefix. Only the `from` row is read
 * (`last` by default). When that row has no such headers, rows pass unchanged.
 */
export const unpivotSchema = z
  .object({
    from: z.enum(["last", "first"]).default("last"),
    suffixes: z.record(z.string().regex(/^[A-Za-z][A-Za-z ]*$/), z.string().min(1)),
    nameKey: z.string().min(1),
  })
  .strict();

export function unpivotRows(rows: Row[], spec: z.infer<typeof unpivotSchema>): Row[] {
  const source = spec.from === "first" ? rows[0] : rows[rows.length - 1];
  if (!source) return rows;
  const suffixes = Object.keys(spec.suffixes);
  const prefixes: string[] = [];
  for (const key of Object.keys(source)) {
    for (const suffix of suffixes) {
      const m = new RegExp(`^(.*)\\s+${suffix}$`, "i").exec(key);
      if (m && !prefixes.includes(m[1].trim())) prefixes.push(m[1].trim());
    }
  }
  if (prefixes.length === 0) return rows;
  return prefixes.map((prefix) => {
    const out: Row = { [spec.nameKey]: prefix };
    for (const suffix of suffixes) {
      const needle = `${prefix} ${suffix}`.toLowerCase();
      out[spec.suffixes[suffix]] = Object.entries(source).find(([k]) => k.toLowerCase() === needle)?.[1] ?? "";
    }
    return out;
  });
}

// ── unnest ─────────────────────────────────────────────────────────────────
/**
 * One row per item of an array field (or of several, concatenated). With `as`,
 * each output row is the parent row plus the item under that key; without it,
 * the item itself. `only: first` reads just the first row (e.g. the latest snapshot).
 */
export const unnestSchema = z
  .object({
    each: z.union([field, z.array(field).min(1).max(4)]),
    as: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
    only: z.enum(["first"]).optional(),
  })
  .strict();

export function unnestRows(rows: Row[], spec: z.infer<typeof unnestSchema>): Row[] {
  const paths = Array.isArray(spec.each) ? spec.each : [spec.each];
  const out: Row[] = [];
  for (const row of spec.only === "first" ? rows.slice(0, 1) : rows) {
    for (const p of paths) {
      const items = getField(row, p);
      if (!Array.isArray(items)) continue;
      for (const item of items) out.push(spec.as ? { ...row, [spec.as]: item } : ((item ?? {}) as Row));
    }
  }
  return out;
}

// ── group by ───────────────────────────────────────────────────────────────
/**
 * Rows with the same `key` (a template) become one: the first row of the group,
 * plus `count` (rows in the group) and, with `latest`, that field taken from the
 * row with the most recent date in it. With `row: latest` the whole row with the
 * most recent `latest` date stands for the group (so its other fields, such as an
 * IP address, belong to that same newest event); rows without a valid date lose
 * to any row that has one.
 */
export const groupBySchema = z
  .object({
    key: z.string().min(1).max(300),
    count: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
    latest: field.optional(),
    /** Which row stands for the group: the first (default) or the one with the latest `latest` date. */
    row: z.enum(["first", "latest"]).optional(),
  })
  .strict()
  .refine((g) => g.row !== "latest" || Boolean(g.latest), "row: latest needs a latest field");

export function groupRows(rows: Row[], spec: z.infer<typeof groupBySchema>): Row[] {
  const groups = new Map<string, { row: Row; count: number; latestMs: number }>();
  const ms = (row: Row) => {
    if (!spec.latest) return 0;
    const v = getField(row, spec.latest);
    return typeof v === "string" && v ? Date.parse(v) : 0;
  };
  for (const row of rows) {
    const key = renderTemplate(spec.key, row);
    const t = ms(row);
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { row: { ...row }, count: 1, latestMs: t });
      continue;
    }
    g.count += 1;
    if (spec.row === "latest") {
      // A row with a valid date beats one without; among valid dates the newest wins.
      if (!Number.isNaN(t) && (Number.isNaN(g.latestMs) || t > g.latestMs)) {
        g.row = { ...row };
        g.latestMs = t;
      }
      continue;
    }
    if (spec.latest && t > g.latestMs) {
      g.latestMs = t;
      const v = getField(row, spec.latest);
      if (v !== undefined && v !== null) setField(g.row, spec.latest, v);
    }
  }
  return [...groups.values()].map((g) => (spec.count ? { ...g.row, [spec.count]: g.count } : g.row));
}

function setField(row: Row, path: string, value: unknown): void {
  const parts = path.split(".");
  let cur = row;
  for (const part of parts.slice(0, -1)) {
    const next = cur[part];
    cur[part] = next !== null && typeof next === "object" ? { ...(next as Row) } : {};
    cur = cur[part] as Row;
  }
  cur[parts[parts.length - 1]] = value;
}

// ── sort ───────────────────────────────────────────────────────────────────
/** Stable sort by fields in order; numbers compare as numbers, text with localeCompare. Missing values go last. */
export const sortSchema = z.array(z.object({ field, desc: z.literal(true).optional() }).strict()).min(1).max(4);

export function sortRows(rows: Row[], spec: z.infer<typeof sortSchema>): Row[] {
  return [...rows].sort((a, b) => {
    for (const s of spec) {
      const x = getField(a, s.field);
      const y = getField(b, s.field);
      let c = 0;
      if (x === y) c = 0;
      else if (x === undefined || x === null) c = 1;
      else if (y === undefined || y === null) c = -1;
      else if (typeof x === "number" && typeof y === "number") c = x - y;
      else if (typeof x === "boolean" || typeof y === "boolean") c = Number(x) - Number(y);
      else c = String(x).localeCompare(String(y));
      if (c !== 0) return s.desc && !(x === undefined || x === null || y === undefined || y === null) ? -c : c;
    }
    return 0;
  });
}
