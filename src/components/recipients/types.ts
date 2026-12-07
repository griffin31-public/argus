export interface CachedMember {
  id?: string;
  displayName: string;
  email: string;
  source: "entra" | "static";
}

export interface RecipientGroupItem {
  id: string;
  name: string;
  description: string;
  entraGroupId: string | null;
  entraDisplayName: string | null;
  managedByArgus: boolean;
  staticMembers: string[];
  cachedEntraMembers: CachedMember[];
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  resolvedEmails: string[];
  memberCount: number;
}

export interface EntraUserOption {
  id: string;
  displayName: string;
  email: string;
}

/** Member changes, saved at once (PUT /api/recipient-groups/:id/members). */
export interface MemberChange {
  addEntraUserIds?: string[];
  removeEntraUserIds?: string[];
  addStaticEmails?: string[];
  removeStaticEmails?: string[];
}

export type Msg = { ok: boolean; text: string } | null;

export async function api<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const body = await fetch(url, { headers: { "content-type": "application/json" }, ...init }).then((r) => r.json());
  return body.success ? { ok: true, data: body.data as T } : { ok: false, error: body.error?.message ?? "Request failed" };
}
