import { requireReport } from "./registry";

export const inactiveGuestUsersReport = requireReport("inactive-guest-users");
export const dormantLicensedUsersReport = requireReport("dormant-licensed-users");
export const securityAlertsDigestReport = requireReport("security-alerts-digest");
export const dlpAlertsReport = requireReport("dlp-alerts");
export const conditionalAccessFailuresReport = requireReport("conditional-access-failures");
export const deviceComplianceReport = requireReport("device-compliance");
export const auditLogSummaryReport = requireReport("audit-log-summary");
export const manualGraphQueryReport = requireReport("manual-graph-query");
