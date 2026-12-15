import { z } from "zod";

/**
 * Build a relative Graph GET from YAML. Query options are emitted in the order
 * they appear in the YAML, so a report keeps the exact request it always made.
 * Tokens: `{{daysAgo:N}}` (no milliseconds), `{{isoDaysAgo:N}}` (full ISO), `{{now}}`.
 */
export const graphQuerySchema = z
  .object({
    api: z.enum(["v1.0", "beta"]).default("v1.0"),
    /** `csv` for the usage reports (`/reports/get…(period='D7')`), which download a CSV. */
    format: z.enum(["json", "csv"]).default("json"),
    path: z
      .string()
      .min(2)
      .max(300)
      .refine((v) => v.startsWith("/"), "path must start with '/'")
      .refine((v) => !v.includes("://") && !v.split("/").some((s) => s === ".." || s === "."), "external URLs and '.'/'..' segments are forbidden")
      .refine((v) => !v.includes("?"), "put query options in filter/select/top, not in path")
      .refine((v) => !v.startsWith("/beta/") && !v.startsWith("/v1.0/"), "set the version with `api`, not in path"),
    filter: z.string().min(1).max(600).refine((v) => !/[&#]|:\/\//.test(v), "filter can't contain & # or a URL").optional(),
    select: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/)).min(1).max(30).optional(),
    expand: z.string().min(1).max(200).refine((v) => !/[&#?]|:\/\//.test(v), "expand can't contain & # ? or a URL").optional(),
    orderby: z.string().regex(/^[A-Za-z][A-Za-z0-9/]*( (asc|desc))?$/).optional(),
    top: z.number().int().min(1).max(1000).optional(),
  })
  .strict();

export type GraphQuery = z.infer<typeof graphQuerySchema>;

/**
 * A request an operator types into the job: each key names the job parameter that
 * holds it. Only for built-in reports (no built-in report uses it today).
 */
export const graphFromParamsSchema = z
  .object({
    path: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    filter: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
    select: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
    /** Error text when the path parameter is missing. */
    missing: z.string().min(1).max(200),
  })
  .strict();

/**
 * A typed endpoint must be a relative Graph path: one leading "/", no scheme or
 * host, no "." or ".." segments (also percent-encoded), no backslash or fragment,
 * and the version only as "/beta/..." (v1.0 is the default).
 */
function assertRelativeGraphPath(endpoint: string): void {
  const [path] = endpoint.split("?");
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    /* keep the raw path: an invalid escape is rejected below */
  }
  const ok =
    path.startsWith("/") &&
    !path.startsWith("//") &&
    !endpoint.includes("://") &&
    !/[\\#\s]/.test(endpoint) &&
    !path.startsWith("/v1.0/") &&
    !decoded.split("/").some((seg) => seg === "." || seg === "..") &&
    !/%(?![0-9a-fA-F]{2})/.test(path);
  if (!ok) throw new Error(`Endpoint "${endpoint}" must be a relative Microsoft Graph path such as /users or /beta/auditLogs/signIns`);
}

/** $filter / $select text may not add more query options. */
function assertOptionText(name: "filter" | "select", value: string): void {
  if (/[&#?]|:\/\//.test(value)) throw new Error(`The ${name} parameter can't contain &, #, ? or a URL`);
}

/** Build the request from job parameters (`graphFromParams`). */
export function buildGraphPathFromParams(spec: z.infer<typeof graphFromParamsSchema>, params: Record<string, unknown>): string {
  const text = (k?: string) => (k && typeof params[k] === "string" ? (params[k] as string) : "");
  const endpoint = text(spec.path).trim();
  if (!endpoint) throw new Error(spec.missing);
  assertRelativeGraphPath(endpoint);
  if (text(spec.filter)) assertOptionText("filter", text(spec.filter));
  if (text(spec.select)) assertOptionText("select", text(spec.select));
  const qs: string[] = [];
  if (text(spec.filter)) qs.push(`$filter=${text(spec.filter)}`);
  if (text(spec.select)) qs.push(`$select=${text(spec.select)}`);
  return qs.length ? `${endpoint}${endpoint.includes("?") ? "&" : "?"}${qs.join("&")}` : endpoint;
}

const DAY_MS = 86_400_000;

export function resolveDateTokens(text: string, now: Date): string {
  const iso = (d: Date) => d.toISOString();
  return text
    .replace(/\{\{\s*isoDaysAgo:(\d{1,4})\s*\}\}/g, (_m, n: string) => iso(new Date(now.getTime() - Number(n) * DAY_MS)))
    .replace(/\{\{\s*daysAgo:(\d{1,4})\s*\}\}/g, (_m, n: string) =>
      iso(new Date(now.getTime() - Number(n) * DAY_MS)).replace(/\.\d{3}Z$/, "Z"),
    )
    .replace(/\{\{\s*now\s*\}\}/g, iso(now).replace(/\.\d{3}Z$/, "Z"));
}

const OPTION_KEYS = ["filter", "select", "expand", "orderby", "top"] as const;


/** @param keyOrder the query's keys as written in the YAML (Zod does not keep input order). */
export function buildGraphPath(q: GraphQuery, now: Date, keyOrder: readonly string[] = OPTION_KEYS): string {
  const order = [...keyOrder.filter((k) => (OPTION_KEYS as readonly string[]).includes(k)), ...OPTION_KEYS.filter((k) => !keyOrder.includes(k))];
  const qs: string[] = [];
  for (const k of order) {
    const v = q[k as (typeof OPTION_KEYS)[number]];
    if (v === undefined) continue;
    if (k === "filter") qs.push(`$filter=${resolveDateTokens(v as string, now)}`);
    else if (k === "select") qs.push(`$select=${(v as string[]).join(",")}`);
    else qs.push(`$${k}=${v}`);
  }
  const base = q.api === "beta" ? `/beta${q.path}` : q.path;
  return qs.length ? `${base}?${qs.join("&")}` : base;
}
