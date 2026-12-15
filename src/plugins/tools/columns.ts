import { z } from "zod";
import { conditionSchema, matchesAll } from "./conditions";
import { coalesce, FIELD_PATH_RE, getField, headerValue, isEmpty, toCell, toNumber, type Row } from "./fields";
import { renderTemplate } from "./template";

/**
 * Values computed per row: report table columns, and `derive` / `enrich`
 * fields. A value comes from ONE source, then may get a format and a default.
 *
 *  - `field`       a field path (`a.b`, `a[k=v].b`, `@otherColumn`)
 *  - `fields`      first non-empty of several fields
 *  - `template`    text with `{{field}}` tokens
 *  - `value`       a fixed value
 *  - `header`      CSV usage reports: first non-empty cell whose header contains one of these
 *  - `sum`         numbers added up; `difference` a - b; `ratio` a / b (none when b <= 0);
 *                  `percent` round(a / b * 100), 0 when b is 0
 *  - `daysSince`   whole days since a date (rounded down; none when missing);
 *                  `daysUntil` days until a date (rounded)
 *  - `ageDays`     like daysSince, but dates before 1970 (Graph's "never" 0001-01-01) count as unknown
 *  - `latest`      the most recent of several date fields (as written)
 *  - `lookup`      a value from a table (`tables:` in the YAML, or fetched with `lookups:`)
 *  - `parts`       several parts (each with an optional `when`), empty ones dropped, then joined
 *  - `param`       a job parameter (only while fetching)
 *  - `cases`       first case whose `when` tests pass and that yields a value (`else` closes the list)
 *  - `list`        one line from an array: each item rendered, then joined
 *  - `size`        how many items an array holds
 *  - `split`       a text split into parts by a regular expression
 *  - `each`        filter / map the items of one or more arrays (see `eachSchema`)
 */
const field = z.string().regex(FIELD_PATH_RE);
const pair = z.tuple([field, field]);

const lookupSchema = z
  .object({
    table: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    /** Field holding the key. An array field (`a[].b`) looks up every item and yields a list. */
    key: field,
    /** Part of the table entry to return (default: the whole entry). */
    pick: field.optional(),
    /** Use the key itself when the table has no entry for it. */
    keepKey: z.literal(true).optional(),
    /** The table's keys are lower case: look the key up trimmed and in lower case too. */
    ignoreCase: z.literal(true).optional(),
  })
  .strict();

const baseSource = {
  field: field.optional(),
  fields: z.array(field).min(1).max(6).optional(),
  template: z.string().min(1).max(400).optional(),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  header: z.array(z.string().min(1)).min(1).max(6).optional(),
  sum: z.array(field).min(1).max(8).optional(),
  difference: pair.optional(),
  ratio: pair.optional(),
  percent: pair.optional(),
  daysSince: field.optional(),
  daysUntil: field.optional(),
  ageDays: field.optional(),
  latest: z.array(field).min(1).max(6).optional(),
  /** A regular expression's capture group from a field's text (none when it does not match). */
  regex: z.object({ field, pattern: z.string().min(1).max(200), group: z.number().int().min(0).max(9).default(1) }).strict().optional(),
  lookup: lookupSchema.optional(),
  param: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
  /** How many items an array field holds (0 when it is not an array). */
  size: field.optional(),
  /** A text split by a regular expression into its non-empty, trimmed parts. */
  split: z.object({ field, pattern: z.string().min(1).max(50) }).strict().optional(),
};
const SOURCE_KEYS = Object.keys(baseSource) as (keyof typeof baseSource)[];

const partSchema = z
  .object({ when: z.array(conditionSchema).min(1).optional(), ...baseSource })
  .strict()
  .refine((p) => SOURCE_KEYS.filter((k) => p[k] !== undefined).length === 1, "a part needs exactly one source");

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Any value (a full column spec), defined further down; `each` nests them. */
type LooseColumn = Record<string, unknown>;
const anyColumn: z.ZodType<LooseColumn> = z.lazy(() => columnSchema as unknown as z.ZodType<LooseColumn>);
/** A column spec without a key (one is filled in). */
const keylessColumn = z.preprocess((v) => (v && typeof v === "object" ? { key: "v", ...(v as object) } : v), anyColumn);

