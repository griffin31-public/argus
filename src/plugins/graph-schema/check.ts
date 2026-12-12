import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GRAPH_ROUTES, type GraphRoute } from "./routes";
import GRAPH_FIELDS from "./graph-fields.generated.json";

/**
 * Checks the Graph reads in YAML reports and automations against Microsoft's Graph types:
 * every read must be a known route (`routes.ts`) and every selected field must exist on
 * that route's type. Used by `bun run plugin:validate` and `tests/graph-fields.test.ts`.
 */

const FIELDS = GRAPH_FIELDS as Record<string, string[]>;

export interface GraphRead {
  file: string;
  path: string;
  api: "v1.0" | "beta";
  select: string[];
}

/** `/users/{{id}}?$select=a,b` → `/users/{id}` and `[a, b]`. */
export function splitPath(raw: string): { path: string; select: string[] } {
  const [path, query = ""] = raw.split("?");
  const select = query
    .split("&")
    .filter((p) => p.startsWith("$select="))
    .flatMap((p) => p.slice("$select=".length).split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  return { path: path.replace(/\{\{[^}]+\}\}/g, "{id}"), select };
}

/**
 * Every Graph read in one parsed YAML file: objects with a `path` (report `graph`, joins,
 * lookups, automation `read`/`readEach`/`read` steps) and `readOne` strings. Writes
 * (`method`), `apply` and rollback blocks are not reads and are skipped.
 */
export function collectGraphReads(doc: unknown, file: string): GraphRead[] {
  const reads: GraphRead[] = [];
  const walk = (node: unknown, api: "v1.0" | "beta") => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, api));
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const here = obj.api === "beta" || obj.api === "v1.0" ? obj.api : api;
    if (typeof obj.path === "string" && obj.method === undefined) {
      const { path, select } = splitPath(obj.path);
      const listed = Array.isArray(obj.select) ? obj.select.filter((s): s is string => typeof s === "string") : [];
      reads.push({ file, path, api: here, select: [...select, ...listed] });
    }
    if (typeof obj.readOne === "string") {
      const { path, select } = splitPath(obj.readOne);
      reads.push({ file, path, api: here, select });
    }
    for (const [key, value] of Object.entries(obj)) {
      if (key === "apply" || key === "rollback" || key === "graphFromParams") continue;
      walk(value, here);
    }
  };
  walk(doc, "v1.0");
  return reads;
}

export function findRoute(path: string): GraphRoute | undefined {
  return GRAPH_ROUTES.find((r) => r.path === path);
}

/** Problems with one read: an unknown route, or fields its Graph type doesn't have. */
export function checkGraphRead(read: GraphRead): string[] {
  const route = findRoute(read.path);
  if (!route) {
    return [`${read.file}: Graph path ${read.path} is not in src/plugins/graph-schema/routes.ts (add it with its Graph type)`];
  }
  if (route.csv || route.noSelect) {
    const why = route.csv ? "returns a CSV, so select has no effect" : "rejects $select";
    return read.select.length ? [`${read.file}: ${read.path} ${why}`] : [];
  }
  const known = new Set<string>([
    ...route.types.flatMap((t) => FIELDS[t] ?? []),
    ...(read.api === "beta" ? (route.betaFields ?? []) : []),
  ]);
  const missingTypes = route.types.filter((t) => !FIELDS[t]);
  if (missingTypes.length) return [`${read.file}: Graph type ${missingTypes.join(", ")} has no field list (run bun run graph:fields)`];
  return read.select
    .filter((f) => !known.has(f))
    .map((f) => `${read.file}: "${f}" is not a field of ${route.types.join(" / ") || read.path} (${read.api})`);
}

function parseYaml(raw: string): unknown {
  return Bun.YAML.parse(raw);
}

/** The YAML folders that ship with Argus. */
export const GRAPH_CHECKED_DIRS = ["reports", "automations", "community-reports"] as const;

/** Check every YAML file in the given folders (relative to `root`). */
export function checkGraphFieldsInDirs(root: string, dirs: readonly string[] = GRAPH_CHECKED_DIRS): { reads: number; errors: string[] } {
  const errors: string[] = [];
  let reads = 0;
  for (const dir of dirs) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).sort()) {
      if (!/\.ya?ml$/.test(f)) continue;
      const file = `${dir}/${f}`;
      let doc: unknown;
      try {
        doc = parseYaml(readFileSync(join(abs, f), "utf8"));
      } catch {
        continue; // the loaders report YAML that does not parse
      }
      const found = collectGraphReads(doc, file);
      reads += found.length;
      for (const r of found) errors.push(...checkGraphRead(r));
    }
  }
  return { reads, errors };
}
