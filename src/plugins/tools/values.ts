import { columnSchema, computeValue, type ColumnSpec, type ValueEnv } from "./columns";
import { conditionSchema, matchesAll, type Condition } from "./conditions";
import type { Row } from "./fields";
import { renderTemplate } from "./template";

/**
 * Value trees for YAML automations: plan actions, before/after states, request
 * bodies and rollback payloads. A tree is plain YAML data where
 *  - a string is a template (`"/users/{{id}}"`; text without `{{ }}` stays as is),
 *  - `{ $: { field: lastActivity } }` is a computed value (any column source, raw type kept),
 *  - `{ $if: [tests], then: …, else: … }` picks a branch (tests see the row),
 *  - `{ $merge: [a, b, …] }` merges objects (later keys win), e.g. a current object plus changes,
 *  - everything else (numbers, booleans, null, lists, objects) is copied as is.
 * An object key whose value comes out undefined (a missing field) is left out.
 */
export type ValueTree = unknown;

const COMPUTED = Symbol("computed");
const BRANCH = Symbol("branch");
const MERGE = Symbol("merge");
type Compiled = { [COMPUTED]: ColumnSpec };
type Branch = { [BRANCH]: { when: Condition[]; then: unknown; else: unknown } };
type Merge = { [MERGE]: unknown[] };

function isMerge(v: unknown): v is { $merge: unknown[] } {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && Array.isArray((v as { $merge?: unknown }).$merge);
}

function isBranch(v: unknown): v is { $if: unknown; then?: unknown; else?: unknown } {
  return v !== null && typeof v === "object" && !Array.isArray(v) && "$if" in v && Object.keys(v).every((k) => ["$if", "then", "else"].includes(k));
}

function isComputed(v: unknown): v is { $: Record<string, unknown> } {
  return v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && "$" in (v as object);
}

/** A value-tree expression (`{ $: … }`, `$if`, `$merge`): its value is only known at run time. */
export function isValueExpression(v: unknown): boolean {
  return isComputed(v) || isBranch(v) || isMerge(v);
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
    if (isBranch(v)) {
      const when = conditionSchema.array().min(1).safeParse(v.$if);
      if (!when.success) {
        errors.push(...when.error.issues.map((i) => `${at}.$if${i.path.length ? `.${i.path.join(".")}` : ""}: ${i.message}`));
        return null;
      }
      return { [BRANCH]: { when: when.data, then: walk(v.then, `${at}.then`), else: walk(v.else, `${at}.else`) } } satisfies Branch;
    }
    if (isMerge(v)) return { [MERGE]: v.$merge.map((x, i) => walk(x, `${at}.$merge[${i}]`)) } satisfies Merge;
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
    if (BRANCH in tree) {
      const b = (tree as Branch)[BRANCH];
      return renderValue(matchesAll(row, b.when, env.now, { out }) ? b.then : b.else, row, env, out);
    }
    if (MERGE in tree) {
      const parts = (tree as Merge)[MERGE].map((x) => renderValue(x, row, env, out));
      return Object.assign({}, ...parts.filter((x) => x !== null && typeof x === "object" && !Array.isArray(x)));
    }
    const obj: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(tree)) {
      const v = renderValue(x, row, env, out);
      if (v !== undefined) obj[k] = v;
    }
    return obj;
  }
  return tree;
}
