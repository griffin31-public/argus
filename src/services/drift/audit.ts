import type { AutomationGraphTransport } from "@/services/automations/types";

export interface DirectoryAuditEntry {
  id?: string;
  activityDisplayName?: string;
  activityDateTime?: string;
  initiatedBy?: {
    user?: { userPrincipalName?: string; displayName?: string; ipAddress?: string };
    app?: { displayName?: string; appId?: string };
  };
  targetResources?: Array<{ id?: string; displayName?: string }>;
}

/** Single-page bounded read of recent directory audits (AuditLog.Read.All). Never full-pages. */
export async function fetchRecentDirectoryAudits(
  transport: Pick<AutomationGraphTransport, "getOne">,
): Promise<DirectoryAuditEntry[]> {
  try {
    const { data } = await transport.getOne<{ value?: DirectoryAuditEntry[] }>(
      "/auditLogs/directoryAudits?$top=50&$select=id,activityDisplayName,activityDateTime,initiatedBy,targetResources",
    );
    return Array.isArray(data?.value) ? data.value : [];
  } catch {
    return [];
  }
}

export function matchAuditAttribution(
  audits: DirectoryAuditEntry[],
  resourceName: string,
  identifier?: Record<string, unknown> | null,
): { actor?: string; actorIp?: string; auditEvent?: string; auditAt?: string } {
  const clean = resourceName
    .replace(/^AAD(?:ConditionalAccessPolicy|NamedLocationPolicy|AuthenticationMethodPolicy|AuthenticationStrengthPolicy|RoleDefinition)-/u, "")
    .toLowerCase();
  const idVal = typeof identifier?.Id === "string" ? identifier.Id.toLowerCase() : undefined;

  const hit = audits.find((a) =>
    (a.targetResources ?? []).some((t) => {
      const dn = (t.displayName ?? "").toLowerCase();
      const tid = (t.id ?? "").toLowerCase();
      return (idVal && tid === idVal) || (clean && dn && (dn === clean || dn.includes(clean) || clean.includes(dn)));
    }),
  );
  if (!hit) return {};

  const user = hit.initiatedBy?.user;
  const app = hit.initiatedBy?.app;
  const actor = user?.userPrincipalName || user?.displayName || app?.displayName || undefined;
  return {
    ...(actor ? { actor } : {}),
    ...(user?.ipAddress ? { actorIp: user.ipAddress } : {}),
    ...(hit.activityDisplayName ? { auditEvent: hit.activityDisplayName } : {}),
    ...(hit.activityDateTime ? { auditAt: hit.activityDateTime } : {}),
  };
}
