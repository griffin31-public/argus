import { expect, test, describe } from "bun:test";
import { requireReport } from "../src/services/reports/registry";

const groupsAndSitesReport = requireReport("groups-and-sites-activity");
const mailboxQuotaReport = requireReport("mailbox-quota");
const onedriveUsageReport = requireReport("onedrive-usage");
const csvReports = [mailboxQuotaReport, groupsAndSitesReport, onedriveUsageReport];

const OLD = "2000-01-01"; // definitely stale
const FRESH = new Date().toISOString(); // definitely active
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
/** Columns every usage CSV row carries: the snapshot date, and not deleted. */
const snap = { "Report Refresh Date": day(0), "Is Deleted": "False" };

describe("catalog-csv summaries (Tier-2 usage reports)", () => {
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

  test("groups and sites: inactive past the job's threshold, and groups with guests", () => {
    const s = groupsAndSitesReport.summarize([
      { ...snap, "Group Display Name": "G1", "Group Id": "g1", "Last Activity Date": day(30), "Member Count": "5", "Guest Count": "0", thresholdDays: 7 },
      { ...snap, "Group Display Name": "G2", "Group Id": "g2", "Last Activity Date": day(0), "Member Count": "3", "Guest Count": "1", thresholdDays: 7 },
      { ...snap, "Group Display Name": "G3", "Group Id": "g3", "Last Activity Date": day(0), "Member Count": "3", "Guest Count": "0", thresholdDays: 7 },
    ]);
    expect(s.variables.inactive).toBe(1);
    // An active group with guests is listed too, not hidden.
    expect(s.variables.withGuests).toBe(1);
    expect(s.rows?.map((r) => r.name)).toEqual(["G1", "G2"]);
  });

  test("onedrive: near-quota at >=90% allocated", () => {
    const s = onedriveUsageReport.summarize([
      { "Owner Principal Name": "a@x", "Storage Used (Byte)": "91", "Storage Allocated (Byte)": "100" },
      { "Owner Principal Name": "b@x", "Storage Used (Byte)": "50", "Storage Allocated (Byte)": "100" },
    ]);
    expect(s.variables.nearQuota).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ owner: "a@x", usedBytes: 91 });
  });

  test("registry exports all three CSV reports", () => {
    expect(csvReports).toHaveLength(3);
    expect(csvReports.every((r) => r.dataSource === "usage-csv")).toBe(true);
  });
});
