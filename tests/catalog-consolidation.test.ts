import { describe, test, expect } from "bun:test";
import { getReport, requireReport } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";
import { migrateSavedReport } from "../src/lib/removed-catalog";

const digest = requireReport("security-alerts-digest");

const rows = [
  { id: "dlp-open", title: "DLP match", severity: "high", status: "new", serviceSource: "dataLossPrevention", createdDateTime: "2026-11-24T08:00:00Z" },
  { id: "dlp-resolved", title: "DLP match done", severity: "low", status: "resolved", serviceSource: "dataLossPrevention", createdDateTime: "2026-11-24T09:00:00Z" },
  { id: "dlp-progress", title: "DLP working", severity: "medium", status: "inProgress", serviceSource: "dataLossPrevention", createdDateTime: "2026-11-24T10:00:00Z" },
  { id: "mde-open", title: "Malware", severity: "high", status: "new", serviceSource: "microsoftDefenderForEndpoint", createdDateTime: "2026-11-24T11:00:00Z" },
  { id: "mde-resolved", title: "Old malware", severity: "low", status: "resolved", serviceSource: "microsoftDefenderForEndpoint", createdDateTime: "2026-11-24T12:00:00Z" },
];

const tx = (data: unknown[]): GraphTransport => ({
  get: async () => ({ value: structuredClone(data) as never[], latencyMs: 1 }),
});

/**
 * The removed DLP Alerts report (seven days, all statuses, DLP source only) is
 * security-alerts-digest with source=dataLossPrevention + statusMode=all: the
 * params a saved DLP job gets when it moves. The digest defaults keep the
 * all-sources / open-only behaviour.
 */
describe("DLP Alerts moved to the digest", () => {
  test("a moved DLP job selects the alerts the removed report listed", async () => {
    const moved = migrateSavedReport("dlp-alerts", {});
    expect(moved).toEqual({ reportType: "security-alerts-digest", params: { source: "dataLossPrevention", statusMode: "all" }, change: "moved" });
    const fetched = await digest.fetch(tx(rows), moved.params);
    const digestIds = [...new Set((digest.summarize(fetched).rows ?? []).map((r) => String(r.id)))].sort();
    // What DLP Alerts listed for these rows (its frozen golden output before it was removed).
    expect(digestIds).toEqual(["dlp-open", "dlp-progress", "dlp-resolved"]);
  });

  test("digest defaults keep all-sources, open-only behaviour", async () => {
    const fetched = await digest.fetch(tx(rows), {});
    const s = digest.summarize(fetched);
    const ids = (s.rows ?? []).map((r) => String(r.id)).sort();
    expect(ids).toEqual(["dlp-open", "dlp-progress", "mde-open"]);
    expect(s.count).toBe(3);
    expect(s.variables.high).toBe(2);
  });

  test("digest source filter alone keeps open-only restriction", async () => {
    const fetched = await digest.fetch(tx(rows), { source: "dataLossPrevention" });
    const s = digest.summarize(fetched);
    const ids = (s.rows ?? []).map((r) => String(r.id)).sort();
    expect(ids).toEqual(["dlp-open", "dlp-progress"]);
  });

  test("DLP Alerts is gone; the digest is offered", () => {
    expect(getReport("dlp-alerts")).toBeUndefined();
    expect(getReport("security-alerts-digest")?.hidden).toBeUndefined();
  });
});

/**
 * groups-and-sites-activity (groups CSV + appended sites CSV) replaces the removed
 * M365 Groups Activity and SharePoint Site Usage reports. With the params a moved
 * job gets (inactiveDays 7), the site leg lists what SharePoint Site Usage listed,
 * and the group leg what M365 Groups Activity listed plus unknown-activity groups,
 * which the removed report only counted (the documented, intended difference).
 */
