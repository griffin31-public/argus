import { dateAgo, daysAgo } from "./clock";

/**
 * Fake Graph data for the report golden tests. Each scenario maps a Graph path
 * (without the query string) to the rows that call returns. The rows are chosen
 * to hit every branch a report has: missing optional fields, every state value,
 * date boundaries, empty collections and fallbacks.
 */
export interface ReportScenario {
  params?: Record<string, unknown>;
  json?: Record<string, unknown[]>;
  csv?: Record<string, Record<string, string>[]>;
}

const riskyUserRows = [
  { id: "ru-1", userPrincipalName: "high.atrisk@contoso.example", riskLevel: "high", riskState: "atRisk", riskDetail: "none", riskLastUpdatedDateTime: daysAgo(1) },
  { id: "ru-2", userPrincipalName: "med.compromised@contoso.example", riskLevel: "medium", riskState: "confirmedCompromised", riskDetail: "adminConfirmedUserCompromised", riskLastUpdatedDateTime: daysAgo(2) },
  { id: "ru-3", userPrincipalName: "low.remediated@contoso.example", riskLevel: "low", riskState: "remediated", riskDetail: "userPerformedSecuredPasswordReset", riskLastUpdatedDateTime: daysAgo(3) },
  { id: "ru-4", userPrincipalName: "high.dismissed@contoso.example", riskLevel: "high", riskState: "dismissed", riskDetail: "adminDismissedAllRiskForUser", riskLastUpdatedDateTime: daysAgo(4) },
  { id: "ru-5", userPrincipalName: "nolevel@contoso.example" },
  { id: "ru-6", userPrincipalName: "high.old@contoso.example", riskLevel: "high", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(30) },
  { id: "ru-7", userPrincipalName: "med.atrisk@contoso.example", riskLevel: "medium", riskState: "atRisk", riskDetail: "none", riskLastUpdatedDateTime: daysAgo(5) },
  { id: "ru-8", userPrincipalName: "low.atrisk@contoso.example", riskLevel: "low", riskState: "atRisk" },
  { id: "ru-9", userPrincipalName: "deleted.atrisk@contoso.example", riskLevel: "high", riskState: "atRisk", isDeleted: true, riskLastUpdatedDateTime: daysAgo(1) },
];

const riskySpRows = [
  { id: "sp-1", displayName: "Payroll Connector", appId: "app-1", isEnabled: true, riskLevel: "high", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(1) },
  { id: "sp-2", appId: "app-2", riskLevel: "high", riskState: "confirmedCompromised", riskLastUpdatedDateTime: daysAgo(2) },
  { id: "sp-3", displayName: "Old Bot", appId: "app-3", riskLevel: "medium", riskState: "remediated", riskLastUpdatedDateTime: daysAgo(3) },
  { id: "sp-4", displayName: "Quiet App", appId: "app-4", riskLevel: "low", riskState: "dismissed" },
  { id: "sp-5", riskLevel: "high", riskState: "atRisk" },
];

const alerts = [
  { id: "al-1", title: "Suspicious inbox rule", severity: "high", status: "new", category: "InitialAccess", createdDateTime: daysAgo(1) },
  { id: "al-2", title: "Impossible travel", severity: "medium", status: "inProgress", category: "InitialAccess", createdDateTime: daysAgo(2) },
  { id: "al-3", title: "Mass download", severity: "low", status: "new", category: "Exfiltration", createdDateTime: daysAgo(3) },
  { id: "al-4", title: "Old resolved alert", severity: "high", status: "resolved", category: "Execution", createdDateTime: daysAgo(10) },
  { id: "al-5", severity: "informational", status: "new" },
];

