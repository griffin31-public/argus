import { requireReport } from "./registry";

export const inactiveGuestUsersReport = requireReport("inactive-guest-users");
export { plugin as dormantLicensedUsersReport } from "@/plugins/reports/dormant-licensed-users/plugin";
export const securityAlertsDigestReport = requireReport("security-alerts-digest");
export const dlpAlertsReport = requireReport("dlp-alerts");
export const conditionalAccessFailuresReport = requireReport("conditional-access-failures");
export const deviceComplianceReport = requireReport("device-compliance");
export const auditLogSummaryReport = requireReport("audit-log-summary");
export { plugin as manualGraphQueryReport } from "@/plugins/reports/manual-graph-query/plugin";
