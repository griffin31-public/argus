/**
 * Field access shared by every YAML tool.
 *
 *  - `a.b.c`      nested property
 *  - `a[].b`      every item of array `a`, then `b` on each (returns an array)
 *  - `a[k=v].b`   the first item of array `a` whose `k` is `v`, then `b`
 *  - `@key`       a value already computed for the current output row (columns)
 *  - `.`          the row itself (e.g. each string of a list)
 */
export type Row = Record<string, unknown>;

export interface FieldContext {
  /** Output columns computed so far for the current row (`@key`). */
  out?: Record<string, unknown>;
}

/** Field path syntax accepted in YAML (see above). */
export const FIELD_PATH_RE =
  /^(?:\.|@?[A-Za-z_][A-Za-z0-9_]*(?:\[\]|\[[A-Za-z_][A-Za-z0-9_]*=[^\]]+\])?(?:\.[A-Za-z_@][A-Za-z0-9_]*(?:\[\]|\[[A-Za-z_][A-Za-z0-9_]*=[^\]]+\])?)*)$/;

/** CSV usage reports: first non-empty cell whose header contains one of `needles` (case-insensitive). */
export function headerValue(row: Row, needles: readonly string[]): string {
  const keys = Object.keys(row);
  for (const n of needles) {
    const k = keys.find((key) => key.toLowerCase().includes(n.toLowerCase()));
    const v = k === undefined ? undefined : row[k];
    if (typeof v === "string" ? v.trim() : v !== undefined && v !== null && v !== "") return String(v);
  }
  return "";
}

/** Lenient number: strips everything but digits, dot and minus ("1,000 B" → 1000); otherwise 0. */
export function toNumber(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function walk(value: unknown, parts: string[]): unknown {
  let cur: unknown = value;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const find = /^(.+)\[([A-Za-z_][A-Za-z0-9_]*)=([^\]]*)\]$/.exec(part);
    if (find) {
      const arr = walk(cur, [find[1]]);
      if (!Array.isArray(arr)) return undefined;
      cur = arr.find((item) => item !== null && typeof item === "object" && String((item as Row)[find[2]]) === find[3]);
      continue;
    }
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
  if (path === ".") return row;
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
