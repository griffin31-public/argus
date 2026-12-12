/**
 * The kinds of object an automation action can target, each with the Microsoft Graph
 * type it is. An action's `targetType` must be one of these: a variant such as "a
 * disabled user" or "a guest" belongs in the reason text, not in a new type.
 * Action rows stored before this list keep their old names.
 */
export const AUTOMATION_TARGET_TYPES = {
  user: "User",
  group: "Group",
  device: "Device",
  managedDevice: "ManagedDevice",
  application: "Application",
  passwordCredential: "PasswordCredential",
  servicePrincipal: "ServicePrincipal",
  oauth2PermissionGrant: "OAuth2PermissionGrant",
  unifiedRoleAssignment: "UnifiedRoleAssignment",
  conditionalAccessPolicy: "ConditionalAccessPolicy",
  namedLocation: "NamedLocation",
  authorizationPolicy: "AuthorizationPolicy",
  messageRule: "MessageRule",
} as const;

export type AutomationTargetType = keyof typeof AUTOMATION_TARGET_TYPES;

export const AUTOMATION_TARGET_TYPE_NAMES = Object.keys(AUTOMATION_TARGET_TYPES) as [AutomationTargetType, ...AutomationTargetType[]];

export function isAutomationTargetType(value: unknown): value is AutomationTargetType {
  return typeof value === "string" && Object.hasOwn(AUTOMATION_TARGET_TYPES, value);
}
