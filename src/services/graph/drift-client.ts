import { auditDao } from "@/db/dao/audit";
import { integrationsDao } from "@/db/dao/integrations";
import { vaultService } from "@/services/vault/vault";
import { createEntraAppClient } from "./entra-app-client";
import { appVaultKeys, DRIFT_APP, ROLE_GRANT_AUDIT_ACTION } from "./entra-apps";
import type { DriftPack } from "@/plugins/yaml-drift-packs";

/**
 * Microsoft's first-party "Unified Tenant Configuration Management" service
 * principal. Argus talks to TCM with `ConfigurationMonitoring.ReadWrite.All`,
 * while Microsoft's UTCM service principal reads the monitored Entra resources
 * inside the tenant during snapshot jobs and 6-hour monitor runs.
 */
export const UTCM_APP_ID = "03b07b79-c5bc-4b5e-9bfa-13acf4a99998";
const UTCM_APP_LABEL = "Unified Tenant Configuration Management";

/** What each kind of watch needs on the drift app's own token. */
const TCM_SCOPES = ["ConfigurationMonitoring.ReadWrite.All"];
const CHECK_SCOPES: Record<string, string[]> = {
  // Reads active/eligible role assignments and expands principal displayName/UPN.
  "privileged-role-holders": ["Directory.Read.All", "RoleManagement.Read.Directory"],
  // Reads CA policy exclusions, resolves break-glass UPNs to user IDs, and expands break-glass groups.
  "break-glass-excluded-from-ca": ["GroupMember.Read.All", "Policy.Read.All", "User.Read.All"],
};

/**
 * Self-inspection (`Application.Read.All`, `Organization.Read.All` for connection
 * tests) plus `AuditLog.Read.All` to attribute who made a change and from where.
 */
const BASELINE_SCOPES = ["Application.Read.All", "AuditLog.Read.All", "Organization.Read.All"];

/** Graph application permissions the drift app needs for these packs. Only one write scope: TCM monitors. */
export function driftScopesFor(packs: Pick<DriftPack, "watch">[]): string[] {
  const set = new Set<string>(BASELINE_SCOPES);
  for (const pack of packs) {
    for (const w of pack.watch) {
      for (const s of "tcm" in w ? TCM_SCOPES : (CHECK_SCOPES[w.check] ?? [])) set.add(s);
    }
  }
  return [...set].sort();
}

/**
 * Read-only Graph application permissions Microsoft's UTCM service principal
 * (`03b07b79-…`) needs in the tenant to snapshot and monitor each TCM resource.
 */
const UTCM_RESOURCE_SCOPES: Record<string, string[]> = {
  "microsoft.entra.conditionalaccesspolicy": [
    "Agreement.Read.All",
    "Application.Read.All",
    "Group.Read.All",
    "Policy.Read.All",
    "RoleManagement.Read.Directory",
    "User.Read.All",
  ],
  "microsoft.entra.namedlocationpolicy": ["Policy.Read.All"],
  "microsoft.entra.authenticationmethodpolicy": ["Policy.Read.All"],
  "microsoft.entra.authenticationstrengthpolicy": ["Policy.Read.All"],
  "microsoft.entra.securitydefaults": ["Policy.Read.All"],
  "microsoft.entra.authorizationpolicy": ["Policy.Read.All"],
  "microsoft.entra.crosstenantaccesspolicyconfigurationdefault": ["Policy.Read.All"],
  "microsoft.entra.externalidentitypolicy": ["Policy.Read.All"],
  "microsoft.entra.roledefinition": ["RoleManagement.Read.Directory"],
  "microsoft.intune.devicecompliancepolicywindows10": ["DeviceManagementConfiguration.Read.All", "DeviceManagementManagedDevices.Read.All", "Group.Read.All"],
  "microsoft.intune.devicecompliancepolicymacos": ["DeviceManagementConfiguration.Read.All", "DeviceManagementManagedDevices.Read.All", "Group.Read.All"],
  "microsoft.intune.devicecompliancepolicyios": ["DeviceManagementConfiguration.Read.All", "DeviceManagementManagedDevices.Read.All", "Group.Read.All"],
  "microsoft.intune.devicecompliancepolicyandroid": ["DeviceManagementConfiguration.Read.All", "DeviceManagementManagedDevices.Read.All", "Group.Read.All"],
  "microsoft.intune.antiviruspolicywindows10settingcatalog": ["DeviceManagementConfiguration.Read.All", "Group.Read.All"],
  "microsoft.intune.attacksurfacereductionrulespolicywindows10configmanager": ["DeviceManagementConfiguration.Read.All", "Group.Read.All"],
  "microsoft.intune.deviceconfigurationendpointprotectionpolicywindows10": ["DeviceManagementConfiguration.Read.All", "Group.Read.All"],
  "microsoft.intune.endpointdetectionandresponsepolicywindows10": ["DeviceManagementConfiguration.Read.All", "Group.Read.All"],
  "microsoft.intune.appprotectionpolicyios": ["DeviceManagementApps.Read.All", "Group.Read.All"],
  "microsoft.intune.appprotectionpolicyandroid": ["DeviceManagementApps.Read.All", "Group.Read.All"],
};

