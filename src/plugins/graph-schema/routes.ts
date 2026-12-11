/**
 * Every Graph collection or object that a built-in or community YAML reads, and the
 * Microsoft Graph type(s) it returns. `bun run plugin:validate` checks each `select`
 * (and `$select=` in a path) against these types, so a misspelled field fails CI
 * instead of coming back silently empty.
 *
 * A YAML that reads a path not listed here fails validation: add the path with its
 * type, then run `bun run graph:fields` to refresh `graph-fields.generated.json`.
 *
 * `types` are names from `@microsoft/microsoft-graph-types` (v1.0). Several types
 * mean the read returns any of them (e.g. group members).
 */
export interface GraphRoute {
  /** The path with every `{{…}}` placeholder written as `{id}`, without the query. */
  path: string;
  types: string[];
  /** Why `select` cannot be used here (e.g. the endpoint rejects `$select`, or returns a CSV). Fields are not checked. */
  noSelect?: string;
}

export const GRAPH_ROUTES: GraphRoute[] = [
  { path: "/applications", types: ["Application"] },
  { path: "/auditLogs/directoryAudits", types: ["DirectoryAudit"] },
  { path: "/auditLogs/provisioning", types: ["ProvisioningObjectSummary"] },
  { path: "/auditLogs/signIns", types: ["SignIn"] },
  // Beta only, no v1.0 type, and the endpoint rejects $select.
  { path: "/auditLogs/customSecurityAttributeAudits", types: [], noSelect: "rejects $select" },
  { path: "/deviceManagement/managedDevices", types: ["ManagedDevice"] },
  { path: "/devices", types: ["Device"] },
  { path: "/groups", types: ["Group"] },
  { path: "/groups/{id}", types: ["Group"] },
  { path: "/groups/{id}/members", types: ["DirectoryObject", "User", "Group", "Device", "ServicePrincipal", "OrgContact"] },
  { path: "/identity/conditionalAccess/namedLocations/{id}", types: ["NamedLocation", "IpNamedLocation", "CountryNamedLocation"] },
  { path: "/identity/conditionalAccess/policies", types: ["ConditionalAccessPolicy"] },
  { path: "/identity/conditionalAccess/policies/{id}", types: ["ConditionalAccessPolicy"] },
  { path: "/identityProtection/riskDetections", types: ["RiskDetection"] },
  { path: "/identityProtection/riskyServicePrincipals", types: ["RiskyServicePrincipal"] },
  { path: "/identityProtection/riskyUsers", types: ["RiskyUser"] },
  { path: "/identityProtection/servicePrincipalRiskDetections", types: ["ServicePrincipalRiskDetection"] },
  { path: "/oauth2PermissionGrants", types: ["OAuth2PermissionGrant"] },
  { path: "/organization", types: ["Organization"] },
  { path: "/policies/authorizationPolicy", types: ["AuthorizationPolicy"] },
  { path: "/reports/authenticationMethods/userRegistrationDetails", types: ["UserRegistrationDetails"] },
  { path: "/roleManagement/directory/roleAssignmentScheduleInstances", types: ["UnifiedRoleAssignmentScheduleInstance"] },
  { path: "/roleManagement/directory/roleAssignments", types: ["UnifiedRoleAssignment"] },
  { path: "/roleManagement/directory/roleEligibilityScheduleInstances", types: ["UnifiedRoleEligibilityScheduleInstance"] },
  { path: "/security/alerts_v2", types: ["SecurityNamespace.Alert"] },
  { path: "/security/secureScores", types: ["SecureScore"] },
  { path: "/servicePrincipals/{id}", types: ["ServicePrincipal"] },
  { path: "/subscribedSkus", types: ["SubscribedSku"] },
  { path: "/users", types: ["User"] },
  { path: "/users/{id}", types: ["User"] },
  {
    path: "/users/{id}/authentication/methods",
    types: [
      "AuthenticationMethod",
      "EmailAuthenticationMethod",
      "Fido2AuthenticationMethod",
      "MicrosoftAuthenticatorAuthenticationMethod",
      "PasswordAuthenticationMethod",
      "PhoneAuthenticationMethod",
      "PlatformCredentialAuthenticationMethod",
      "SoftwareOathAuthenticationMethod",
      "TemporaryAccessPassAuthenticationMethod",
      "WindowsHelloForBusinessAuthenticationMethod",
    ],
  },
  { path: "/users/{id}/mailFolders/inbox/messageRules", types: ["MessageRule"] },
  { path: "/users/{id}/memberOf/microsoft.graph.group", types: ["Group"] },
  { path: "/reports/getMailboxUsageDetail(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
  { path: "/reports/getOffice365GroupsActivityDetail(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
  { path: "/reports/getOffice365ServicesUserCounts(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
  { path: "/reports/getOneDriveUsageAccountDetail(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
  { path: "/reports/getSharePointSiteUsageDetail(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
  { path: "/reports/getTeamsUserActivityUserDetail(period='D7')", types: [], noSelect: "returns a CSV, so select has no effect" },
];