/**
 * Work over the items of an array field (or several, joined; a plain value counts as one item). Each item is seen as `item` (or `as`)
 * next to the row's own fields; `derive` adds helper fields per item, `where` keeps items,
 * then each kept item becomes `value` (one value), `shape` (an object) or stays as is.
 * `unique` drops repeats, `sort` sorts text; `first` returns the first kept item only, `last`
 * the last one (after `sort`, e.g. the newest ISO date), and `join` joins the results into one text.
 */
const eachSchema = z
  .object({
    items: z.union([field, z.array(field).min(1).max(8)]),
    /** Name for the current item (default `item`), so an `each` inside another can see both. */
    as: z.string().regex(NAME_RE).default("item"),
    derive: z.array(anyColumn).max(6).optional(),
    where: z.array(conditionSchema).max(8).optional(),
    value: keylessColumn.optional(),
    /** Object keys are names, or Graph annotations such as `@odata.type`. */
    shape: z.record(z.string().regex(/^@?[A-Za-z_][A-Za-z0-9_.]*$/), keylessColumn).optional(),
    unique: z.literal(true).optional(),
    sort: z.literal(true).optional(),
    first: z.literal(true).optional(),
    last: z.literal(true).optional(),
    join: z.string().max(10).optional(),
  })
  .strict();

const valueSource = {
  ...baseSource,
  parts: z.object({ items: z.array(partSchema).min(1).max(8), separator: z.string().max(10).default(", ") }).strict().optional(),
  each: eachSchema.optional(),
};
const ALL_SOURCE_KEYS = Object.keys(valueSource) as (keyof typeof valueSource)[];

const caseSchema = z
  .object({
    when: z.array(conditionSchema).min(1).optional(),
    else: z.literal(true).optional(),
    ...valueSource,
  })
  .strict();

const FORMAT = z.enum(["date", "datetime", "minute", "boolean", "truthy", "trim", "lower", "uri", "number", "round", "text"]);

