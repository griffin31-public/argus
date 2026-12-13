/**
 * Canonical catalog order of the built-in reports, TypeScript or YAML
 * (`reports/`). Reports not listed here follow, sorted by id.
 */
export const BUILTIN_REPORT_ORDER: readonly string[] = [
  "sign-in-anomalies",
  "risky-users",
  "mfa-registration",
  "phone-mfa-reliance",
  "inactive-guest-users",
  "dormant-licensed-users",
  "security-alerts-digest",
  "dlp-alerts",
  "conditional-access-failures",
  "license-utilization",
  "app-secrets-expiry",
  "device-compliance",
  "audit-log-summary",
  "secure-score",
  "provisioning-summary",
  "risky-service-principals",
  "teams-user-activity",
  "mailbox-quota",
  "m365-groups-activity",
  "groups-and-sites-activity",
  "onedrive-usage",
  "sharepoint-site-usage",
  "active-users-counts",
  "risk-detections",
  "sp-risk-detections",
  "custom-attr-audits",
  "sp-sign-ins",
  "manual-graph-query",
];

/** Sort ids into catalog order. */
export function compareBuiltinOrder(a: string, b: string): number {
  const ra = BUILTIN_REPORT_ORDER.indexOf(a);
  const rb = BUILTIN_REPORT_ORDER.indexOf(b);
  if (ra !== -1 && rb !== -1) return ra - rb;
  if (ra !== -1) return -1;
  if (rb !== -1) return 1;
  return a.localeCompare(b);
}