const signIns = [
  { id: "si-1", userPrincipalName: "alice@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "203.0.113.5", status: { errorCode: 50126, failureReason: "Invalid username or password" }, location: { countryOrRegion: "IL" }, clientAppUsed: "Browser", createdDateTime: daysAgo(0.1) },
  { id: "si-2", userPrincipalName: "alice@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "203.0.113.5", status: { errorCode: 50126 }, location: { countryOrRegion: "IL" }, clientAppUsed: "Browser", createdDateTime: daysAgo(0.05) },
  { id: "si-3", userPrincipalName: "bob@contoso.example", appDisplayName: "Azure Portal", ipAddress: "198.51.100.7", status: { errorCode: 99999, failureReason: "Something odd happened" }, location: { countryOrRegion: "US" }, clientAppUsed: "IMAP4", createdDateTime: daysAgo(0.2) },
  { id: "si-4", userPrincipalName: "carol@contoso.example", appId: "app-only-id", status: { errorCode: 12345, failureReason: "Failed with {placeholder}" }, clientAppUsed: "Exchange ActiveSync", createdDateTime: daysAgo(0.3) },
  { id: "si-5", userPrincipalName: "dave@contoso.example", appDisplayName: "Teams", status: { errorCode: 0 }, location: { countryOrRegion: "DE" }, clientAppUsed: "Mobile Apps and Desktop clients", createdDateTime: daysAgo(0.4) },
  { id: "si-6", userPrincipalName: "erin@contoso.example", appDisplayName: "Teams", status: { errorCode: 53003 }, location: {}, createdDateTime: daysAgo(0.5) },
  { id: "si-7", userPrincipalName: "frank@contoso.example" },
  // An MFA prompt is an interrupt, not a failure; MAPI over HTTP is a legacy client.
  { id: "si-8", userPrincipalName: "gina@contoso.example", appDisplayName: "Outlook", status: { errorCode: 50074 }, location: { countryOrRegion: "IL" }, clientAppUsed: "MAPI Over HTTP", createdDateTime: daysAgo(0.6) },
  // Legacy clients that signed in: one row per user and protocol, even for the same app.
  { id: "si-9", userPrincipalName: "henry@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "192.0.2.10", status: { errorCode: 0 }, location: { countryOrRegion: "IL" }, clientAppUsed: "Authenticated SMTP", createdDateTime: daysAgo(0.7) },
  { id: "si-10", userPrincipalName: "henry@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "192.0.2.10", status: { errorCode: 0 }, location: { countryOrRegion: "IL" }, clientAppUsed: "Authenticated SMTP", createdDateTime: daysAgo(0.65) },
  { id: "si-11", userPrincipalName: "henry@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "192.0.2.10", status: { errorCode: 0 }, location: { countryOrRegion: "IL" }, clientAppUsed: "POP3", createdDateTime: daysAgo(0.8) },
  // A failed legacy sign-in with a known error: the error's fix plus the legacy one.
  { id: "si-12", userPrincipalName: "ivan@contoso.example", appDisplayName: "Office 365 Exchange Online", appId: "00000002", ipAddress: "198.51.100.9", status: { errorCode: 50126 }, location: { countryOrRegion: "US" }, clientAppUsed: "IMAP4", createdDateTime: daysAgo(0.9) },
];

const caSignIns = [
  { id: "ca-1", userPrincipalName: "alice@contoso.example", createdDateTime: "2026-06-14T08:30:00.123Z", conditionalAccessStatus: "failure", status: { errorCode: 53000, failureReason: "Device is not in required device state: compliant" }, appDisplayName: "SharePoint Online", ipAddress: "203.0.113.5", clientAppUsed: "Browser", appliedConditionalAccessPolicies: [{ displayName: "Require compliant device", result: "failure" }, { displayName: "Require MFA", result: "success" }] },
  { id: "ca-2", userPrincipalName: "bob@contoso.example", createdDateTime: "2026-06-13T10:00:00Z", conditionalAccessStatus: "failure", status: { errorCode: 50076, failureReason: "Strong authentication (MFA) is required" }, appDisplayName: "Azure Portal", appliedConditionalAccessPolicies: [{ displayName: "Require MFA", result: "failure" }] },
  { id: "ca-3", userPrincipalName: "carol@contoso.example", createdDateTime: "2026-06-12T09:00:00Z", conditionalAccessStatus: "failure", status: { errorCode: 53003 }, appliedConditionalAccessPolicies: [{ result: "failure" }] },
  { id: "ca-4", userPrincipalName: "dave@contoso.example", createdDateTime: "2026-06-11T09:00:00Z", conditionalAccessStatus: "failure", status: { errorCode: 53003, failureReason: "Access blocked from this location" }, appDisplayName: "Teams", appliedConditionalAccessPolicies: [] },
  { id: "ca-5", userPrincipalName: "erin@contoso.example", conditionalAccessStatus: "failure" },
  // Same user, policy and reason as ca-2 (another app): one row with two attempts and the later time.
  { id: "ca-6", userPrincipalName: "bob@contoso.example", createdDateTime: "2026-06-14T11:00:00Z", conditionalAccessStatus: "failure", status: { errorCode: 50076, failureReason: "Strong authentication (MFA) is required" }, appDisplayName: "Exchange Online", appliedConditionalAccessPolicies: [{ displayName: "Require MFA", result: "failure" }] },
  // Same user and policy as ca-2, another reason: its own row.
  { id: "ca-7", userPrincipalName: "bob@contoso.example", createdDateTime: "2026-06-12T11:00:00Z", conditionalAccessStatus: "failure", status: { errorCode: 53000, failureReason: "Device is not in required device state: compliant" }, appliedConditionalAccessPolicies: [{ displayName: "Require MFA", result: "failure" }] },
];

export const REPORT_SCENARIOS: Record<string, ReportScenario> = {
  "risky-users": { json: { "/identityProtection/riskyUsers": riskyUserRows } },
  // Detections grouped per app and type (two leaked-credential events, one in another case), an
  // unknown detection type, detections of apps no longer at risk or not listed, an app at risk with
  // no detection, owners (one read per app) and an owners read that fails.
  "risky-service-principals": {
    json: {
      "/identityProtection/riskyServicePrincipals": riskySpRows,
      "/identityProtection/servicePrincipalRiskDetections": [
        { id: "spd-1", riskEventType: "leakedCredentials", servicePrincipalId: "sp-1", servicePrincipalDisplayName: "Payroll Connector", appId: "app-1", detectedDateTime: daysAgo(3) },
        { id: "spd-2", riskEventType: "leakedCredentials", servicePrincipalId: "SP-1", appId: "app-1", detectedDateTime: daysAgo(1) },
        { id: "spd-3", riskEventType: "suspiciousSignins", servicePrincipalId: "sp-1", detectedDateTime: daysAgo(2) },
        { id: "spd-4", riskEventType: "brandNewDetection", servicePrincipalId: "sp-2", detectedDateTime: daysAgo(5) },
        { id: "spd-5", riskEventType: "anomalousServicePrincipalActivity", servicePrincipalId: "sp-3", detectedDateTime: daysAgo(4) },
        { id: "spd-6", riskEventType: "suspiciousAPITraffic", servicePrincipalId: "sp-unlisted", detectedDateTime: daysAgo(4) },
      ],
      "/servicePrincipals/sp-1/owners": [
        { id: "u-1", userPrincipalName: "dana@contoso.example", displayName: "Dana", accountEnabled: true },
        { id: "u-2", userPrincipalName: "left@contoso.example", accountEnabled: false },
      ],
      "/servicePrincipals/sp-2/owners": [],
    },
  },
  "mfa-registration": {
    json: {
      "/reports/authenticationMethods/userRegistrationDetails": [
        { userPrincipalName: "a@contoso.example", isMfaRegistered: true, isMfaCapable: true },
        { userPrincipalName: "b@contoso.example", isAdmin: false, isMfaRegistered: false, isMfaCapable: true },
        { userPrincipalName: "c@contoso.example", isMfaRegistered: false, isMfaCapable: false },
        // Admins without MFA come first; an admin with MFA is not listed.
        { userPrincipalName: "z.admin@contoso.example", isAdmin: true, isMfaRegistered: false, isMfaCapable: false },
        { userPrincipalName: "y.admin@contoso.example", isAdmin: true, isMfaRegistered: true, isMfaCapable: true },
        { userPrincipalName: "d@contoso.example" },
        { userPrincipalName: "e@contoso.example", isMfaRegistered: true },
      ],
      "/users": [],
    },
  },
  "security-alerts-digest": { json: { "/security/alerts_v2": alerts } },
  "dlp-alerts": { json: { "/security/alerts_v2": alerts.map((a) => ({ ...a, category: "DataLossPrevention" })) } },
  "custom-attr-audits": {
    json: {
      "/beta/auditLogs/customSecurityAttributeAudits": [
        { id: "csa-1", activityDisplayName: "Update attribute values assigned to a user", result: "success", initiatedBy: { user: { userPrincipalName: "admin@contoso.example" } }, activityDateTime: daysAgo(1) },
        { id: "csa-2", activityDisplayName: "Add custom security attribute definition", result: "failure", initiatedBy: { app: { displayName: "Sync" } }, activityDateTime: daysAgo(2) },
        { id: "csa-3" },
      ],
    },
  },
  "sp-sign-ins": {
    json: {
      "/beta/auditLogs/signIns": [
        // Newest first, as Graph returns them. Successes are only counted; failures group by app + code.
        { id: "sps-1", appDisplayName: "Payroll Connector", servicePrincipalName: "Payroll Connector", appId: "app-1", servicePrincipalId: "sp-1", ipAddress: "203.0.113.9", status: { errorCode: 0 }, createdDateTime: daysAgo(0.1) },
        { id: "sps-2", appDisplayName: "Payroll Connector", servicePrincipalName: "Payroll Connector", appId: "app-1", servicePrincipalId: "sp-1", ipAddress: "203.0.113.9", resourceDisplayName: "Microsoft Graph", clientCredentialType: "clientSecret", servicePrincipalCredentialKeyId: "key-1", status: { errorCode: 7000215, failureReason: "Invalid client secret provided" }, createdDateTime: daysAgo(0.2) },
        { id: "sps-3", appDisplayName: "Payroll Connector", appId: "app-1", servicePrincipalId: "sp-1", ipAddress: "203.0.113.10", clientCredentialType: "clientSecret", status: { errorCode: 7000215 }, createdDateTime: daysAgo(0.3) },
        { id: "sps-4", appDisplayName: "Backup Bot", servicePrincipalId: "sp-2", clientCredentialType: "certificate", status: { errorCode: 7000222 }, createdDateTime: daysAgo(0.4) },
        // An unknown code with Graph's own text, and one whose text still holds a {placeholder}.
        { id: "sps-5", appId: "app-only", servicePrincipalId: "sp-3", status: { errorCode: 99999, failureReason: "Something odd happened" }, createdDateTime: daysAgo(0.5) },
        { id: "sps-6", servicePrincipalId: "sp-4", status: { errorCode: 12345, failureReason: "Failed with {placeholder}" }, createdDateTime: daysAgo(0.6) },
        // No status at all: counted as unknown, never as a success or a failure.
        { id: "sps-7" },
      ],
    },
  },
  "audit-log-summary": {
    json: {
      "/auditLogs/directoryAudits": [
        { id: "da-1", activityDisplayName: "Add user", category: "UserManagement", result: "success", initiatedBy: { user: { userPrincipalName: "admin@contoso.example" } } },
        { id: "da-2", activityDisplayName: "Update user", category: "UserManagement", result: "failure", initiatedBy: { app: { displayName: "HR Sync" } } },
        { id: "da-3", activityDisplayName: "Add member to group", category: "GroupManagement", result: "success" },
        { id: "da-4" },
        // High-risk changes: listed with why and what to check, riskiest kind first, newest first within it.
        { id: "da-5", activityDisplayName: "Add member to role", activityDateTime: daysAgo(0.5), category: "RoleManagement", result: "success", initiatedBy: { user: { userPrincipalName: "admin@contoso.example" } }, targetResources: [{ type: "User", userPrincipalName: "new.admin@contoso.example" }, { type: "Role", displayName: "Global Administrator" }] },
        { id: "da-6", activityDisplayName: "Update Conditional Access policy", activityDateTime: daysAgo(0.2), category: "Policy", result: "success", initiatedBy: { user: { userPrincipalName: "admin@contoso.example" } }, targetResources: [{ type: "Policy", displayName: "Require MFA for admins" }] },
        { id: "da-7", activityDisplayName: "Add service principal credentials", activityDateTime: daysAgo(0.3), category: "ApplicationManagement", result: "failure", initiatedBy: { app: { displayName: "Unknown App", servicePrincipalId: "sp-9" } }, targetResources: [{ type: "ServicePrincipal", displayName: "Payroll Connector", id: "sp-1" }] },
        { id: "da-8", activityDisplayName: "Update Domain", activityDateTime: daysAgo(0.4), category: "DirectoryManagement", result: "success" },
        { id: "da-9", activityDisplayName: "Add partner to company", activityDateTime: daysAgo(0.6), category: "DirectoryManagement", result: "success", targetResources: [] },
        { id: "da-10", activityDisplayName: "add verified domain", activityDateTime: daysAgo(0.7), category: "DirectoryManagement", result: "success", targetResources: [{ id: "contoso.example" }] },
      ],
    },
  },
  "device-compliance": {
    json: {
      "/deviceManagement/managedDevices": [
        { id: "md-1", deviceName: "LAPTOP-01", complianceState: "compliant", operatingSystem: "Windows", osVersion: "10.0.22631" },
        { id: "md-2", deviceName: "LAPTOP-02", complianceState: "noncompliant", operatingSystem: "Windows", osVersion: "10.0.19045" },
        { id: "md-3", deviceName: "IPHONE-01", complianceState: "noncompliant", operatingSystem: "iOS" },
        { id: "md-4", complianceState: "noncompliant" },
        { id: "md-5", deviceName: "MAC-01", complianceState: "unknown", operatingSystem: "macOS", osVersion: "14.5" },
        { id: "md-6", deviceName: "PIXEL-01", complianceState: "error", operatingSystem: "Android", osVersion: "14" },
        // Signals Intune reports on the device, and the states listed beside noncompliant.
        { id: "md-7", deviceName: "LAPTOP-07", userPrincipalName: "alex@contoso.example", complianceState: "noncompliant", operatingSystem: "Windows", osVersion: "10.0.22631", lastSyncDateTime: daysAgo(45), isEncrypted: false, jailBroken: "Unknown", partnerReportedThreatState: "highSeverity" },
        { id: "md-8", deviceName: "IPHONE-08", complianceState: "noncompliant", operatingSystem: "iOS", lastSyncDateTime: daysAgo(2), isEncrypted: true, jailBroken: "True", partnerReportedThreatState: "unresponsive" },
        { id: "md-9", deviceName: "LAPTOP-09", complianceState: "inGracePeriod", complianceGracePeriodExpirationDateTime: "2026-06-20T00:00:00Z", operatingSystem: "Windows", lastSyncDateTime: daysAgo(1), isEncrypted: false },
        { id: "md-10", deviceName: "LAPTOP-10", complianceState: "inGracePeriod", complianceGracePeriodExpirationDateTime: "2026-06-21T00:00:00Z", operatingSystem: "Windows", lastSyncDateTime: daysAgo(1), isEncrypted: true },
        { id: "md-11", deviceName: "MAC-11", complianceState: "conflict", operatingSystem: "macOS", lastSyncDateTime: daysAgo(3) },
      ],
    },
  },
  "provisioning-summary": {
    json: {
      "/auditLogs/provisioning": [
        { id: "pv-1", provisioningAction: "create", provisioningStatusInfo: { status: "success" }, targetIdentity: { displayName: "Alice" }, servicePrincipal: { displayName: "Workday" } },
        { id: "pv-2", provisioningAction: "update", provisioningStatusInfo: { status: "failure" }, targetIdentity: { displayName: "Bob" }, servicePrincipal: { displayName: "Workday" } },
        { id: "pv-3", provisioningAction: "delete", provisioningStatusInfo: { status: "skipped" }, targetIdentity: { displayName: "Carol" } },
        { id: "pv-4", provisioningStatusInfo: { status: "failure" } },
        { id: "pv-5" },
      ],
    },
  },
  "conditional-access-failures": { json: { "/auditLogs/signIns": caSignIns } },
  "inactive-guest-users": {
    json: {
      "/users": [
        { id: "g-1", userPrincipalName: "recent#EXT#@contoso.example", userType: "Guest", externalUserState: "Accepted", signInActivity: { lastSignInDateTime: daysAgo(10) }, createdDateTime: daysAgo(400) },
        { id: "g-2", userPrincipalName: "stale#EXT#@contoso.example", userType: "Guest", externalUserState: "Accepted", signInActivity: { lastSignInDateTime: daysAgo(120) }, createdDateTime: daysAgo(400) },
        { id: "g-3", userPrincipalName: "never-old#EXT#@contoso.example", userType: "Guest", externalUserState: "PendingAcceptance", createdDateTime: daysAgo(200) },
        { id: "g-4", userPrincipalName: "never-new#EXT#@contoso.example", userType: "Guest", createdDateTime: daysAgo(20) },
        { id: "g-5", userPrincipalName: "nodates#EXT#@contoso.example", userType: "Guest" },
        { id: "g-6", userPrincipalName: "boundary#EXT#@contoso.example", userType: "Guest", signInActivity: { lastSignInDateTime: daysAgo(90) } },
        { id: "g-7", userPrincipalName: "stale-success#EXT#@contoso.example", userType: "Guest", externalUserState: "Accepted", accountEnabled: true, signInActivity: { lastSuccessfulSignInDateTime: daysAgo(200) } },
        { id: "g-8", userPrincipalName: "stale-disabled#EXT#@contoso.example", userType: "Guest", externalUserState: "Accepted", accountEnabled: false, signInActivity: { lastSuccessfulSignInDateTime: daysAgo(150) } },
      ],
    },
  },
  "manual-graph-query": {
    params: { endpoint: "/users", filter: "accountEnabled eq true", select: "id,displayName,department" },
    json: {
      "/users": [
        { id: "u-1", displayName: "Alice", department: "Finance", manager: { id: "m-1" } },
        { id: "u-2", displayName: "Bob", department: null },
      ],
    },
  },
  "teams-user-activity": {
    csv: {
      "/reports/getTeamsUserActivityUserDetail(period='D7')": [
        { "Report Refresh Date": dateAgo(1), "User Principal Name": "active@contoso.example", "Last Activity Date": dateAgo(2) },
        { "Report Refresh Date": dateAgo(1), "User Principal Name": "stale@contoso.example", "Last Activity Date": dateAgo(30) },
        { "Report Refresh Date": dateAgo(1), "User Principal Name": "never@contoso.example", "Last Activity Date": "" },
        { "Report Refresh Date": dateAgo(1), "User Principal Name": "garbage@contoso.example", "Last Activity Date": "not-a-date" },
      ],
    },
  },
  "mailbox-quota": {
    csv: {
      "/reports/getMailboxUsageDetail(period='D7')": [
        { "User Principal Name": "full@contoso.example", "Display Name": "Full", "Storage Used (Byte)": "95000", "Prohibit Send Quota (Byte)": "100000" },
        { "User Principal Name": "edge@contoso.example", "Display Name": "Edge", "Storage Used (Byte)": "90000", "Prohibit Send Quota (Byte)": "100000" },
        { "User Principal Name": "fine@contoso.example", "Display Name": "Fine", "Storage Used (Byte)": "10000", "Prohibit Send Quota (Byte)": "100000" },
        { "User Principal Name": "", "Display Name": "Concealed", "Storage Used (Byte)": "99", "Prohibit Send Quota (Byte)": "", "Storage Allocated (Byte)": "100" },
        { "User Principal Name": "noquota@contoso.example", "Display Name": "NoQuota", "Storage Used (Byte)": "5000", "Prohibit Send Quota (Byte)": "0" },
      ],
    },
  },
  "onedrive-usage": {
    csv: {
      "/reports/getOneDriveUsageAccountDetail(period='D7')": [
        { "Owner Principal Name": "full@contoso.example", "Owner Display Name": "Full", "Storage Used (Byte)": "1,000", "Storage Allocated (Byte)": "1,000" },
        { "Owner Principal Name": "", "Owner Display Name": "Concealed", "Storage Used (Byte)": "950", "Storage Allocated (Byte)": "1000" },
        { "Owner Principal Name": "fine@contoso.example", "Owner Display Name": "Fine", "Storage Used (Byte)": "1", "Storage Allocated (Byte)": "1000" },
        { "Owner Principal Name": "zero@contoso.example", "Storage Used (Byte)": "1", "Storage Allocated (Byte)": "" },
      ],
    },
  },
  "sharepoint-site-usage": {
    csv: {
      "/reports/getSharePointSiteUsageDetail(period='D7')": [
        { "Site URL": "https://contoso.sharepoint.com/sites/hr", "Owner Display Name": "HR", "Root Web Template": "Team Site", "Last Activity Date": dateAgo(60) },
        { "Site URL": "", "Owner Display Name": "Concealed Owner", "Root Web Template": "", "Last Activity Date": "" },
        { "Site URL": "", "Owner Display Name": "", "Owner Principal Name": "", "Site Id": "site-guid-3", "Last Activity Date": dateAgo(9) },
        { "Site URL": "https://contoso.sharepoint.com/sites/active", "Root Web Template": "Communication Site", "Last Activity Date": dateAgo(1) },
        { "Site URL": "", "Owner Display Name": "", "Site Id": "" },
      ],
    },
  },
  "m365-groups-activity": {
    csv: {
      "/reports/getOffice365GroupsActivityDetail(period='D7')": [
        { "Group Display Name": "Finance", "Last Activity Date": dateAgo(40), "Member Count": "12", "External Member Count": "2" },
        { "Group Display Name": "", "Display Name": "Concealed", "Last Activity Date": "", "Member Count": "", "External Member Count": "0" },
        { "Group Display Name": "Active", "Last Activity Date": dateAgo(1), "Member Count": "5", "External Member Count": "1" },
      ],
    },
  },
  "groups-and-sites-activity": {
    csv: {
      "/reports/getOffice365GroupsActivityDetail(period='D7')": [
        { "Group Display Name": "Finance", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(40), "Is Deleted": "False", "Member Count": "12", "Guest Count": "0", "Site URL": "https://contoso.sharepoint.com/sites/finance", "Root Web Template": "Group" },
        { "Group Display Name": "Active project", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(1), "Is Deleted": "False", "Member Count": "5", "Guest Count": "1" },
        { "Group Display Name": "Unknown group", "Report Refresh Date": dateAgo(1), "Last Activity Date": "", "Is Deleted": "False", "Member Count": "3", "Guest Count": "0" },
        // Past the 90-day default: one with guests (both reasons, both fixes), one whose guests are in "External Member Count".
        { "Group Display Name": "Old vendor project", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(200), "Is Deleted": "False", "Member Count": "8", "Guest Count": "3" },
        { "Group Display Name": "Old partner group", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(120), "Is Deleted": "False", "Member Count": "4", "External Member Count": "2" },
      ],
      "/reports/getSharePointSiteUsageDetail(period='D7')": [
        { "Site URL": "https://contoso.sharepoint.com/sites/hr", "Root Web Template": "Team Site", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(60), "Is Deleted": "False", "Storage Used (Byte)": "2048", "Active File Count": "7", "Page View Count": "0" },
        { "Site URL": "https://contoso.sharepoint.com/sites/active", "Root Web Template": "Communication Site", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(1), "Is Deleted": "False" },
        { "Site URL": "https://contoso.sharepoint.com/sites/archive", "Root Web Template": "Team Site", "Report Refresh Date": dateAgo(1), "Last Activity Date": dateAgo(400), "Is Deleted": "False", "Storage Used (Byte)": "4096", "Active File Count": "0", "Page View Count": "0" },
      ],
    },
  },
  "active-users-counts": {
    csv: {
      "/reports/getOffice365ServicesUserCounts(period='D7')": [
        { "Report Refresh Date": dateAgo(1), "Office 365 Active": "100", "Office 365 Inactive": "20", "Exchange Active": "90", "Exchange Inactive": "30", "Teams Active": "80", "Teams Inactive": "0", "Report Period": "7" },
      ],
    },
  },
  "app-secrets-expiry": {
    json: {
      "/applications": [
        // Owners: an enabled user and a disabled service principal (active owner, both listed).
        { id: "obj-1", displayName: "Payroll", appId: "app-1", passwordCredentials: [{ keyId: "k-1", displayName: "prod", endDateTime: daysAgo(-10) }, { keyId: "k-2", displayName: "old", endDateTime: daysAgo(5) }], keyCredentials: [{ keyId: "k-3", displayName: "cert", endDateTime: daysAgo(-45) }], owners: [{ id: "u-1", userPrincipalName: "dana@contoso.example", displayName: "Dana", accountEnabled: true }, { id: "sp-9", displayName: "Deploy Bot", accountEnabled: false }] },
        // Every owner disabled: no active owner.
        { id: "obj-2", displayName: "Portal", appId: "app-2", passwordCredentials: [{ keyId: "k-4", endDateTime: daysAgo(-75) }, { keyId: "k-5", displayName: "far", endDateTime: daysAgo(-200) }], owners: [{ id: "u-2", userPrincipalName: "left@contoso.example", accountEnabled: false }] },
        // No owners at all: no active owner, even without credentials.
        { id: "obj-3", displayName: "NoCreds", appId: "app-3", owners: [] },
        // An owner returned without its enabled state (no User.Read.All): owner state unknown.
        { id: "obj-4", displayName: "NoDates", appId: "app-4", passwordCredentials: [{ keyId: "k-6", displayName: "x" }], keyCredentials: [], owners: [{ id: "u-4" }] },
        // Owners not returned at all: never reported as unowned.
        { id: "obj-5", displayName: "Boundary", appId: "app-5", keyCredentials: [{ keyId: "k-7", displayName: "b90", endDateTime: daysAgo(-90) }, { keyId: "k-8", displayName: "b30", endDateTime: daysAgo(-30) }] },
      ],
    },
  },
  "license-utilization": {
    json: {
      "/subscribedSkus": [
        { skuPartNumber: "SPE_E5", prepaidUnits: { enabled: 100 }, consumedUnits: 60 },
        { skuPartNumber: "SPE_E3", prepaidUnits: { enabled: 50 }, consumedUnits: 55 },
        { skuPartNumber: "POWER_BI_STANDARD_FREE", prepaidUnits: { enabled: 1000000 }, consumedUnits: 4 },
        { skuPartNumber: "VISIOCLIENT", prepaidUnits: { enabled: 10 }, consumedUnits: 9 },
        { skuPartNumber: "PROJECTPROFESSIONAL", prepaidUnits: { enabled: 20 }, consumedUnits: 15 },
        { skuPartNumber: "NO_UNITS" },
      ],
    },
  },
  // Positive (phone only, admin on phone), unknown (methods unreadable, no last-use dates) and clean rows.
  "phone-mfa-reliance": {
    params: { inactiveDays: 60 },
    json: {
      "/reports/authenticationMethods/userRegistrationDetails": [
        { id: "pm-1", userPrincipalName: "sms.only@contoso.example", userDisplayName: "Sms Only", userType: "member", isAdmin: false, methodsRegistered: ["mobilePhone"], userPreferredMethodForSecondaryAuthentication: "sms" },
        { id: "pm-2", userPrincipalName: "phone.habit@contoso.example", userType: "member", isAdmin: false, methodsRegistered: ["mobilePhone", "microsoftAuthenticatorPush"], userPreferredMethodForSecondaryAuthentication: "push" },
        { id: "pm-3", userPrincipalName: "admin.voice@contoso.example", userType: "member", isAdmin: true, methodsRegistered: ["alternateMobilePhone", "fido2"], userPreferredMethodForSecondaryAuthentication: "voiceAlternateMobile" },
        { id: "pm-4", userPrincipalName: "moved.on@contoso.example", userType: "member", isAdmin: false, methodsRegistered: ["mobilePhone", "microsoftAuthenticatorPush"] },
        { id: "pm-5", userPrincipalName: "no.dates@contoso.example", userType: "member", methodsRegistered: ["officePhone", "softwareOneTimePasscode"] },
        { id: "pm-6", userPrincipalName: "unreadable@contoso.example", userType: "member", methodsRegistered: ["mobilePhone"] },
        { id: "pm-7", userPrincipalName: "disabled@contoso.example", userType: "member", methodsRegistered: ["mobilePhone"] },
        { id: "pm-8", userPrincipalName: "app.only@contoso.example", userType: "member", methodsRegistered: ["microsoftAuthenticatorPush"] },
      ],
      "/users": [{ id: "PM-7", accountEnabled: false }],
      "/users/pm-1/authentication/methods": [
        { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: daysAgo(3) },
        { "@odata.type": "#microsoft.graph.passwordAuthenticationMethod", lastUsedDateTime: daysAgo(1) },
      ],
      "/users/pm-2/authentication/methods": [
        { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: daysAgo(1) },
        { "@odata.type": "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod", lastUsedDateTime: daysAgo(300) },
      ],
      "/users/pm-3/authentication/methods": [
        { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "alternateMobile", lastUsedDateTime: daysAgo(20) },
        { "@odata.type": "#microsoft.graph.fido2AuthenticationMethod", lastUsedDateTime: daysAgo(2) },
      ],
      "/users/pm-4/authentication/methods": [
        { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile", lastUsedDateTime: daysAgo(200) },
        { "@odata.type": "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod", lastUsedDateTime: daysAgo(1) },
      ],
      "/users/pm-5/authentication/methods": [
        { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "office" },
        { "@odata.type": "#microsoft.graph.softwareOathAuthenticationMethod" },
      ],
    },
  },
  "dormant-licensed-users": {
    params: { dormantDays: 45 },
    json: {
      "/users": [
        { id: "u-1", displayName: "Active Alice", userPrincipalName: "alice@contoso.example", accountEnabled: true, signInActivity: { lastSignInDateTime: daysAgo(3) }, assignedLicenses: [{ skuId: "sku-e5" }] },
        { id: "u-2", displayName: "Dormant Dan", userPrincipalName: "dan@contoso.example", accountEnabled: true, signInActivity: { lastSignInDateTime: daysAgo(60) }, assignedLicenses: [{ skuId: "sku-e5" }, { skuId: "sku-unknown" }] },
        { id: "u-3", userPrincipalName: "never@contoso.example", accountEnabled: true, assignedLicenses: [{ skuId: "sku-e3" }] },
        { id: "u-4", displayName: "Disabled Dora", userPrincipalName: "dora@contoso.example", accountEnabled: false, signInActivity: { lastSignInDateTime: daysAgo(2) }, assignedLicenses: [{ skuId: "sku-e3" }] },
        { id: "u-5", displayName: "Unlicensed Uma", userPrincipalName: "uma@contoso.example", accountEnabled: true, assignedLicenses: [] },
        { id: "u-6", displayName: "Boundary Ben", userPrincipalName: "ben@contoso.example", signInActivity: { lastSignInDateTime: daysAgo(45) }, assignedLicenses: [{ skuId: "sku-e5" }] },
      ],
      "/subscribedSkus": [
        { skuId: "sku-e5", skuPartNumber: "SPE_E5" },
        { skuId: "sku-e3", skuPartNumber: "SPE_E3" },
      ],
    },
  },
  "secure-score": {
    json: {
      "/security/secureScores": [
        {
          id: "ss-1", currentScore: 61.6, maxScore: 120.4, createdDateTime: "2026-06-14T00:00:00Z", activeUserCount: 42, licensedUserCount: 50,
          enabledServices: ["HasExchange", "HasSharePoint"],
          averageComparativeScores: [{ basis: "AllTenants", averageScore: 48.7 }, { basis: "TotalSeats", averageScore: 52.1 }],
          controlScores: [
            { controlCategory: "Identity", controlName: "MFARegistrationV2", score: 9, scoreInPercentage: 100, implementationStatus: "You have <b>42</b> of 42 users registered&nbsp;for MFA" },
            { controlCategory: "Identity", controlName: "BlockLegacyAuthentication", score: 0, scoreInPercentage: 0, implementationStatus: "Legacy auth &ldquo;allowed&rdquo;<br/>for all users" },
            { controlCategory: "Data", controlName: "DLPEnabled", score: 2.5, scoreInPercentage: 30 },
            { controlCategory: "Device", controlName: "IntuneCompliance", score: 4, scoreInPercentage: 80, implementationStatus: "" },
            { controlCategory: "Apps", controlName: "AdminConsentWorkflow", score: 0, implementationStatus: "Tom&rsquo;s &amp; Jerry&#39;s &quot;apps&quot;" },
          ],
        },
        { id: "ss-0", currentScore: 64.2, maxScore: 120.4, createdDateTime: "2026-06-13T00:00:00Z" },
      ],
      // No profile for IntuneCompliance (points left unknown); MFARegistrationV2 is at its maximum; one
      // profile is deprecated; one remediation is long HTML and gets cut after a full sentence.
      "/security/secureScoreControlProfiles": [
        { id: "MFARegistrationV2", title: "Ensure all users can complete multifactor authentication", maxScore: 9, userImpact: "Moderate", remediation: "<p>Register users for MFA.</p>", actionUrl: "https://entra.microsoft.com/#view/mfa" },
        { id: "BlockLegacyAuthentication", title: "Enable policy to block legacy authentication", maxScore: 8, userImpact: "Moderate", deprecated: false, remediation: "<p>Create a Conditional Access policy that blocks <b>legacy authentication</b>.</p><ol><li>Sign in to the Microsoft Entra admin center.</li><li>Create the policy in report-only mode first.</li></ol>", actionUrl: "https://entra.microsoft.com/#view/ca" },
        { id: "DLPEnabled", title: "Apply Data Loss Prevention policies", maxScore: 20, userImpact: "Moderate", remediation: `${"You can create and manage data loss prevention policies in the Policies page of the compliance portal. ".repeat(6)}Then review the alerts.` },
        { id: "AdminConsentWorkflow", title: "Turn on the admin consent workflow", maxScore: 1.5, userImpact: "Low", deprecated: true, remediation: "Old control." },
      ],
    },
  },
  "risk-detections": {
    json: {
      "/identityProtection/riskDetections": [
        // Alice is still at risk: two unfamiliar sign-ins become one row (the newer one's details) plus a leaked password.
        { id: "rd-1", userId: "ru-a", riskEventType: "unfamiliarFeatures", riskLevel: "medium", riskState: "atRisk", riskDetail: "none", userPrincipalName: "Alice@contoso.example", detectedDateTime: daysAgo(3), ipAddress: "203.0.113.4" },
        { id: "rd-1b", userId: "ru-a", riskEventType: "unfamiliarFeatures", riskLevel: "high", riskState: "atRisk", riskDetail: "none", userPrincipalName: "Alice@contoso.example", detectedDateTime: daysAgo(1), lastUpdatedDateTime: daysAgo(1), ipAddress: "203.0.113.5", location: { countryOrRegion: "NL" } },
        { id: "rd-1c", userId: "ru-a", riskEventType: "leakedCredentials", riskLevel: "high", riskState: "atRisk", userPrincipalName: "Alice@contoso.example", detectedDateTime: daysAgo(2) },
        // Bob reset his password: event and user are remediated.
        { id: "rd-2", userId: "ru-b", riskEventType: "leakedCredentials", riskLevel: "medium", riskState: "remediated", riskDetail: "userPerformedSecuredPasswordReset", userPrincipalName: "bob@contoso.example", detectedDateTime: daysAgo(3), lastUpdatedDateTime: "2026-06-14T09:15:00.123Z" },
        // Carol's event was dismissed; she has no risky-user record.
        { id: "rd-3", userId: "ru-c", riskEventType: "anonymizedIPAddress", riskLevel: "low", riskState: "dismissed", riskDetail: "adminDismissedAllRiskForUser", userPrincipalName: "carol@contoso.example", detectedDateTime: daysAgo(6), lastUpdatedDateTime: daysAgo(20) },
        // Dave's event is still open but his user risk was remediated: left out.
        { id: "rd-4", userId: "ru-d", riskEventType: "mcasImpossibleTravel", riskLevel: "medium", riskState: "atRisk", userPrincipalName: "dave@contoso.example", detectedDateTime: daysAgo(2) },
        { id: "rd-5", riskLevel: "low", riskState: "remediated", userPrincipalName: "nobody@contoso.example", detectedDateTime: daysAgo(2), lastUpdatedDateTime: daysAgo(1) },
        // Erin is confirmed compromised.
        { id: "rd-6", userId: "ru-e", riskEventType: "nationStateIP", riskLevel: "high", riskState: "atRisk", userPrincipalName: "erin@contoso.example", detectedDateTime: daysAgo(2), ipAddress: "198.51.100.66" },
        // Frank: a type the fix table does not know gets the general fix.
        { id: "rd-7", userId: "ru-f", riskEventType: "someFutureDetection", riskLevel: "medium", riskState: "atRisk", userPrincipalName: "frank@contoso.example", detectedDateTime: daysAgo(4) },
        // Hal has no risky-user record: current risk unknown, the event's own state keeps the row.
        { id: "rd-8", userId: "ru-h", riskEventType: "passwordSpray", riskLevel: "high", riskState: "atRisk", userPrincipalName: "hal@contoso.example", detectedDateTime: daysAgo(1) },
        // Ivy's account was deleted.
        { id: "rd-9", userId: "ru-i", riskEventType: "leakedCredentials", riskLevel: "high", riskState: "atRisk", userPrincipalName: "ivy@contoso.example", detectedDateTime: daysAgo(1) },
      ],
      "/identityProtection/riskyUsers": [
        { id: "ru-a", userPrincipalName: "alice@contoso.example", riskLevel: "high", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(1) },
        { id: "ru-b", userPrincipalName: "bob@contoso.example", riskLevel: "none", riskState: "remediated", riskLastUpdatedDateTime: daysAgo(2) },
        { id: "ru-d", userPrincipalName: "dave@contoso.example", riskLevel: "none", riskState: "remediated", riskLastUpdatedDateTime: daysAgo(1) },
        { id: "ru-e", userPrincipalName: "erin@contoso.example", riskLevel: "high", riskState: "confirmedCompromised", riskLastUpdatedDateTime: daysAgo(2) },
        { id: "ru-f", userPrincipalName: "frank@contoso.example", riskLevel: "medium", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(30) },
        { id: "ru-g", userPrincipalName: "gina@contoso.example", riskLevel: "medium", riskState: "atRisk" },
        { id: "ru-i", userPrincipalName: "ivy@contoso.example", riskLevel: "high", riskState: "atRisk", isDeleted: true },
      ],
    },
  },
  "sp-risk-detections": {
    json: {
      "/identityProtection/servicePrincipalRiskDetections": [
        { id: "spd-1", riskEventType: "leakedCredentials", riskLevel: "high", riskState: "atRisk", riskDetail: "none", servicePrincipalDisplayName: "Payroll Connector", servicePrincipalId: "SP-1", appId: "app-1", detectedDateTime: daysAgo(1), lastUpdatedDateTime: daysAgo(1), ipAddress: "203.0.113.9", keyIds: ["k1"] },
        { id: "spd-2", riskEventType: "suspiciousAPITraffic", riskLevel: "medium", riskState: "remediated", riskDetail: "adminConfirmedServicePrincipalCompromised", servicePrincipalDisplayName: "Backup Bot", appId: "app-2", detectedDateTime: daysAgo(4), lastUpdatedDateTime: "2026-06-13T11:00:00.456Z" },
        { id: "spd-3", riskEventType: "anomalousServicePrincipalActivity", riskLevel: "low", riskState: "dismissed", servicePrincipalDisplayName: "Old App", servicePrincipalId: "sp-3", detectedDateTime: daysAgo(6), lastUpdatedDateTime: daysAgo(30) },
      ],
      "/identityProtection/riskyServicePrincipals": [
        { id: "sp-1", displayName: "Payroll Connector", appId: "app-1", riskLevel: "high", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(1) },
        { id: "sp-2", displayName: "Backup Bot", appId: "APP-2", riskLevel: "none", riskState: "remediated", riskLastUpdatedDateTime: daysAgo(2) },
        { id: "sp-4", displayName: "Silent Risk", appId: "app-4", riskLevel: "high", riskState: "confirmedCompromised", riskLastUpdatedDateTime: daysAgo(3) },
        { id: "sp-5", displayName: "Old Risk", appId: "app-5", riskLevel: "medium", riskState: "atRisk", riskLastUpdatedDateTime: daysAgo(40) },
      ],
    },
  },
  "sign-in-anomalies": { json: { "/auditLogs/signIns": signIns } },
};