const UTCM_FALLBACK_SCOPES: Record<string, string[]> = {
  entra: ["Directory.Read.All", "Policy.Read.All"],
  intune: ["DeviceManagementConfiguration.Read.All", "DeviceManagementApps.Read.All", "Group.Read.All"],
  teams: ["Organization.Read.All"],
};

/** Optional extra UTCM SP role setup note for workloads that require Entra/Exchange/Purview roles beyond Graph scopes. */
export function utcmWorkloadSetupNote(workload: DriftPack["workload"]): string | null {
  switch (workload) {
    case "teams":
      return `Needs the Global Reader role on Microsoft's UTCM service principal (${UTCM_APP_ID}). Deploying the Drift app assigns it; a new role can take up to an hour to apply.`;
    case "exchange":
    case "purview":
      return `Needs Exchange.ManageAsApp and the Global Reader and Security Reader roles on Microsoft's UTCM service principal (${UTCM_APP_ID}). Deploying the Drift app assigns them; a new role can take up to an hour to apply.`;
    default:
      return null;
  }
}

/** Graph read permissions Microsoft's first-party UTCM SP needs for the TCM watches in `packs`. */
export function utcmScopesFor(packs: Pick<DriftPack, "watch">[]): string[] {
  const set = new Set<string>();
  for (const pack of packs) {
    for (const w of pack.watch) {
      if (!("tcm" in w)) continue;
      const prefix = w.tcm.split(".")[1] ?? "";
      const scopes = UTCM_RESOURCE_SCOPES[w.tcm] ?? UTCM_FALLBACK_SCOPES[prefix] ?? [];
      for (const s of scopes) set.add(s);
    }
  }
  return [...set].sort();
}

// ponytail: cached for the process; packs ship in the image and never change at runtime.
let shippedPacks: Promise<DriftPack[]> | undefined;
function loadShippedPacks(): Promise<DriftPack[]> {
  shippedPacks ??= import("@/plugins/yaml-drift-packs").then(({ loadDriftPacks }) =>
    loadDriftPacks().entries.map((e) => e.pack),
  );
  return shippedPacks;
}

/** Scopes for every shipped pack, so one consent covers any pack an admin turns on later. */
export async function requiredDriftScopes(): Promise<string[]> {
  return driftScopesFor(await loadShippedPacks());
}

/** Read-only scopes Microsoft's UTCM service principal needs across every shipped pack. */
export async function requiredUtcmScopes(): Promise<string[]> {
  return utcmScopesFor(await loadShippedPacks());
}

/**
 * Tenant roles UTCM needs beyond Graph scopes (https://learn.microsoft.com/graph/utcm-teams-resources,
 * utcm-exchange-resources, utcm-securityandcompliance-resources), all with Exchange.ManageAsApp for
 * Exchange and Purview: Global Reader reads Teams and Exchange domains/transport config; Security
 * Reader reads Exchange protection policies, transport rules, DLP, labels and alerts. Read-only on
 * purpose: Purview retention policies need Compliance Administrator even to read, which can also
 * change settings, so the Purview pack doesn't watch them.
 */
