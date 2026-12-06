import { z } from "zod";
import { conditionSchema, matchesAll } from "./conditions";
import { coalesce, getField, isEmpty, toCell, type Row } from "./fields";
import { renderTemplate } from "./template";

/**
 * Report table columns. A column takes its value from ONE source, then may
 * apply a format and a default:
 *  - `field`     a field path (`a.b`, `@otherColumn`)
 *  - `fields`    first non-empty of several fields
 *  - `template`  text with `{{field}}` tokens
 *  - `cases`     first case whose `when` tests pass (`else` closes the list)
 *  - `list`      one line from an array: each item rendered, then joined
 */
const valueSource = {
  field: z.string().min(1).optional(),
  fields: z.array(z.string().min(1)).min(1).max(6).optional(),
  template: z.string().min(1).max(300).optional(),
  value: z.union([z.string(), z.number()]).optional(),
};

const caseSchema = z
  .object({
    when: z.array(conditionSchema).min(1).optional(),
    else: z.literal(true).optional(),
    ...valueSource,
  })
  .strict();

export const columnSchema = z
  .object({
    key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    ...valueSource,
    cases: z.array(caseSchema).min(1).max(20).optional(),
    list: z
      .object({
        each: z.string().min(1),
        template: z.string().min(1).max(300),
        separator: z.string().max(10).default(", "),
      })
      .strict()
      .optional(),
    /** date = YYYY-MM-DD, datetime = "YYYY-MM-DD HH:MM:SSZ", minute = "YYYY-MM-DD HH:MM", boolean = "true"/"false", trim. */
    format: z.enum(["date", "datetime", "minute", "boolean", "trim", "number"]).optional(),
    /** Used when the value is null/undefined (or an empty list). */
    default: z.union([z.string(), z.number()]).optional(),
    /** Also use the default for an empty string. */
    defaultOnEmpty: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (c) => ["field", "fields", "template", "value", "cases", "list"].filter((k) => (c as Record<string, unknown>)[k] !== undefined).length === 1,
    "a column needs exactly one of field, fields, template, value, cases or list",
  );

export type ColumnSpec = z.infer<typeof columnSchema>;
type Source = Pick<ColumnSpec, "field" | "fields" | "template" | "value">;

function fromSource(src: Source, row: Row, out: Record<string, unknown>): unknown {
  if (src.field !== undefined) return getField(row, src.field, { out });
  if (src.fields) return coalesce(row, src.fields, { out });
  if (src.template !== undefined) return renderTemplate(src.template, row, { out });
  return src.value;
}

function applyFormat(v: unknown, format: ColumnSpec["format"]): unknown {
  if (!format) return v;
  if (format === "boolean") return String(Boolean(v));
  if (format === "number") {
    const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  if (typeof v !== "string") return v;
  if (format === "trim") return v.trim();
  if (format === "date") return v.slice(0, 10);
  if (format === "minute") return v.slice(0, 16).replace("T", " ");
  return v.replace("T", " ").replace(/\.\d{3}Z$/, "Z");
}

export function columnValue(col: ColumnSpec, row: Row, out: Record<string, unknown>, now: Date): string | number | undefined {
  let v: unknown;
  if (col.cases) {
    const hit = col.cases.find((c) => c.else || matchesAll(row, c.when, now, { out }));
    v = hit ? fromSource(hit, row, out) : undefined;
  } else if (col.list) {
    const items = getField(row, col.list.each, { out });
    v = Array.isArray(items) && items.length > 0
      ? items.map((item) => renderTemplate(col.list!.template, (item ?? {}) as Row)).join(col.list.separator)
      : undefined;
  } else {
    v = fromSource(col, row, out);
  }
  v = applyFormat(v, col.format);
  if ((v === null || v === undefined || (col.defaultOnEmpty && isEmpty(v))) && col.default !== undefined) v = col.default;
  return toCell(v);
}

/** One flat output row, columns in order (later columns can read earlier ones as `@key`). */
export function buildRow(columns: readonly ColumnSpec[], row: Row, now: Date): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const col of columns) {
    const v = columnValue(col, row, out, now);
    if (v !== undefined) out[col.key] = v;
  }
  return out;
}
