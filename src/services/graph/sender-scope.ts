import { isEmailAddress } from "@/db/dao/users";

/**
 * Limits Argus's app to its sender mailbox(es) with Exchange Online RBAC for Applications,
 * over Microsoft Graph (beta: /roleManagement/exchange). One custom app scope per Argus
 * app, filtered to the configured senders, plus "Application Mail.Read" (bounces) and
 * "Application Mail.Send" assignments on it. Idempotent: re-run on every sender change.
 *
 * Runs only with the signed-in admin's delegated token (RoleManagement.ReadWrite.Exchange),
 * never with Argus's own app token. Microsoft applies it in 30 minutes to 2 hours.
 * Verified against a real tenant 2026-12-06 (tasks/bounce-back.md, "Spike results").
 */

/** One Graph beta call with the admin's token. Paths start at /roleManagement/... */
export type ScopeCall = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) => Promise<{ status: number; json: Record<string, unknown> }>;

export interface SenderScopeResult {
  scopeId: string;
  assignmentIds: string[];
  senders: string[];
  filter: string;
  /** False when an existing scope was updated. */
  created: boolean;
}

const ROLES = ["Application Mail.Read", "Application Mail.Send"] as const;

/** Exchange recipient filter for the senders. Refuses anything that is not a plain email address. */
export function senderFilter(senders: string[]): string {
  if (senders.length === 0) throw new Error("No sender mailbox to limit Argus to");
  return senders
    .map((s) => {
      const a = s.trim();
      if (!isEmailAddress(a) || /\s/.test(a)) throw new Error(`Not an email address: ${a}`);
      return `PrimarySmtpAddress -eq '${a.replace(/'/g, "''")}'`;
    })
    .join(" -or ");
}

function list<T>(json: Record<string, unknown>): T[] {
  return (json.value as T[] | undefined) ?? [];
}

function must<T extends { status: number; json: Record<string, unknown> }>(res: T, what: string): T {
  if (res.status >= 300) {
    const msg = (res.json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
    throw new Error(`${what} failed: ${msg}`);
  }
  return res;
}

export async function applySenderScope(
  call: ScopeCall,
  opts: { spId: string; appId: string; senders: string[] },
): Promise<SenderScopeResult> {
  const senders = [...new Map(opts.senders.map((s) => [s.trim().toLowerCase(), s.trim()])).values()];
  const filter = senderFilter(senders);

  const defs = list<{ id: string; displayName: string }>(
    must(await call("GET", "/roleManagement/exchange/roleDefinitions?$top=999"), "Reading Exchange roles").json,
  );
  const roleIds = ROLES.map((name) => {
    const def = defs.find((d) => d.displayName === name);
    if (!def) throw new Error(`This tenant has no "${name}" role in Exchange Online`);
    return def.id;
  });

  const name = `Argus senders (${opts.appId})`;
  const customAttributes = { Exclusive: false, RecipientFilter: filter };
  const existing = list<{ id: string; displayName: string; customAttributes?: { RecipientFilter?: string } }>(
    must(await call("GET", "/roleManagement/exchange/customAppScopes"), "Reading Exchange scopes").json,
  ).find((s) => s.displayName === name);

  let scopeId: string;
  if (existing) {
    scopeId = existing.id;
    if (existing.customAttributes?.RecipientFilter !== filter) {
      must(await call("PATCH", `/roleManagement/exchange/customAppScopes/${scopeId}`, { customAttributes }), "Updating the sender scope");
    }
  } else {
    const created = must(
      await call("POST", "/roleManagement/exchange/customAppScopes", { type: "RecipientScope", displayName: name, customAttributes }),
      "Creating the sender scope",
    );
    scopeId = String(created.json.id);
  }

  const principalId = `/ServicePrincipals/${opts.spId}`;
  const current = list<{ id: string; principalId: string; roleDefinitionId: string; appScopeId?: string | null }>(
    must(await call("GET", "/roleManagement/exchange/roleAssignments"), "Reading Exchange role assignments").json,
  ).filter((a) => a.principalId === principalId && a.appScopeId === scopeId);

  const assignmentIds: string[] = [];
  for (const roleDefinitionId of roleIds) {
    const have = current.find((a) => a.roleDefinitionId === roleDefinitionId);
    if (have) {
      assignmentIds.push(have.id);
      continue;
    }
    const made = must(
      await call("POST", "/roleManagement/exchange/roleAssignments", { principalId, roleDefinitionId, directoryScopeId: "/", appScopeId: scopeId }),
      "Assigning the mailbox role",
    );
    assignmentIds.push(String(made.json.id));
  }

  return { scopeId, assignmentIds, senders, filter, created: !existing };
}

/** ScopeCall bound to an admin access token, using fetch against Graph beta. */
export function graphBetaCall(token: string, f: typeof fetch = fetch): ScopeCall {
  return async (method, path, body) => {
    const res = await f(`https://graph.microsoft.com/beta${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  };
}
