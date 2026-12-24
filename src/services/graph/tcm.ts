import { z } from "zod";
import { GraphApiError, ValidationError } from "@/lib/errors";
import { isGraphNextLink, type GraphTransport } from "./client";
import { TCM_TYPE } from "@/plugins/yaml-drift-packs";
import { activeDriftApp } from "./drift-client";

/**
 * Microsoft Graph Tenant Configuration Management (TCM, v1.0):
 * configuration monitors, their runs, the drifts they find, and snapshots.
 * https://learn.microsoft.com/en-us/graph/api/resources/unified-tenant-configuration-management-api-overview
 *
 * Everything goes through the dedicated drift app (ConfigurationMonitoring.ReadWrite.All),
 * never the reporting or automation app. Monitors only watch: nothing here changes a
 * tenant setting.
 */

const BASE = "/admin/configurationManagement";

/** TCM requires 8–32 letters, digits and spaces for monitor and snapshot display names. */
const TCM_DISPLAY_NAME_RE = /^[A-Za-z0-9 ]{8,32}$/;
const tcmDisplayNameSchema = z
  .string()
  .trim()
  .regex(TCM_DISPLAY_NAME_RE, "TCM displayName must be 8–32 letters, digits or spaces");

const baselineResourceSchema = z.object({
  displayName: z.string(),
  resourceType: z.string(),
  properties: z.record(z.string(), z.unknown()),
});

export const tcmBaselineSchema = z
  .object({
    id: z.string().nullish(),
    displayName: z.string(),
    description: z.string().nullish(),
    resources: z.array(baselineResourceSchema),
  })
  .loose();
export type TcmBaseline = z.infer<typeof tcmBaselineSchema>;

export const tcmMonitorSchema = z
  .object({
    id: z.string(),
    displayName: z.string(),
    description: z.string().nullish(),
    mode: z.string(),
    status: z.string(),
    monitorRunFrequencyInHours: z.number().nullish(),
    inactivationReason: z.string().nullish(),
    createdDateTime: z.string().nullish(),
    lastModifiedDateTime: z.string().nullish(),
  })
  .loose();
export type TcmMonitor = z.infer<typeof tcmMonitorSchema>;

export const tcmMonitoringResultSchema = z
  .object({
    id: z.string(),
    monitorId: z.string(),
    runStatus: z.string(),
    runInitiationDateTime: z.string().nullish(),
    runCompletionDateTime: z.string().nullish(),
    driftsCount: z.number().nullish(),
  })
  .loose();
export type TcmMonitoringResult = z.infer<typeof tcmMonitoringResultSchema>;

export const tcmDriftSchema = z
  .object({
    id: z.string(),
    monitorId: z.string(),
    resourceType: z.string(),
    baselineResourceDisplayName: z.string().nullish(),
    firstReportedDateTime: z.string().nullish(),
    status: z.string(),
    resourceInstanceIdentifier: z.record(z.string(), z.unknown()).nullish(),
    driftedProperties: z
      .array(z.object({ propertyName: z.string(), currentValue: z.unknown(), desiredValue: z.unknown() }).loose())
      .nullish(),
  })
  .loose();
export type TcmDrift = z.infer<typeof tcmDriftSchema>;

export const tcmSnapshotJobSchema = z
  .object({
    id: z.string(),
    displayName: z.string().nullish(),
    status: z.string(),
    createdDateTime: z.string().nullish(),
    completedDateTime: z.string().nullish(),
    resourceLocation: z.string().nullish(),
    resources: z.array(z.string()).nullish(),
    errorDetails: z.array(z.string()).nullish(),
  })
  .loose();
export type TcmSnapshotJob = z.infer<typeof tcmSnapshotJobSchema>;

export interface TcmDeps {
  /** List reads (paging + retry). */
  transport?: Pick<GraphTransport, "get">;
  /** One object by path. */
  getOne?: (path: string) => Promise<unknown>;
}

