/**
 * Field access shared by every YAML tool.
 *
 *  - `a.b.c`      nested property
 *  - `a[].b`      every item of array `a`, then `b` on each (returns an array)
 *  - `@key`       a value already computed for the current output row (columns)
 */
export type Row = Record<string, unknown>;

export interface FieldContext {
  /** Output columns computed so far for the current row (`@key`). */
  out?: Record<string, unknown>;
}

function walk(value: unknown, parts: string[]): unknown {
  let cur: unknown = value;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.endsWith("[]")) {
      const arr = walk(cur, [part.slice(0, -2)]);
      if (!Array.isArray(arr)) return undefined;
      const rest = parts.slice(i + 1);
      return rest.length === 0 ? arr : arr.map((item) => walk(item, rest));
    }
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Row)[part];
  }
  return cur;
}

export function getField(row: Row, path: string, ctx: FieldContext = {}): unknown {
  if (path.startsWith("@")) return ctx.out?.[path.slice(1)];
  return walk(row, path.split("."));
}

/** null, undefined, "" and [] count as empty. */
export function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** First non-empty value among `paths`; array paths (`a[].b`) yield their first non-empty item. */
export function coalesce(row: Row, paths: readonly string[], ctx: FieldContext = {}): unknown {
  for (const p of paths) {
    const v = getField(row, p, ctx);
    if (Array.isArray(v) && p.includes("[]")) {
      const hit = v.find((x) => !isEmpty(x));
      if (hit !== undefined) return hit;
      continue;
    }
    if (!isEmpty(v)) return v;
  }
  return undefined;
}

/** Shape a value for a flat report cell (strings and numbers pass, the rest is stringified). */
export function toCell(v: unknown): string | number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}
