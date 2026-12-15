import { isAlreadyAssignedError } from "@/lib/graph-consent";
import { mapScopesToRoleIds } from "./permissions-grant";

export class GraphStepError extends Error {
  readonly correlationId?: string;
  constructor(message: string, correlationId?: string) {
    super(message);
    this.correlationId = correlationId;
  }
}

export async function graphReq(
  f: typeof fetch,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<{ status: number; ok: boolean; json: Record<string, unknown>; correlationId?: string }> {
  const res = await f(`https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const correlationId = res.headers.get("request-id") ?? res.headers.get("x-ms-request-id") ?? undefined;
  const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, ok: res.ok, json, correlationId };
}

export async function mustGraphReq(
  f: typeof fetch,
  token: string,
  path: string,
  init?: RequestInit,
) {
  const r = await graphReq(f, token, path, init);
  if (!r.ok) {
    const errObj = r.json.error as { message?: string; innerError?: { "request-id"?: string } } | undefined;
    const cid = errObj?.innerError?.["request-id"] ?? r.correlationId;
    throw new GraphStepError(errObj?.message ?? `Graph ${path} returned HTTP ${r.status}`, cid);
  }
  return r;
}

/** Find or create an Enterprise Service Principal for `appId`, retrying briefly for Entra replication. */
export async function ensureServicePrincipal(
  f: typeof fetch,
  accessToken: string,
  sleep: (ms: number) => Promise<void>,
  appId: string,
): Promise<string | undefined> {
  const safeId = appId.replace(/'/g, "''");
  for (let attempt = 0; attempt < 3; attempt++) {
    const lookup = await mustGraphReq(f, accessToken, `/servicePrincipals?$filter=appId eq '${safeId}'&$select=id`);
    const found = (lookup.json.value as Array<{ id: string }> | undefined)?.[0]?.id;
    if (found) return found;
    const created = await graphReq(f, accessToken, "/servicePrincipals", {
      method: "POST",
      body: JSON.stringify({ appId }),
    });
    if (created.ok && typeof created.json.id === "string") return created.json.id;
    await sleep(1000);
  }
  return undefined;
}

/** Grant Microsoft Graph application roles to `principalId` idempotently. */
export async function grantAppRoles(
  f: typeof fetch,
  accessToken: string,
  principalId: string,
  graphSpId: string,
  roles: Array<{ id: string; value: string }>,
  failContext = "",
): Promise<string[]> {
  const done: string[] = [];
  for (const role of roles) {
    const assign = await graphReq(f, accessToken, `/servicePrincipals/${principalId}/appRoleAssignments`, {
      method: "POST",
      body: JSON.stringify({ principalId, resourceId: graphSpId, appRoleId: role.id }),
    });
    const errMsg = (assign.json.error as { message?: string } | undefined)?.message;
    if (!assign.ok && !isAlreadyAssignedError(assign.status, errMsg)) {
      throw new GraphStepError(
        `Failed to grant ${role.value}${failContext}: ${errMsg ?? `HTTP ${assign.status}`}`,
        assign.correlationId,
      );
    }
    done.push(role.value);
  }
  return done;
}

/** Provision and grant a companion first-party service principal (e.g. Microsoft's UTCM SP). */
export async function provisionCompanionSp(opts: {
  f: typeof fetch;
  accessToken: string;
  sleep: (ms: number) => Promise<void>;
  graphSp: { id: string; appRoles?: Array<{ id: string; value: string }> };
  companion: { appId: string; label: string; requiredScopes: () => Promise<string[]> };
}): Promise<{ appId: string; spId: string; grantedCount: number; missingScopes: string[] }> {
  const { f, accessToken, sleep, graphSp, companion } = opts;
  const companionScopes = await companion.requiredScopes();
  const spId = await ensureServicePrincipal(f, accessToken, sleep, companion.appId);
  if (!spId) {
    throw new GraphStepError(
      `Failed to provision Microsoft's ${companion.label} service principal (${companion.appId})`,
    );
  }
  const granted = await grantAppRoles(
    f,
    accessToken,
    spId,
    graphSp.id,
    mapScopesToRoleIds(graphSp.appRoles ?? [], companionScopes),
    ` on ${companion.label}`,
  );
  return {
    appId: companion.appId,
    spId,
    grantedCount: granted.length,
    missingScopes: companionScopes.filter((s) => !granted.includes(s)),
  };
}
