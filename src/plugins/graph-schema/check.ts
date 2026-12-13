import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GRAPH_ROUTES, GRAPH_WRITE_ROUTES, type GraphMethod } from "./routes";
import GRAPH_FIELDS from "./graph-fields.generated.json";

/**
 * Checks the Graph calls in YAML reports and automations against Microsoft's Graph types:
 * - every read must be a known route (`routes.ts`) and every selected field must exist on
 *   that route's type (the beta type for `api: beta`);
 * - every write (`apply.writes`, action `rollback`s) must be a known write route, and every
 *   body key must be a field of its type, with a literal value that fits the field.
 * Used by `bun run plugin:validate` and `tests/graph-fields.test.ts`.
 */

type Api = "v1.0" | "beta";
interface ApiFields {
  types: Record<string, Record<string, string>>;
  enums: Record<string, string[]>;
}
const FIELDS = GRAPH_FIELDS as Record<Api, ApiFields>;
const ROUTES = new Map(GRAPH_ROUTES.map((r) => [r.path, r]));
const WRITE_ROUTES = new Map(GRAPH_WRITE_ROUTES.map((r) => [`${r.method} ${r.path}`, r]));

interface GraphRead {
  file: string;
  path: string;
  api: Api;
  select: string[];
}

interface GraphWrite {
  file: string;
  method: string;
  path: string;
  api: Api;
  /** The body as written in the YAML; undefined when there is none. */
  body: unknown;
  /** True for an action's rollback, which runs only when a change is undone. */
  rollback: boolean;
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

const apiOf = (obj: Record<string, unknown>, inherited: Api): Api => (obj.api === "beta" || obj.api === "v1.0" ? obj.api : inherited);

/**
 * Every Graph read in one parsed YAML file: objects with a `path` (report `graph`, joins,
 * lookups, automation `read`/`readEach`/`read` steps) and `readOne` strings. Writes
 * (`method`), `apply` and rollback blocks are not reads and are skipped.
 */
export function collectGraphReads(doc: unknown, file: string): GraphRead[] {
  const reads: GraphRead[] = [];
  const walk = (node: unknown, api: Api) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, api));
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const here = apiOf(obj, api);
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

/** Every Graph write in one parsed YAML file: objects with a `method` and a `path`, in `apply.writes` or a `rollback`. */
export function collectGraphWrites(doc: unknown, file: string): GraphWrite[] {
  const writes: GraphWrite[] = [];
  const walk = (node: unknown, api: Api, rollback: boolean) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, api, rollback));
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;
    const here = apiOf(obj, api);
    if (typeof obj.method === "string" && typeof obj.path === "string") {
      writes.push({ file, method: obj.method.toUpperCase(), path: splitPath(obj.path).path, api: here, body: obj.body, rollback });
    }
    for (const [key, value] of Object.entries(obj)) walk(value, here, rollback || key === "rollback");
  };
  walk(doc, "v1.0", false);
  return writes;
}