const EXCHANGE_ONLINE_APP_ID = "00000002-0000-0ff1-ce00-000000000000";
export const UTCM_RESOURCE_APP_ROLES = [{ resourceAppId: EXCHANGE_ONLINE_APP_ID, value: "Exchange.ManageAsApp" }] as const;
export const UTCM_DIRECTORY_ROLES = ["Global Reader", "Security Reader"] as const;
/** Roles an admin can knowingly add for packs that need them, from the pack itself; never part of a normal deploy. */
export const UTCM_OPT_IN_ROLES = ["Compliance Administrator"] as const;

/** When Argus last recorded giving `role` to UTCM, or null. Argus never removes a role, so it may be gone in Entra. */
export function utcmRoleGivenAt(role: string): string | null {
  const assigned = (d: Record<string, unknown>) => {
    const companion = d.companionSp as { rolesAssigned?: unknown } | undefined;
    return Array.isArray(companion?.rolesAssigned) && companion.rolesAssigned.includes(role);
  };
  const dates = [ROLE_GRANT_AUDIT_ACTION, DRIFT_APP.deployAuditAction, DRIFT_APP.upgradeAuditAction].flatMap(
    (a) => auditDao.findLatest(a, assigned)?.createdAt ?? [],
  );
  return dates.sort().at(-1) ?? null;
}

export function utcmRoleAssigned(role: string): boolean {
  return utcmRoleGivenAt(role) !== null;
}

/** The opt-in roles Argus gave UTCM, for the integration panels. */
export function givenUtcmRoles(): Array<{ name: string; grantedAt: string }> {
  return UTCM_OPT_IN_ROLES.flatMap((name) => {
    const grantedAt = utcmRoleGivenAt(name);
    return grantedAt ? [{ name, grantedAt }] : [];
  });
}

export const utcmCompanionSp = {
  appId: UTCM_APP_ID,
  label: UTCM_APP_LABEL,
  requiredScopes: () => requiredUtcmScopes(),
  resourceAppRoles: UTCM_RESOURCE_APP_ROLES,
  directoryRoles: UTCM_DIRECTORY_ROLES,
};
const companionSp = utcmCompanionSp;

/** The dedicated drift monitoring app. Never shares tokens with Reporting, Automation or AI Agents. */
export const driftApp = createEntraAppClient(DRIFT_APP, () => requiredDriftScopes(), { companionSp });

/**
 * Drift on the Reporting app: same Entra app and vault keys as Reporting (no prefix),
 * its own token cache, drift's scopes, audit actions and integration row.
 */
export const driftOnReportingApp = createEntraAppClient({ ...DRIFT_APP, vaultPrefix: "" }, () => requiredDriftScopes(), {
  companionSp,
});

export const DRIFT_APP_CHOICES = ["reporting", "dedicated"] as const;
export type DriftAppChoice = (typeof DRIFT_APP_CHOICES)[number];

/** True when Drift Monitoring was provisioned alongside the Reporting app in Initial Setup. */
export function isDriftProvisionedWithReporting(): boolean {
  return integrationsDao.findByProvider(DRIFT_APP.provider)?.config?.provisionedWithReporting === true;
}

/**
 * Which Entra app drift runs on:
 * - dedicated app if its own credentials are stored in the vault,
 * - reporting app if provisioned with Reporting or explicitly configured,
 * - otherwise dedicated (ready for standalone setup in Settings → Integrations).
 */
export function driftAppChoice(): DriftAppChoice {
  if (vaultService.get(appVaultKeys(DRIFT_APP).clientId)) return "dedicated";
  const cfg = integrationsDao.findByProvider(DRIFT_APP.provider)?.config;
  if (cfg?.provisionedWithReporting === true || cfg?.app === "reporting") return "reporting";
  return "dedicated";
}

/** The client every drift call goes through, per the admin's choice. */
export function activeDriftApp() {
  return driftAppChoice() === "reporting" ? driftOnReportingApp : driftApp;
}

/** The client ID of the Entra app drift runs on; empty before setup. */
export function driftClientId(): string {
  const key = driftAppChoice() === "reporting" ? "clientId" : appVaultKeys(DRIFT_APP).clientId;
  return vaultService.get(key)?.trim() ?? "";
}