describe("groups and sites replace the removed reports", () => {
  const REF = "2025-01-12";
  const groupRows = [
    { "Group Display Name": "Finance", "Report Refresh Date": REF, "Last Activity Date": "2025-01-01", "Is Deleted": "False", "Member Count": "12", "Guest Count": "0" },
    { "Group Display Name": "ActiveGuests", "Report Refresh Date": REF, "Last Activity Date": "2025-01-11", "Is Deleted": "False", "Member Count": "4", "Guest Count": "2" },
    { "Group Display Name": "UnknownGroup", "Report Refresh Date": REF, "Last Activity Date": "", "Is Deleted": "False", "Member Count": "3", "Guest Count": "0" },
    { "Group Display Name": "DeletedGuests", "Report Refresh Date": REF, "Last Activity Date": "2025-01-01", "Is Deleted": "True", "Member Count": "1", "Guest Count": "5" },
    { "Group Display Name": "ActivePlain", "Report Refresh Date": REF, "Last Activity Date": "2025-01-11", "Is Deleted": "False", "Member Count": "9", "Guest Count": "0" },
  ];
  const siteRows = [
    { "Site URL": "https://contoso.example/sites/old", "Root Web Template": "STS#3", "Report Refresh Date": REF, "Last Activity Date": "2025-01-01", "Is Deleted": "False", "Storage Used (Byte)": "100", "Active File Count": "1", "Page View Count": "0" },
    { "Site URL": "https://contoso.example/sites/unknown", "Root Web Template": "STS#3", "Report Refresh Date": REF, "Last Activity Date": "", "Is Deleted": "False" },
    { "Site URL": "https://contoso.example/sites/active", "Root Web Template": "Team Site", "Report Refresh Date": REF, "Last Activity Date": "2025-01-11", "Is Deleted": "False" },
    { "Site URL": "https://contoso.example/sites/deleted", "Root Web Template": "STS#3", "Report Refresh Date": REF, "Last Activity Date": "2025-01-01", "Is Deleted": "True" },
  ];
  const csvTx = (groups: unknown[], sites: unknown[]): GraphTransport => ({
    get: async () => ({ value: [], latencyMs: 1 }),
    getCsv: async (path: string) => {
      const rows = path.includes("getSharePointSiteUsageDetail") ? sites : groups;
      return { headers: Object.keys((rows[0] ?? {}) as object), rows: structuredClone(rows) as never[], latencyMs: 1 };
    },
  });

  test("a moved SharePoint Site Usage job lists the same sites", async () => {
    const combined = requireReport("groups-and-sites-activity");
    const moved = migrateSavedReport("sharepoint-site-usage", {});
    expect(moved).toEqual({ reportType: "groups-and-sites-activity", params: { inactiveDays: 7 }, change: "moved" });
    const fetched = await combined.fetch(csvTx(groupRows, siteRows), moved.params);
    const combinedNames = (combined.summarize(fetched).rows ?? [])
      .filter((r) => r.kind === "Site")
      .map((r) => String(r.name))
      .sort();
    // What SharePoint Site Usage listed for these rows before it was removed.
    expect(combinedNames).toEqual(["https://contoso.example/sites/old", "https://contoso.example/sites/unknown"]);
  });

  test("a moved M365 Groups Activity job lists the same groups plus unknown-activity ones (typed)", async () => {
    const combined = requireReport("groups-and-sites-activity");
    const moved = migrateSavedReport("m365-groups-activity", { note: "kept" });
    expect(moved.params).toEqual({ note: "kept", inactiveDays: 7 });
    const fetched = await combined.fetch(csvTx(groupRows, siteRows), moved.params);
    const s = combined.summarize(fetched);
    const combinedNames = (s.rows ?? []).filter((r) => r.kind === "Group").map((r) => String(r.name)).sort();
    // M365 Groups Activity listed ActiveGuests and Finance for these rows.
    expect(combinedNames).toEqual(["ActiveGuests", "Finance", "UnknownGroup"]);
    expect(s.variables.groups).toBe(4);
    expect(s.variables.sites).toBe(3);
    expect(s.variables.unknownActivity).toBe(2);
    expect(s.variables.inactive).toBe(2);
  });

  test("combined defaults to 90 days and gives guests their own reason and fix", async () => {
    const combined = requireReport("groups-and-sites-activity");
    const s = combined.summarize(await combined.fetch(csvTx(groupRows, siteRows), {}));
    expect(s.variables.thresholdDays).toBe(90);
    // Eleven days without activity is not inactive by default: only guests, unknown activity remain.
    expect(s.variables.inactive).toBe(0);
    const rows = s.rows ?? [];
    expect(rows.map((r) => String(r.name)).sort()).toEqual(["ActiveGuests", "UnknownGroup", "https://contoso.example/sites/unknown"]);
    const guests = rows.find((r) => r.name === "ActiveGuests");
    expect(guests?.reasons).toBe("Guests: 2");
    expect(String(guests?.fix)).toContain("Review the guests");
  });

  test("the removed reports are gone; the combined report is offered", () => {
    for (const id of ["m365-groups-activity", "sharepoint-site-usage"]) expect(getReport(id)).toBeUndefined();
    expect(getReport("groups-and-sites-activity")?.hidden).toBeUndefined();
  });
});