/** Problems with one read: an unknown route, or fields its Graph type doesn't have. */
export function checkGraphRead(read: GraphRead): string[] {
  const route = ROUTES.get(read.path);
  if (!route) {
    return [`${read.file}: Graph path ${read.path} is not in src/plugins/graph-schema/routes.ts (add it with its Graph type)`];
  }
  if (route.noSelect) return read.select.length ? [`${read.file}: ${read.path} ${route.noSelect}`] : [];
  const types = FIELDS[read.api].types;
  const missingTypes = route.types.filter((t) => !types[t]);
  if (missingTypes.length) return [`${read.file}: Graph type ${missingTypes.join(", ")} has no ${read.api} field list (run bun run graph:fields)`];
  const known = new Set(route.types.flatMap((t) => Object.keys(types[t])));
  return read.select
    .filter((f) => !known.has(f))
    .map((f) => `${read.file}: "${f}" is not a field of ${route.types.join(" / ") || read.path} (${read.api})`);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A value Argus builds at run time (`{{…}}`, `{ $: … }`, `$if`, …): its type is only known then. */
const isDynamic = (v: unknown) => (typeof v === "string" && v.includes("{{")) || (isObject(v) && Object.keys(v).some((k) => k.startsWith("$")));

function fits(kind: string, value: unknown, enums: Record<string, string[]>): boolean {
  if (value === null || isDynamic(value)) return true;
  if (kind.startsWith("enum:")) return typeof value === "string" && (enums[kind.slice(5)] ?? []).includes(value);
  switch (kind) {
    case "string":
    case "boolean":
    case "number":
      return typeof value === kind;
    case "array":
      return Array.isArray(value);
    case "object":
      return isObject(value);
    default:
      return true;
  }
}

function describeKind(kind: string, enums: Record<string, string[]>): string {
  if (kind.startsWith("enum:")) return `one of ${(enums[kind.slice(5)] ?? []).join(", ")}`;
  return { string: "text", boolean: "true or false", number: "a number", array: "a list", object: "an object" }[kind] ?? kind;
}

/** Problems with one write: an unknown route, a body key its type doesn't have, or a literal value that doesn't fit. */
export function checkGraphWrite(write: GraphWrite): string[] {
  const where = `${write.method} ${write.path}${write.rollback ? ", rollback" : ""}`;
  const route = WRITE_ROUTES.get(`${write.method as GraphMethod} ${write.path}`);
  if (!route) {
    return [`${write.file}: Graph write ${write.method} ${write.path} is not in src/plugins/graph-schema/routes.ts (add it to GRAPH_WRITE_ROUTES with its body type)`];
  }
  const body = write.body;
  if (body === undefined || body === null || isDynamic(body)) return [];
  if (!isObject(body)) return [`${write.file}: the body must be an object (${where})`];
  const keys = Object.keys(body).filter((k) => !k.startsWith("@odata."));
  if (!route.types && !route.params) return keys.length ? [`${write.file}: ${write.method} ${write.path} takes no body${write.rollback ? " (rollback)" : ""}`] : [];

  const { types, enums } = FIELDS[write.api];
  let fields: Record<string, string>;
  let label: string;
  if (route.params) {
    fields = route.params;
    label = "a parameter of this action";
  } else {
    let names = route.types ?? [];
    // `@odata.type: "#microsoft.graph.ipNamedLocation"` picks one of the route's types.
    const odataType = body["@odata.type"];
    if (typeof odataType === "string" && odataType.startsWith("#microsoft.graph.")) {
      const named = names.find((n) => n.toLowerCase() === odataType.slice("#microsoft.graph.".length).toLowerCase());
      if (named) names = [named];
    }
    const missing = names.filter((t) => !types[t]);
    if (missing.length) return [`${write.file}: Graph type ${missing.join(", ")} has no ${write.api} field list (run bun run graph:fields)`];
    fields = Object.assign({}, ...names.map((t) => types[t]));
    label = `a field of ${names.join(" / ")}`;
  }

  const errors: string[] = [];
  for (const key of keys) {
    const kind = fields[key];
    if (kind === undefined) errors.push(`${write.file}: "${key}" is not ${label} (${where})`);
    else if (!fits(kind, body[key], enums)) {
      errors.push(`${write.file}: "${key}" must be ${describeKind(kind, enums)}, not ${JSON.stringify(body[key])} (${where})`);
    }
  }
  return errors;
}

/** The YAML folders that ship with Argus. */
const GRAPH_CHECKED_DIRS = ["reports", "automations", "community-reports"];

/** Check every YAML file in those folders (relative to `root`). */
export function checkGraphFieldsInDirs(root: string): { reads: number; writes: number; errors: string[] } {
  const errors: string[] = [];
  let reads = 0;
  let writes = 0;
  for (const dir of GRAPH_CHECKED_DIRS) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).sort()) {
      if (!/\.ya?ml$/.test(f)) continue;
      const file = `${dir}/${f}`;
      let doc: unknown;
      try {
        doc = Bun.YAML.parse(readFileSync(join(abs, f), "utf8"));
      } catch {
        continue; // the loaders report YAML that does not parse
      }
      const foundReads = collectGraphReads(doc, file);
      reads += foundReads.length;
      for (const r of foundReads) errors.push(...checkGraphRead(r));
      const foundWrites = collectGraphWrites(doc, file);
      writes += foundWrites.length;
      for (const w of foundWrites) errors.push(...checkGraphWrite(w));
    }
  }
  return { reads, writes, errors };
}
