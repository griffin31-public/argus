import { requireReport } from "./registry";

export const teamsUserActivityReport = requireReport("teams-user-activity");
export const mailboxQuotaReport = requireReport("mailbox-quota");
export const m365GroupsActivityReport = requireReport("m365-groups-activity");
export const onedriveUsageReport = requireReport("onedrive-usage");
export const sharepointSiteUsageReport = requireReport("sharepoint-site-usage");
export const activeUsersCountsReport = requireReport("active-users-counts");

export const csvReports = [
  teamsUserActivityReport,
  mailboxQuotaReport,
  m365GroupsActivityReport,
  onedriveUsageReport,
  sharepointSiteUsageReport,
  activeUsersCountsReport,
];
