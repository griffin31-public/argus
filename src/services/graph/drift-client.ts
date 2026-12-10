import { createEntraAppClient } from "./entra-app-client";
import { DRIFT_APP } from "./entra-apps";
import type { DriftPack } from "@/plugins/yaml-drift-packs";

export const DRIFT_PROVIDER = DRIFT_APP.provider;

/** What each kind of watch needs on the drift app's own token. */
const TCM_SCOPES = ["ConfigurationMonitoring.ReadWrite.All"];
const CHECK_SCOPES: Record<string, string[]> = {
  "privileged-role-holders": ["RoleManagement.Read.Directory"],
  // Reads CA policy exclusions and resolves group members of the break-glass list.
  "break-glass-excluded-from-ca": ["Policy.Read.All", "GroupMember.Read.All"],
};
/** Who made a change and from where: context for every drift item. */
const CONTEXT_SCOPES = ["AuditLog.Read.All"];

/** Graph application permissions the drift app needs for these packs. Only one write scope: TCM monitors. */
export function driftScopesFor(packs: Pick<DriftPack, "watch">[]): string[] {
  const set = new Set<string>(CONTEXT_SCOPES);
  for (const pack of packs) {
    for (const w of pack.watch) {
      for (const s of "tcm" in w ? TCM_SCOPES : (CHECK_SCOPES[w.check] ?? [])) set.add(s);
    }
  }
  return [...set].sort();
}

/** Scopes for every shipped pack, so one consent covers any pack an admin turns on later. */
export async function requiredDriftScopes(): Promise<string[]> {
  const { loadDriftPacks } = await import("@/plugins/yaml-drift-packs");
  return driftScopesFor(loadDriftPacks().entries.map((e) => e.pack));
}

/** The drift monitoring app. Never shares tokens with Reporting, Automation or AI Agents. */
export const driftApp = createEntraAppClient(DRIFT_APP, () => requiredDriftScopes());
