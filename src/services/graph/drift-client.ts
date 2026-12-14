import { integrationsDao } from "@/db/dao/integrations";
import { vaultService } from "@/services/vault/vault";
import { createEntraAppClient } from "./entra-app-client";
import { appVaultKeys, DRIFT_APP } from "./entra-apps";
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
};

const UTCM_ENTRA_FALLBACK_SCOPES = ["Directory.Read.All", "Policy.Read.All"];

/** Graph read permissions Microsoft's first-party UTCM SP needs for the TCM watches in `packs`. */
export function utcmScopesFor(packs: Pick<DriftPack, "watch">[]): string[] {
  const set = new Set<string>();
  for (const pack of packs) {
    for (const w of pack.watch) {
      if (!("tcm" in w)) continue;
      const scopes =
        UTCM_RESOURCE_SCOPES[w.tcm] ??
        (w.tcm.startsWith("microsoft.entra.") ? UTCM_ENTRA_FALLBACK_SCOPES : []);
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

const companionSp = {
  appId: UTCM_APP_ID,
  label: UTCM_APP_LABEL,
  requiredScopes: () => requiredUtcmScopes(),
};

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

/** Which Entra app drift runs on: the admin's choice, else its own app if one is set up, else Reporting. */
export function driftAppChoice(): DriftAppChoice {
  const chosen = integrationsDao.findByProvider(DRIFT_APP.provider)?.config?.app;
  if (chosen === "reporting" || chosen === "dedicated") return chosen;
  return vaultService.get(appVaultKeys(DRIFT_APP).clientId) ? "dedicated" : "reporting";
}

/** The client every drift call goes through, per the admin's choice. */
export function activeDriftApp() {
  return driftAppChoice() === "reporting" ? driftOnReportingApp : driftApp;
}
