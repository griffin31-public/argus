import { z } from "zod";
import { GraphApiError } from "@/lib/errors";
import { getSharedGraphClient, graphErrorMessage, liveGraphTransport, requestIdFromError, type GraphTransport } from "./client";

/**
 * Microsoft Graph Tenant Configuration Management (TCM, v1.0):
 * configuration monitors, their runs, the drifts they find, and snapshots.
 * https://learn.microsoft.com/en-us/graph/api/resources/unified-tenant-configuration-management-api-overview
 *
 * Reads go through the reporting transport (ConfigurationMonitoring.Read.All).
 * Writes (monitors, snapshots) need ConfigurationMonitoring.ReadWrite.All and a
 * caller-supplied writer: there is deliberately no default, so nothing here can
 * change the tenant until a writer is wired up on purpose.
 */

const BASE = "/admin/configurationManagement";

const baselineResourceSchema = z.object({
  displayName: z.string(),
  resourceType: z.string(),
  properties: z.record(z.string(), z.unknown()),
});
export type TcmBaselineResource = z.infer<typeof baselineResourceSchema>;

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

async function liveGetOne(path: string): Promise<unknown> {
  try {
    return await getSharedGraphClient().api(path).get();
  } catch (err) {
    throw new GraphApiError(graphErrorMessage(err, path), {
      graphStatus: (err as { statusCode?: number }).statusCode,
      requestId: requestIdFromError(err),
      cause: err,
    });
  }
}

/** OData string literal: single quotes doubled. */
const odataString = (s: string) => `'${s.replace(/'/g, "''")}'`;

function parseAll<T>(schema: z.ZodType<T>, rows: unknown[], what: string): T[] {
  return rows.map((row) => {
    const r = schema.safeParse(row);
    if (!r.success) throw new GraphApiError(`Unexpected ${what} from Microsoft Graph: ${r.error.issues[0]?.message ?? "invalid shape"}`);
    return r.data;
  });
}

async function list<T>(schema: z.ZodType<T>, path: string, what: string, deps: TcmDeps): Promise<T[]> {
  const { value } = await (deps.transport ?? liveGraphTransport).get<unknown>(path);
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
  return parseAll(tcmSnapshotJobSchema, [body], "snapshot job")[0];
}

// ---- Writes: written for later phases, not called anywhere yet. ----

/** POST/PATCH to Graph. Callers pass one on purpose (see the module note). */
export interface TcmWriter {
  post(path: string, body: unknown): Promise<unknown>;
  patch(path: string, body: unknown): Promise<unknown>;
}

export interface MonitorInput {
  displayName: string;
  description?: string;
  baseline: { displayName: string; description?: string; resources: TcmBaselineResource[] };
}

const monitorInputSchema = z.object({
  displayName: z.string().min(1),
  description: z.string().optional(),
  baseline: z.object({
    displayName: z.string().min(1),
    description: z.string().optional(),
    resources: z.array(baselineResourceSchema).min(1),
  }),
});

export async function createMonitor(input: MonitorInput, writer: TcmWriter): Promise<TcmMonitor> {
  const body = monitorInputSchema.parse(input);
  return parseAll(tcmMonitorSchema, [await writer.post(`${BASE}/configurationMonitors`, body)], "monitor")[0];
}

/** Graph answers 204: nothing to parse. */
export async function updateMonitor(id: string, input: Partial<MonitorInput>, writer: TcmWriter): Promise<void> {
  await writer.patch(`${BASE}/configurationMonitors/${encodeURIComponent(id)}`, monitorInputSchema.partial().parse(input));
}

const snapshotInputSchema = z.object({
  displayName: z.string().min(1),
  description: z.string().optional(),
  resources: z.array(z.string().regex(/^microsoft\.[a-z]+\.[a-z0-9]+$/)).min(1),
});

export async function createSnapshot(input: z.input<typeof snapshotInputSchema>, writer: TcmWriter): Promise<TcmSnapshotJob> {
  const res = await writer.post(`${BASE}/configurationSnapshots/createSnapshot`, snapshotInputSchema.parse(input));
  return parseAll(tcmSnapshotJobSchema, [res], "snapshot job")[0];
}