export const columnSchema = z
  .object({
    key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    ...valueSource,
    cases: z.array(caseSchema).min(1).max(30).optional(),
    list: z
      .object({
        /** The array, or several: the first non-empty one is used. */
        each: z.union([field, z.array(field).min(1).max(4)]),
        template: z.string().min(1).max(300),
        separator: z.string().max(10).default(", "),
      })
      .strict()
      .optional(),
    /**
     * date = YYYY-MM-DD, datetime = "YYYY-MM-DD HH:MM:SSZ", minute = "YYYY-MM-DD HH:MM",
     * boolean = "true"/"false", truthy = true/false (a real boolean), trim, lower (lower case), uri (URL-encoded),
     * number (lenient, else 0), round, text (HTML to plain text). Several apply in order.
     */
    format: z.union([FORMAT, z.array(FORMAT).min(1).max(3)]).optional(),
    /** Used when the value is null/undefined (or an empty list). */
    default: z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional(),
    /** Also use the default for an empty string. */
    defaultOnEmpty: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (c) => [...ALL_SOURCE_KEYS, "cases", "list"].filter((k) => (c as Record<string, unknown>)[k] !== undefined).length === 1,
    "a value needs exactly one source",
  );

export type ColumnSpec = z.infer<typeof columnSchema>;
type Source = { [K in keyof typeof valueSource]?: unknown } & Partial<Pick<ColumnSpec, keyof typeof valueSource>>;

/** What a computed value can see besides its row. */
export interface ValueEnv {
  now: Date;
  /** Tables for `lookup` (static `tables:` and fetched `lookups:`), by name. */
  tables?: Record<string, Record<string, unknown>>;
  /** Job parameters (only while fetching). */
  params?: Record<string, unknown>;
}

const DAY_MS = 86_400_000;

function dateMs(v: unknown): number {
  return typeof v === "string" && v ? Date.parse(v) : Number.NaN;
}

function lookupValue(spec: z.infer<typeof lookupSchema>, row: Row, out: Record<string, unknown>, env: ValueEnv): unknown {
  const table = env.tables?.[spec.table] ?? {};
  const one = (k: unknown) => {
    if (k === null || k === undefined) return undefined;
    // ignoreCase also trims: Graph pads some display names (e.g. Entra audit activities) with spaces.
    const entry = table[spec.ignoreCase ? String(k).trim().toLowerCase() : String(k)];
    if (entry === undefined) return spec.keepKey ? k : undefined;
    return spec.pick ? getField(entry as Row, spec.pick) : entry;
  };
  const k = getField(row, spec.key, { out });
  if (spec.key.includes("[]")) return Array.isArray(k) ? k.map(one) : undefined;
  return one(k);
}

function fromSource(src: Source, row: Row, out: Record<string, unknown>, env: ValueEnv): unknown {
  const ctx = { out };
  const num = (p: string) => toNumber(getField(row, p, ctx));
  if (src.field !== undefined) return getField(row, src.field, ctx);
  if (src.fields) return coalesce(row, src.fields, ctx);
  if (src.template !== undefined) return renderTemplate(src.template, row, ctx);
  if (src.header) return headerValue(row, src.header);
  if (src.sum) return src.sum.reduce((a, p) => a + num(p), 0);
  if (src.difference) return num(src.difference[0]) - num(src.difference[1]);
  if (src.ratio) {
    const b = num(src.ratio[1]);
    return b > 0 ? num(src.ratio[0]) / b : undefined;
  }
  if (src.percent) {
    const b = num(src.percent[1]);
    return b ? Math.round((num(src.percent[0]) / b) * 100) : 0;
  }
  if (src.daysSince !== undefined) {
    const t = dateMs(getField(row, src.daysSince, ctx));
    return Number.isNaN(t) ? null : Math.floor((env.now.getTime() - t) / DAY_MS);
  }
  if (src.daysUntil !== undefined) {
    const t = dateMs(getField(row, src.daysUntil, ctx));
    return Number.isNaN(t) ? null : Math.round((t - env.now.getTime()) / DAY_MS);
  }
  if (src.ageDays !== undefined) {
    const t = dateMs(getField(row, src.ageDays, ctx));
    return Number.isNaN(t) || t < 0 ? null : Math.floor((env.now.getTime() - t) / DAY_MS);
  }
  if (src.latest) {
    let best: unknown = null;
    let bestMs = -Infinity;
    for (const p of src.latest) {
      const v = getField(row, p, ctx);
      const ms = dateMs(v);
      if (!Number.isNaN(ms) && ms > bestMs) {
        bestMs = ms;
        best = v;
      }
    }
    return best;
  }
  if (src.regex) {
    const m = new RegExp(src.regex.pattern).exec(String(getField(row, src.regex.field, ctx) ?? ""));
    return m ? m[src.regex.group] : undefined;
  }
  if (src.lookup) return lookupValue(src.lookup, row, out, env);
  if (src.param !== undefined) return env.params?.[src.param];
  if (src.size !== undefined) {
    const v = getField(row, src.size, ctx);
    return Array.isArray(v) ? v.length : 0;
  }
  if (src.split) {
    const v = getField(row, src.split.field, ctx);
    return typeof v === "string" ? v.split(new RegExp(src.split.pattern)).map((x) => x.trim()).filter(Boolean) : [];
  }
  if (src.each) return eachValue(src.each, row, out, env);
  if (src.parts) {
    const texts = src.parts.items
      .filter((p) => matchesAll(row, p.when, env.now, ctx))
      .map((p) => fromSource(p as Source, row, out, env))
      .filter((v) => !isEmpty(v))
      .map(String);
    return texts.length ? texts.join(src.parts.separator) : undefined;
  }
  return src.value;
}

function eachValue(spec: z.infer<typeof eachSchema>, row: Row, out: Record<string, unknown>, env: ValueEnv): unknown {
  const items = (Array.isArray(spec.items) ? spec.items : [spec.items]).flatMap((p) => {
    const v = getField(row, p, { out });
    return Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  });
  let kept: unknown[] = [];
  for (const item of items) {
    const ctx = deriveFields(spec.derive as ColumnSpec[] | undefined, { ...row, [spec.as]: item }, env);
    if (!matchesAll(ctx, spec.where, env.now, { out })) continue;
    const v = spec.value
      ? computeValue(spec.value as ColumnSpec, ctx, out, env)
      : spec.shape
        ? dropUndefined(Object.fromEntries(Object.entries(spec.shape).map(([k, c]) => [k, computeValue(c as ColumnSpec, ctx, out, env)])))
        : item;
    if (spec.first) return v;
    kept.push(v);
  }
  if (spec.first) return undefined;
  if (spec.unique) kept = [...new Set(kept)];
  if (spec.sort) kept.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  if (spec.last) return kept.at(-1);
  return spec.join !== undefined ? kept.map((v) => (v === null || v === undefined ? "" : String(v))).join(spec.join) : kept;
}

function dropUndefined(o: Record<string, unknown>): Record<string, unknown> {
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}

/** HTML fragment to one line of plain text. */
export function htmlToText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&ldquo;/g, '"')
    .replace(/&rdquo;/g, '"')
    .replace(/&lsquo;/g, "'")
    .replace(/&rsquo;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function applyFormat(v: unknown, format: ColumnSpec["format"]): unknown {
  if (!format) return v;
  if (Array.isArray(format)) return format.reduce<unknown>((x, f) => applyFormat(x, f), v);
  if (format === "boolean") return String(Boolean(v));
  if (format === "truthy") return Boolean(v);
  if (format === "number") return toNumber(v);
  if (format === "round") return v === null || v === undefined ? v : Math.round(Number(v));
  if (format === "text") return htmlToText(typeof v === "string" ? v : "");
  if (typeof v !== "string") return v;
  if (format === "trim") return v.trim();
  if (format === "lower") return v.toLowerCase();
  if (format === "uri") return encodeURIComponent(v);
  if (format === "date") return v.slice(0, 10);
  if (format === "minute") return v.slice(0, 16).replace("T", " ");
  return v.replace("T", " ").replace(/\.\d{3}Z$/, "Z");
}

/** The raw computed value (numbers, booleans and null kept), after format and default. */
export function computeValue(col: ColumnSpec, row: Row, out: Record<string, unknown>, env: ValueEnv): unknown {
  let v: unknown;
  if (col.cases) {
    // The first case whose tests pass AND that yields a value (null/undefined falls through).
    v = undefined;
    for (const c of col.cases) {
      if (!c.else && !matchesAll(row, c.when, env.now, { out })) continue;
      const got = fromSource(c as Source, row, out, env);
      if (got !== null && got !== undefined) {
        v = got;
        break;
      }
    }
  } else if (col.list) {
    const paths = Array.isArray(col.list.each) ? col.list.each : [col.list.each];
    let items: unknown;
    for (const p of paths) {
      items = getField(row, p, { out });
      if (Array.isArray(items) && items.length > 0) break;
    }
    v = Array.isArray(items) && items.length > 0
      ? items.map((item) => renderTemplate(col.list!.template, (item ?? {}) as Row)).join(col.list.separator)
      : undefined;
  } else {
    v = fromSource(col as Source, row, out, env);
  }
  v = applyFormat(v, col.format);
  if ((v === null || v === undefined || (col.defaultOnEmpty && isEmpty(v))) && col.default !== undefined) v = structuredClone(col.default);
  return v;
}

/** A value shaped for a report cell. */
export function columnValue(col: ColumnSpec, row: Row, out: Record<string, unknown>, env: ValueEnv): string | number | undefined {
  return toCell(computeValue(col, row, out, env));
}

function envOf(env: ValueEnv | Date): ValueEnv {
  return env instanceof Date ? { now: env } : env;
}

/** One flat output row, columns in order (later columns can read earlier ones as `@key`). */
export function buildRow(columns: readonly ColumnSpec[], row: Row, env: ValueEnv | Date): Record<string, string | number> {
  const e = envOf(env);
  const out: Record<string, string | number> = {};
  for (const col of columns) {
    const v = columnValue(col, row, out, e);
    if (v !== undefined) out[col.key] = v;
  }
  return out;
}

/** `derive` / `enrich`: add computed fields to a copy of the row (raw values; later ones see earlier ones). */
export function deriveFields(specs: readonly ColumnSpec[] | undefined, row: Row, env: ValueEnv | Date): Row {
  if (!specs?.length) return row;
  const e = envOf(env);
  const next: Row = { ...row };
  for (const spec of specs) next[spec.key] = computeValue(spec, next, {}, e);
  return next;
}