const liveGetOne = async (path: string) => (await activeDriftApp().transport.getOne(path)).data;

/** OData string literal: single quotes doubled. */
const odataString = (s: string) => `'${s.replace(/'/g, "''")}'`;

function parseAll<T>(schema: z.ZodType<T>, rows: unknown[], what: string): T[] {
  return rows.map((row) => {
    const r = schema.safeParse(row);
    if (!r.success) throw new GraphApiError(`Unexpected ${what} from Microsoft Graph: ${r.error.issues[0]?.message ?? "invalid shape"}`);
    return r.data;
  });
}

const parseOne = <T>(schema: z.ZodType<T>, row: unknown, what: string): T => parseAll(schema, [row], what)[0];

async function list<T>(schema: z.ZodType<T>, path: string, what: string, deps: TcmDeps): Promise<T[]> {
  const { value } = await (deps.transport ?? activeDriftApp().transport).get<unknown>(path);
  return parseAll(schema, value, what);
}

export function listMonitors(deps: TcmDeps = {}): Promise<TcmMonitor[]> {
  return list(tcmMonitorSchema, `${BASE}/configurationMonitors`, "monitor", deps);
}

export function listMonitoringResults(opts: { monitorId?: string } = {}, deps: TcmDeps = {}): Promise<TcmMonitoringResult[]> {
  const filter = opts.monitorId ? `?$filter=monitorId eq ${odataString(opts.monitorId)}` : "";
  return list(tcmMonitoringResultSchema, `${BASE}/configurationMonitoringResults${filter}`, "monitoring result", deps);
}

/** `driftedProperties` and `resourceInstanceIdentifier` only come back when selected. */
const DRIFT_SELECT =
  "id,monitorId,resourceType,baselineResourceDisplayName,firstReportedDateTime,status,resourceInstanceIdentifier,driftedProperties";

export function listDrifts(opts: { monitorId?: string } = {}, deps: TcmDeps = {}): Promise<TcmDrift[]> {
  const filter = opts.monitorId ? `&$filter=monitorId eq ${odataString(opts.monitorId)}` : "";
  return list(tcmDriftSchema, `${BASE}/configurationDrifts?$select=${DRIFT_SELECT}${filter}`, "drift", deps);
}

const SNAPSHOT_SELECT = "id,displayName,status,createdDateTime,completedDateTime,resourceLocation,resources,errorDetails";

export async function getSnapshotJob(id: string, deps: TcmDeps = {}): Promise<TcmSnapshotJob> {
  const body = await (deps.getOne ?? liveGetOne)(`${BASE}/configurationSnapshotJobs/${encodeURIComponent(id)}?$select=${SNAPSHOT_SELECT}`);
  return parseOne(tcmSnapshotJobSchema, body, "snapshot job");
}

/**
 * Convert a `resourceLocation` returned on a succeeded snapshot job into a safe
 * Graph-relative path (`/admin/...` or `/beta/admin/...`), refusing non-Graph URLs
 * so the drift app's bearer token is never sent off-origin.
 */
function snapshotLocationToPath(resourceLocation: string): string {
  const trimmed = resourceLocation.trim();
  if (!isGraphNextLink(trimmed)) {
    throw new ValidationError("Snapshot resourceLocation must point to https://graph.microsoft.com/");
  }
  const parsed = new URL(trimmed);
  const full = `${parsed.pathname}${parsed.search}`;
  if (full.startsWith("/v1.0/")) return full.slice("/v1.0".length);
  if (full.startsWith("/beta/")) return full;
  throw new ValidationError("Unexpected Graph API version in snapshot resourceLocation");
}

/** Download and parse the extracted `configurationBaseline` of a completed snapshot job. */
export async function fetchSnapshotBaseline(resourceLocation: string, deps: TcmDeps = {}): Promise<TcmBaseline> {
  const path = snapshotLocationToPath(resourceLocation);
  const body = await (deps.getOne ?? liveGetOne)(path);
  return parseOne(tcmBaselineSchema, body, "snapshot baseline");
}

