/**
 * Microsoft Graph application permissions that let an app take over the tenant:
 * with any of these it can grant itself (or anyone) more access. An automation
 * that needs one makes the automation app as sensitive as a Global Admin.
 */
export const TIER0_PERMISSIONS = [
  "Application.ReadWrite.All",
  "AppRoleAssignment.ReadWrite.All",
  "RoleManagement.ReadWrite.Directory",
  "Directory.ReadWrite.All",
] as const;

const TIER0 = new Set<string>(TIER0_PERMISSIONS.map((p) => p.toLowerCase()));

/** The high-risk permissions in a permission list, in its order. */
export function tier0Permissions(permissions: readonly string[]): string[] {
  return permissions.filter((p) => TIER0.has(p.toLowerCase()));
}
