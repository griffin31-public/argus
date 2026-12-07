import type { ProtectedPrincipal } from "@/db/schema";
import type { AutomationGraphTransport, ProtectedAccounts, ProtectsKind } from "./types";

/**
 * The tenant-wide protected accounts list (Settings → Automations), turned into object IDs
 * with read-only Graph calls before a plan. An entry that can't be resolved throws: a typo
 * must never leave an account unprotected without anyone noticing.
 */

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProtectedAccountError extends Error {}

/** How one entry resolved, for the Settings "Check" button. */
export interface ProtectedEntryCheck {
  kind: ProtectedPrincipal["kind"];
  value: string;
  ok: boolean;
  /** What it became: a user's UPN, a group's name and member count, an app's name. */
  detail: string;
}

interface Resolved {
  ids: string[];
  label: string;
}

const isNotFound = (err: unknown) => {
  const status = (err as { graphStatus?: number; statusCode?: number })?.graphStatus ?? (err as { statusCode?: number })?.statusCode;
  return status === 404 || status === 400;
};

async function resolveEntry(transport: AutomationGraphTransport, entry: ProtectedPrincipal): Promise<Resolved> {
  const value = entry.value.trim();
  const missing = (what: string) => new ProtectedAccountError(`Protected account "${value}" (${what}) was not found in the tenant. Fix or remove it in Settings → Protected accounts.`);
  try {
    if (entry.kind === "user") {
      const { data } = await transport.getOne<{ id?: string; userPrincipalName?: string }>(
        `/users/${encodeURIComponent(value)}?$select=id,userPrincipalName`,
      );
      if (!data?.id) throw missing("user");
      return { ids: [data.id, data.userPrincipalName ?? "", value].filter(Boolean), label: data.userPrincipalName ?? data.id };
    }
    if (entry.kind === "group") {
      if (!GUID.test(value)) throw missing("group");
      const { data } = await transport.getOne<{ id?: string; displayName?: string }>(`/groups/${value}?$select=id,displayName`);
      if (!data?.id) throw missing("group");
      const members = await transport.get<{ id?: string; userPrincipalName?: string }>(
        `/groups/${value}/transitiveMembers/microsoft.graph.user?$select=id,userPrincipalName&$top=999`,
      );
      if (members.truncated) {
        throw new ProtectedAccountError(`Protected group "${data.displayName ?? value}" has too many members to read in full. Use a smaller group.`);
      }
      const ids = members.value.flatMap((m) => [m.id ?? "", m.userPrincipalName ?? ""]).filter(Boolean);
      return { ids: [data.id, ...ids], label: `${data.displayName ?? data.id} (${members.value.length} members)` };
    }
    if (!GUID.test(value)) throw missing("app");
    const { data } = await transport.getOne<{ id?: string; appId?: string; displayName?: string }>(
      `/servicePrincipals(appId='${value}')?$select=id,appId,displayName`,
    );
    if (!data?.id) throw missing("app");
    // An app registered in another tenant has no app registration here.
    const app = await transport
      .getOne<{ id?: string }>(`/applications(appId='${value}')?$select=id`)
      .then((r) => r.data?.id ?? "")
      .catch((err) => {
        if (isNotFound(err)) return "";
        throw err;
      });
    return { ids: [value, data.id, app].filter(Boolean), label: data.displayName ?? value };
  } catch (err) {
    if (err instanceof ProtectedAccountError) throw err;
    if (isNotFound(err)) throw missing(entry.kind);
    throw err;
  }
}

const lower = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))];

/**
 * Resolve the entries an automation needs: users and groups for `users`, apps for `apps`,
 * the break-glass users and groups for `breakGlass`. Nothing is read when nothing is needed.
 */
export async function resolveProtectedAccounts(
  transport: AutomationGraphTransport,
  entries: ProtectedPrincipal[],
  mode: ProtectedAccounts["mode"],
  needs: ProtectsKind[],
): Promise<ProtectedAccounts> {
  const out: ProtectedAccounts = { mode, users: [], apps: [], breakGlassUsers: [], breakGlassUserIds: [], breakGlassGroupIds: [] };
  const wantUsers = needs.includes("users");
  const wantApps = needs.includes("apps");
  const wantBreakGlass = needs.includes("breakGlass");
  for (const entry of entries) {
    const isPerson = entry.kind !== "app";
    const forUsers = wantUsers && isPerson;
    const forBreakGlass = wantBreakGlass && isPerson && entry.breakGlass === true;
    if (!forUsers && !forBreakGlass && !(wantApps && entry.kind === "app")) continue;
    if (forBreakGlass && entry.kind === "group") {
      // The guardrails exclude the group itself; its members are checked by the guardrail.
      if (!GUID.test(entry.value)) throw new ProtectedAccountError(`Break-glass group "${entry.value}" is not a group object ID.`);
      out.breakGlassGroupIds.push(entry.value.toLowerCase());
      if (!forUsers) continue;
    }
    const r = await resolveEntry(transport, entry);
    if (entry.kind === "app") out.apps.push(...r.ids);
    else if (forUsers) out.users.push(...r.ids);
    if (forBreakGlass && entry.kind === "user") {
      out.breakGlassUsers.push(entry.value.trim());
      out.breakGlassUserIds.push(r.ids[0].toLowerCase());
    }
  }
  out.users = lower(out.users);
  out.apps = lower(out.apps);
  out.breakGlassUserIds = lower(out.breakGlassUserIds);
  out.breakGlassGroupIds = lower(out.breakGlassGroupIds);
  return out;
}

/** Resolve every entry on its own, for the Settings "Check" button. Never throws for one bad entry. */
export async function checkProtectedAccounts(transport: AutomationGraphTransport, entries: ProtectedPrincipal[]): Promise<ProtectedEntryCheck[]> {
  const out: ProtectedEntryCheck[] = [];
  for (const entry of entries) {
    try {
      const r = await resolveEntry(transport, entry);
      out.push({ kind: entry.kind, value: entry.value, ok: true, detail: r.label });
    } catch (err) {
      out.push({ kind: entry.kind, value: entry.value, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}
