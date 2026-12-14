/**
 * Every Graph collection or object that a built-in or community YAML reads, and the
 * Microsoft Graph type(s) it returns. `bun run plugin:validate` checks each `select`
 * (and `$select=` in a path) against these types, so a misspelled field fails CI
 * instead of coming back silently empty.
 *
 * A YAML that reads a path not listed here fails validation: add the path with its
 * type, then run `bun run graph:fields` to refresh `graph-fields.generated.json`.
 *
 * `types` are names from `@microsoft/microsoft-graph-types`; a read with `api: beta` is
 * checked against the same type in `@microsoft/microsoft-graph-types-beta`. Several types
 * mean the read returns any of them (e.g. group members).
 */
interface GraphRoute {
  /** The path with every `{{…}}` placeholder written as `{id}`, without the query. */
  path: string;
  types: string[];
  /** Why `select` cannot be used here (e.g. the endpoint rejects `$select`, or returns a CSV). Fields are not checked. */
  noSelect?: string;
}

export const GRAPH_ROUTES: GraphRoute[] = [
  { path: "/applications", types: ["Application"] },
  // An app registration by its appId (alternate key), e.g. the app behind a service principal.
  { path: "/applications(appId='{id}')", types: ["Application"] },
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
  { path: "/security/secureScoreControlProfiles", types: ["SecureScoreControlProfile"], noSelect: "documented query options are $count, $filter, $skip and $top only" },
  { path: "/security/secureScores", types: ["SecureScore"] },
  { path: "/servicePrincipals", types: ["ServicePrincipal"] },
  { path: "/servicePrincipals/{id}", types: ["ServicePrincipal"] },
  { path: "/servicePrincipals/{id}/owners", types: ["DirectoryObject", "User", "ServicePrincipal"] },
  { path: "/servicePrincipals/{id}/appRoleAssignedTo", types: ["AppRoleAssignment"] },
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

/** The kind of value a field or action parameter takes (see `graph-fields.generated.json`). */
export type GraphFieldKind = "string" | "boolean" | "number" | "array" | "object" | "any";

// The methods the automation loader accepts (`yaml-automations.ts`).
export type GraphMethod = "POST" | "PATCH" | "DELETE";

/** One API's entry in `graph-fields.generated.json`: each type's fields, and the enums they use. */
export interface GraphApiFields {
  types: Record<string, Record<string, string>>;
  enums: Record<string, string[]>;
}

/**
 * Every Graph write (`apply.writes` and action `rollback`s) in a built-in or community
 * YAML. `bun run plugin:validate` checks each write's body against this list: every key
 * must be a field of `types` (or one of `params`, for an action), and a literal value must
 * fit the field (a boolean, a string, one of an enum's values, a list). Values built at run
 * time (`{{…}}`, `{ $: … }`) are not checked. A write to a path not listed here fails.
 */
interface GraphWriteRoute {
  method: GraphMethod;
  /** As in GRAPH_ROUTES: `{{…}}` written as `{id}`, no query. */
  path: string;
  /** The Graph type(s) the body is an instance of (PATCH an object, POST to a collection). */
  types?: string[];
  /** An action's parameters (actions have no Graph type). `$ref` calls take `@odata.id`. Neither: no body. */
  params?: Record<string, GraphFieldKind>;
}

const REF = { "@odata.id": "string" } as const;

export const GRAPH_WRITE_ROUTES: GraphWriteRoute[] = [
  { method: "DELETE", path: "/applications/{id}/owners/{id}/$ref" },
  { method: "POST", path: "/applications/{id}/owners/$ref", params: REF },
  { method: "POST", path: "/applications/{id}/removePassword", params: { keyId: "string" } },
  { method: "POST", path: "/deviceManagement/managedDevices/{id}/retire" },
  { method: "POST", path: "/directory/deletedItems/{id}/restore", params: { autoReconcileProxyConflict: "boolean" } },
  { method: "DELETE", path: "/groups/{id}/members/{id}/$ref" },
  { method: "POST", path: "/groups/{id}/members/$ref", params: REF },
  { method: "POST", path: "/groups/{id}/owners/$ref", params: REF },
  { method: "PATCH", path: "/identity/conditionalAccess/namedLocations/{id}", types: ["NamedLocation", "IpNamedLocation", "CountryNamedLocation"] },
  { method: "PATCH", path: "/identity/conditionalAccess/policies/{id}", types: ["ConditionalAccessPolicy"] },
  { method: "POST", path: "/identityProtection/riskyServicePrincipals/confirmCompromised", params: { servicePrincipalIds: "array" } },
  { method: "POST", path: "/identityProtection/riskyUsers/confirmCompromised", params: { userIds: "array" } },
  { method: "POST", path: "/oauth2PermissionGrants", types: ["OAuth2PermissionGrant"] },
  { method: "DELETE", path: "/oauth2PermissionGrants/{id}" },
  { method: "PATCH", path: "/policies/authorizationPolicy", types: ["AuthorizationPolicy"] },
  { method: "POST", path: "/roleManagement/directory/roleAssignments", types: ["UnifiedRoleAssignment"] },
  { method: "DELETE", path: "/roleManagement/directory/roleAssignments/{id}" },
  { method: "PATCH", path: "/servicePrincipals/{id}", types: ["ServicePrincipal"] },
  { method: "DELETE", path: "/users/{id}" },
  { method: "PATCH", path: "/users/{id}", types: ["User"] },
  { method: "POST", path: "/users/{id}/assignLicense", params: { addLicenses: "array", removeLicenses: "array" } },
  { method: "POST", path: "/users/{id}/mailFolders/inbox/messageRules", types: ["MessageRule"] },
  { method: "DELETE", path: "/users/{id}/mailFolders/inbox/messageRules/{id}" },
  { method: "PATCH", path: "/users/{id}/mailFolders/inbox/messageRules/{id}", types: ["MessageRule"] },
  { method: "POST", path: "/users/{id}/revokeSignInSessions" },
];
