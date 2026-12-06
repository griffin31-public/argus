import { columnSchema, computeValue, type ColumnSpec, type ValueEnv } from "./columns";
import type { Row } from "./fields";
import { renderTemplate } from "./template";

/**
 * Value trees for YAML automations: plan actions, before/after states, request
 * bodies and rollback payloads. A tree is plain YAML data where
 *  - a string is a template (`"/users/{{id}}"`; text without `{{ }}` stays as is),
 *  - `{ $: { field: lastActivity } }` is a computed value (any column source, raw type kept),
 *  - everything else (numbers, booleans, null, lists, objects) is copied as is.
 */
export type ValueTree = unknown;

const COMPUTED = Symbol("computed");
type Compiled = { [COMPUTED]: ColumnSpec };

function isComputed(v: unknown): v is { $: Record<string, unknown> } {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && "$" in (v as object);
}

/** Validate a tree's computed values; returns the tree ready for `renderValue`, or the problems found. */
export function compileValueTree(tree: ValueTree, path = "value"): { tree: unknown; errors: string[] } {
  const errors: string[] = [];
  const walk = (v: unknown, at: string): unknown => {
    if (isComputed(v)) {
      const parsed = columnSchema.safeParse({ key: "v", ...v.$ });
      if (!parsed.success) {
        errors.push(...parsed.error.issues.map((i) => `${at}.$${i.path.length ? `.${i.path.join(".")}` : ""}: ${i.message}`));
        return null;
      }
      return { [COMPUTED]: parsed.data } satisfies Compiled;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${at}[${i}]`));
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, `${at}.${k}`)]));
    return v;
  };
  return { tree: walk(tree, path), errors };
}

/** Render a compiled tree against a row. `out` holds values built so far (`@key` in templates and fields). */
export function renderValue(tree: unknown, row: Row, env: ValueEnv, out: Record<string, unknown> = {}): unknown {
  if (typeof tree === "string") return renderTemplate(tree, row, { out });
  if (Array.isArray(tree)) return tree.map((x) => renderValue(x, row, env, out));
  if (tree !== null && typeof tree === "object") {
    if (COMPUTED in tree) return computeValue((tree as Compiled)[COMPUTED], row, out, env);
    return Object.fromEntries(Object.entries(tree).map(([k, x]) => [k, renderValue(x, row, env, out)]));
  }
  return tree;
}