// ---- Writes: monitors and snapshots (TCM objects, not tenant settings). ----

export interface TcmWriter {
  post(path: string, body: unknown): Promise<unknown>;
  patch(path: string, body: unknown): Promise<unknown>;
  delete(path: string): Promise<void>;
}

const liveWriter: TcmWriter = {
  post: async (path, body) => (await activeDriftApp().transport.post(path, body)).data,
  patch: async (path, body) => (await activeDriftApp().transport.patch(path, body)).data,
  delete: async (path) => {
    await activeDriftApp().transport.delete(path);
  },
};

const monitorInputSchema = z.object({
  displayName: tcmDisplayNameSchema,
  description: z.string().optional(),
  baseline: z.object({
    displayName: z.string().min(1),
    description: z.string().optional(),
    resources: z.array(baselineResourceSchema).min(1),
  }),
});

const monitorUpdateSchema = monitorInputSchema.partial().extend({
  status: z.enum(["active", "inactive"]).optional(),
});

export type MonitorInput = z.input<typeof monitorInputSchema>;
type MonitorUpdateInput = z.input<typeof monitorUpdateSchema>;

export async function createMonitor(input: MonitorInput, writer: TcmWriter = liveWriter): Promise<TcmMonitor> {
  const body = monitorInputSchema.parse(input);
  return parseOne(tcmMonitorSchema, await writer.post(`${BASE}/configurationMonitors`, body), "monitor");
}

/** Graph answers 204: nothing to parse. */
export async function updateMonitor(id: string, input: MonitorUpdateInput, writer: TcmWriter = liveWriter): Promise<void> {
  await writer.patch(`${BASE}/configurationMonitors/${encodeURIComponent(id)}`, monitorUpdateSchema.parse(input));
}

export async function deleteMonitor(id: string, writer: TcmWriter = liveWriter): Promise<void> {
  await writer.delete(`${BASE}/configurationMonitors/${encodeURIComponent(id)}`);
}

/**
 * Idempotently create or update a pack's TCM monitor. Guards against duplicate
 * monitors if an earlier POST succeeded after a transient 5xx/429 retry by
 * checking `existingId` first, then matching `displayName` in `listMonitors()`.
 * The name must be unique to this Argus: a match is overwritten.
 */
export async function ensureMonitor(
  input: MonitorInput,
  opts: { existingId?: string | null; writer?: TcmWriter; deps?: TcmDeps } = {},
): Promise<{ id: string; created: boolean }> {
  const body = monitorInputSchema.parse(input);
  const writer = opts.writer ?? liveWriter;
  const monitors = await listMonitors(opts.deps);
  const match =
    (opts.existingId ? monitors.find((m) => m.id === opts.existingId) : undefined) ??
    monitors.find((m) => m.displayName.toLowerCase() === body.displayName.toLowerCase());
  if (match) {
    await updateMonitor(match.id, { ...body, status: "active" }, writer);
    return { id: match.id, created: false };
  }
  const created = await createMonitor(body, writer);
  return { id: created.id, created: true };
}

const snapshotInputSchema = z.object({
  displayName: tcmDisplayNameSchema,
  description: z.string().optional(),
  resources: z.array(z.string().regex(TCM_TYPE)).min(1),
});

export async function createSnapshot(input: z.input<typeof snapshotInputSchema>, writer: TcmWriter = liveWriter): Promise<TcmSnapshotJob> {
  const res = await writer.post(`${BASE}/configurationSnapshots/createSnapshot`, snapshotInputSchema.parse(input));
  return parseOne(tcmSnapshotJobSchema, res, "snapshot job");
}

export async function deleteSnapshotJob(id: string, writer: TcmWriter = liveWriter): Promise<void> {
  await writer.delete(`${BASE}/configurationSnapshotJobs/${encodeURIComponent(id)}`);
}
