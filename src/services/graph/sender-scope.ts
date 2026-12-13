import { isEmailAddress } from "@/db/dao/users";

/**
 * Limits Argus's app to its sender mailbox(es) with Exchange Online RBAC for Applications,
 * over Microsoft Graph (beta: /roleManagement/exchange): one "Application Mail.Read" and one
 * "Application Mail.Send" assignment per sender, each scoped to that sender's user object
 * (directoryScopeId "/Users/{id}"). Idempotent: re-run on every sender change; assignments
 * for senders no longer configured, or tenant-wide ones, are removed.
 *
 * SAFETY: every created assignment is read back. Exchange silently stored a custom-app-scope
 * assignment as tenant-wide in a real tenant (2026-12-06), so anything not stored exactly as
 * requested is deleted again and the call fails. Never trust the POST response alone.
 *
 * Runs only with the signed-in admin's delegated token (RoleManagement.ReadWrite.Exchange),
 * never with Argus's own app token. Microsoft applies it in 30 minutes to 2 hours.
 */

/** One Graph beta call with the admin's token. Paths start at /roleManagement/... or /users/... */
export type ScopeCall = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) => Promise<{ status: number; json: Record<string, unknown> }>;

export interface SenderScopeResult {
  senders: string[];
  /** directoryScopeId per sender, e.g. "/Users/<object id>". */
  scopes: string[];
  assignmentIds: string[];
  removed: number;
}

interface Assignment {
  id: string;
  principalId: string;
  roleDefinitionId: string;
  directoryScopeId?: string | null;
  appScopeId?: string | null;
}

const ROLES = ["Application Mail.Read", "Application Mail.Send"] as const;

function must(res: { status: number; json: Record<string, unknown> }, what: string) {
  if (res.status >= 300) {
    const msg = (res.json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
    throw new Error(`${what} failed: ${msg}`);
  }
  return res;
}

/** Every page of a Graph list (Exchange returns built-in assignments too, so it pages). */
async function listAll<T>(call: ScopeCall, path: string, what: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  for (let page = 0; next && page < 50; page++) {
    const res = must(await call("GET", next), what);
    out.push(...((res.json.value as T[] | undefined) ?? []));
    const link = res.json["@odata.nextLink"];
    next = typeof link === "string" ? link.replace(/^https:\/\/graph\.microsoft\.com\/beta/, "") : undefined;
  }
  return out;
}

export function validSenders(senders: string[]): string[] {
  const seen = new Set<string>();
  const unique = senders.map((s) => s.trim()).filter((s) => !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
  if (unique.length === 0) throw new Error("No sender mailbox to limit Argus to");
  for (const a of unique) if (!isEmailAddress(a) || /\s/.test(a)) throw new Error(`Not an email address: ${a}`);
  return unique;
}

export async function applySenderScope(
  call: ScopeCall,
  opts: { spId: string; senders: string[] },
): Promise<SenderScopeResult> {
  const senders = validSenders(opts.senders);
  const principalId = `/ServicePrincipals/${opts.spId}`;

  const defs = await listAll<{ id: string; displayName: string }>(call, "/roleManagement/exchange/roleDefinitions?$top=999", "Reading Exchange roles");
  const roleIds = ROLES.map((name) => {
    const def = defs.find((d) => d.displayName === name);
    if (!def) throw new Error(`This tenant has no "${name}" role in Exchange Online`);
    return def.id;
  });

  const scopes: string[] = [];
  for (const s of senders) {
    const user = must(await call("GET", `/users/${encodeURIComponent(s)}?$select=id`), `Finding mailbox ${s}`);
    scopes.push(`/Users/${String(user.json.id)}`);
  }

  const mine = (await listAll<Assignment>(call, "/roleManagement/exchange/roleAssignments", "Reading Exchange role assignments")).filter(
    (a) => a.principalId === principalId && roleIds.includes(a.roleDefinitionId),
  );

  // Remove what is broader than wanted (tenant-wide, custom scopes) or for senders no longer configured.
  let removed = 0;
  for (const a of mine) {
    const keep = !a.appScopeId && a.directoryScopeId && scopes.includes(a.directoryScopeId);
    if (keep) continue;
    must(await call("DELETE", `/roleManagement/exchange/roleAssignments/${a.id}`), "Removing an old mailbox assignment");
    removed++;
  }

  const assignmentIds: string[] = [];
  for (const directoryScopeId of scopes) {
    for (const roleDefinitionId of roleIds) {
      const have = mine.find((a) => !a.appScopeId && a.directoryScopeId === directoryScopeId && a.roleDefinitionId === roleDefinitionId);
      if (have) {
        assignmentIds.push(have.id);
        continue;
      }
      const made = must(
        await call("POST", "/roleManagement/exchange/roleAssignments", { principalId, roleDefinitionId, directoryScopeId, appScopeId: null }),
        "Assigning the mailbox role",
      );
      const id = String(made.json.id);
      // Read back: only what Exchange actually stored counts.
      const back = must(await call("GET", `/roleManagement/exchange/roleAssignments/${id}`), "Checking the mailbox assignment");
      if (back.json.directoryScopeId !== directoryScopeId || back.json.appScopeId) {
        await call("DELETE", `/roleManagement/exchange/roleAssignments/${id}`);
        throw new Error(`Exchange stored a broader assignment than requested (${String(back.json.directoryScopeId)}); it was removed`);
      }
      assignmentIds.push(id);
    }
  }

  return { senders, scopes, assignmentIds, removed };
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
