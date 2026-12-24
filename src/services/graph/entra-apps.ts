/**
 * The dedicated Entra app registrations Argus can deploy next to the reporting app.
 * Each has its own `<prefix>*` vault keys, token cache and Graph client, so they
 * never share credentials.
 *
 *  - Automation: read-write, used only by automation apply()/rollback().
 *  - AI agents: read-only, used only by AI investigations.
 *  - Drift monitoring: creates TCM monitors and snapshots and reads what drift needs.
 *
 * Client-safe (no server imports) so the settings UI can use the same profiles.
 */
export interface EntraAppProfile {
  /** Integration row / route id. */
  provider: string;
  /** Human name, e.g. "Microsoft 365 Automation". */
  label: string;
  /** Vault key prefix, e.g. "auto_". */
  vaultPrefix: string;
  /** Default display name of the Entra app registration. */
  defaultAppName: string;
  certFileName: string;
  /** Audit actions: programmatic permission grants, one-click deploy, certificate upgrade. */
  grantAuditAction: string;
  deployAuditAction: string;
  upgradeAuditAction: string;
  /** Read-only apps never get write scopes and their transport only exposes GETs. */
  readOnly: boolean;
  /** Label of the deploy step that grants Graph permissions, when the default doesn't fit. */
  grantStepLabel?: string;
}

export const AUTOMATION_APP: EntraAppProfile = {
  provider: "microsoft365-automation",
  label: "Microsoft 365 Automation",
  vaultPrefix: "auto_",
  defaultAppName: "Argus M365 Automation",
  certFileName: "argus-m365-automation.cer",
  grantAuditAction: "automation_permission_grant",
  deployAuditAction: "automation_one_click_deploy",
  upgradeAuditAction: "automation_cert_upgrade",
  readOnly: false,
};

export const AGENTS_APP: EntraAppProfile = {
  provider: "microsoft365-agents",
  label: "Microsoft 365 AI Agents",
  vaultPrefix: "agent_",
  defaultAppName: "Argus M365 AI Agents",
  certFileName: "argus-m365-agents.cer",
  grantAuditAction: "agents_permission_grant",
  deployAuditAction: "agents_one_click_deploy",
  upgradeAuditAction: "agents_cert_upgrade",
  readOnly: true,
};

export const DRIFT_APP: EntraAppProfile = {
  provider: "microsoft365-drift",
  label: "Microsoft 365 Drift Monitoring",
  vaultPrefix: "drift_",
  defaultAppName: "Argus M365 Drift Monitoring",
  certFileName: "argus-m365-drift.cer",
  grantAuditAction: "drift_permission_grant",
  deployAuditAction: "drift_one_click_deploy",
  upgradeAuditAction: "drift_cert_upgrade",
  // It writes TCM monitors and snapshots, never tenant settings.
  readOnly: false,
  grantStepLabel: "Grant configuration monitoring and read permissions",
};

/** An admin gave Microsoft's monitoring service an extra role from a drift pack. */
export const ROLE_GRANT_AUDIT_ACTION = "drift_role_grant";

/** Vault key names of one app. */
export function appVaultKeys(p: Pick<EntraAppProfile, "vaultPrefix">) {
  const k = (s: string) => `${p.vaultPrefix}${s}`;
  return {
    tenantId: k("tenantId"),
    clientId: k("clientId"),
    clientSecret: k("clientSecret"),
    clientPrivateKey: k("clientPrivateKey"),
    certThumbprint: k("certThumbprint"),
    certThumbprintX5t: k("certThumbprintX5t"),
    certPublicPem: k("certPublicPem"),
    certExpiresAt: k("certExpiresAt"),
  };
}
