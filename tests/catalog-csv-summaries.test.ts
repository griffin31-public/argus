import { expect, test, describe } from "bun:test";
import { requireReport } from "../src/services/reports/registry";

const activeUsersCountsReport = requireReport("active-users-counts");
const m365GroupsActivityReport = requireReport("m365-groups-activity");
const mailboxQuotaReport = requireReport("mailbox-quota");
const onedriveUsageReport = requireReport("onedrive-usage");
const sharepointSiteUsageReport = requireReport("sharepoint-site-usage");
const teamsUserActivityReport = requireReport("teams-user-activity");
const csvReports = [teamsUserActivityReport, mailboxQuotaReport, m365GroupsActivityReport, onedriveUsageReport, sharepointSiteUsageReport, activeUsersCountsReport];

const OLD = "2000-01-01"; // definitely stale
const FRESH = new Date().toISOString(); // definitely active
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
/** Columns every usage CSV row carries: the snapshot date, and not deleted. */
const snap = { "Report Refresh Date": day(0), "Is Deleted": "False" };

describe("catalog-csv summaries (Tier-2 usage reports)", () => {
  test("teams: flags users with stale last-activity (substring header match)", () => {
    const s = teamsUserActivityReport.summarize([
      { ...snap, "Is Licensed": "True", "User Principal Name": "a@x", "Last Activity Date": day(30) },
      { ...snap, "Is Licensed": "True", "User Principal Name": "b@x", "Last Activity Date": day(0) },
      { ...snap, "Is Licensed": "True", "User Principal Name": "c@x", "Last Activity Date": "" }, // empty = unknown
      { ...snap, "Is Licensed": "False", "User Principal Name": "d@x", "Last Activity Date": day(30) }, // unlicensed: out of scope
    ]);
    expect(s.variables.totalUsers).toBe(3);
    expect(s.variables.inactiveUsers).toBe(1);
    expect(s.variables.unknownActivity).toBe(1);
    expect(s.count).toBe(1);
    expect(s.rows?.find((r) => r.user === "c@x")?.lastActivity).toBe("unknown");
  });

  test("mailbox quota: near-quota at >=90% used (num strips units)", () => {
    const s = mailboxQuotaReport.summarize([
      { "User Principal Name": "a@x", "Storage Used (Byte)": "95", "Prohibit Send Quota (Byte)": "100" },
      { "User Principal Name": "b@x", "Storage Used (Byte)": "10", "Prohibit Send Quota (Byte)": "100" },
      { "User Principal Name": "c@x", "Storage Used (Byte)": "5", "Prohibit Send Quota (Byte)": "0" }, // quota 0 → excluded
    ]);
    expect(s.variables.totalMailboxes).toBe(3);
    expect(s.variables.nearQuota).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ mailbox: "a@x", usedBytes: 95 });
  });

  test("m365 groups: stale count + groups with guests (Graph's Guest Count)", () => {
    const s = m365GroupsActivityReport.summarize([
      { ...snap, "Group Display Name": "G1", "Group Id": "g1", "Last Activity Date": day(30), "Member Count": "5", "Guest Count": "2" },
      { ...snap, "Group Display Name": "G2", "Group Id": "g2", "Last Activity Date": day(0), "Member Count": "3", "Guest Count": "1" },
      { ...snap, "Group Display Name": "G3", "Group Id": "g3", "Last Activity Date": day(0), "Member Count": "3", "Guest Count": "0" },
    ]);
    expect(s.variables.staleGroups).toBe(1);
    // An active group with guests is listed too, not hidden.
    expect(s.variables.withGuests).toBe(2);
    expect(s.count).toBe(2);
    expect(s.rows?.[0]).toMatchObject({ group: "G1", members: 5, guestCount: "2" });
  });

  test("onedrive: near-quota at >=90% allocated", () => {
    const s = onedriveUsageReport.summarize([
      { "Owner Principal Name": "a@x", "Storage Used (Byte)": "91", "Storage Allocated (Byte)": "100" },
      { "Owner Principal Name": "b@x", "Storage Used (Byte)": "50", "Storage Allocated (Byte)": "100" },
    ]);
    expect(s.variables.nearQuota).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ owner: "a@x", usedBytes: 91 });
  });

  test("sharepoint: inactive sites by last activity", () => {
    const s = sharepointSiteUsageReport.summarize([
      { ...snap, "Site URL": "https://c/s1", "Site Id": "s1", "Last Activity Date": day(30) },
      { ...snap, "Site URL": "https://c/s2", "Site Id": "s2", "Last Activity Date": day(0) },
    ]);
    expect(s.variables.inactiveSites).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ site: "https://c/s1", daysInactive: 30 });
  });

  test("active users counts: tenant totals come from the Office 365 roll-up, not a sum of services", () => {
    const s = activeUsersCountsReport.summarize([
      { "Report Refresh Date": "2026-06-15", "Report Period": "7", "Office 365 Active": "90", "Office 365 Inactive": "10", "Exchange Active": "80", "Exchange Inactive": "20", "Teams Active": "70", "Teams Inactive": "30" },
    ]);
    expect(s.count).toBe(10);
    expect(s.variables.reportDays).toBe(7);
    expect(s.variables.totalUsers).toBe(100); // not 300
    expect(s.rows?.[0]).toMatchObject({ service: "Office 365", activeUsers: 90, inactiveUsers: 10, totalUsers: 100, inactivePercent: 10 });
  });

  test("active users counts: parses Office 365 service active/inactive columns", () => {
    const s = activeUsersCountsReport.summarize([
      {
        "Report Refresh Date": "2026-06-15",
        "Exchange Active": "0",
        "Exchange Inactive": "20",
        "Teams Active": "5",
        "Teams Inactive": "10",
        "Office 365 Active": "5",
        "Office 365 Inactive": "30",
        "Report Period": "7",
      },
    ]);
    expect(s.count).toBe(30);
    expect(s.variables.activeUsers).toBe(5);
    expect(s.variables.inactiveUsers).toBe(30);
    expect(s.rows?.map((r) => r.service)).toEqual(["Exchange", "Teams", "Office 365"]);
    expect(s.rows?.[0]).toMatchObject({ service: "Exchange", activeUsers: 0, inactiveUsers: 20, totalUsers: 20, inactivePercent: 100 });
  });

  test("active users counts: empty result stays zero", () => {
    const s = activeUsersCountsReport.summarize([]);
    expect(s.count).toBe(0);
    expect(s.variables.activeUsers).toBe(0);
    expect(s.variables.inactiveUsers).toBe(0);
    expect(s.rows).toHaveLength(0);
  });

  test("registry exports all six CSV reports", () => {
    expect(csvReports).toHaveLength(6);
  });
});
