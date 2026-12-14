import { describe, test, expect } from "bun:test";
import { getReport, requireReport } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";

const digest = requireReport("security-alerts-digest");
const dlp = requireReport("dlp-alerts");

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
 * Phase 2a parity: dlp-alerts (7-day, all statuses, DLP source only) must be
 * exactly reproducible from security-alerts-digest with
 * source=dataLossPrevention + statusMode=all, and the digest defaults must
 * keep the historical all-sources / open-only behaviour.
 */
describe("dlp-alerts consolidation parity", () => {
  test("digest DLP mode selects the same alerts as legacy dlp-alerts", async () => {
    const legacy = dlp.summarize(rows);
    const legacyIds = [...new Set((legacy.rows ?? []).map((r) => String(r.id)))].sort();

    const fetched = await digest.fetch(tx(rows), { source: "dataLossPrevention", statusMode: "all" });
    const viaDigest = digest.summarize(fetched);
    const digestIds = [...new Set((viaDigest.rows ?? []).map((r) => String(r.id)))].sort();

    expect(legacyIds).toEqual(["dlp-open", "dlp-progress", "dlp-resolved"]);
    expect(digestIds).toEqual(legacyIds);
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

  test("legacy dlp-alerts stays resolvable but hidden from new jobs", () => {
    expect(getReport("dlp-alerts")).toBeDefined();
    expect(getReport("dlp-alerts")?.hidden).toBe(true);
    expect(getReport("security-alerts-digest")?.hidden).toBeUndefined();
  });
});

/**
 * Phase 2b parity: groups-and-sites-activity (groups CSV + appended sites
 * CSV) vs the legacy m365-groups-activity / sharepoint-site-usage.
 * Site leg must match exactly. Group leg matches exactly except unknown-
 * activity groups, which the legacy report only counted (combined lists
 * them as typed rows — the documented, intended divergence).
 */
describe("groups/sites consolidation parity", () => {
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

  test("combined sites leg matches legacy sharepoint-site-usage exactly", async () => {
    const combined = requireReport("groups-and-sites-activity");
    const legacy = requireReport("sharepoint-site-usage");
    const legacyNames = (legacy.summarize(siteRows).rows ?? []).map((r) => String(r.site)).sort();
    // The legacy reports use seven days; the combined report's threshold is a job setting.
    const fetched = await combined.fetch(csvTx(groupRows, siteRows), { inactiveDays: 7 });
    const combinedNames = (combined.summarize(fetched).rows ?? [])
      .filter((r) => r.kind === "Site")
      .map((r) => String(r.name))
      .sort();
    expect(legacyNames).toEqual(["https://contoso.example/sites/old", "https://contoso.example/sites/unknown"]);
    expect(combinedNames).toEqual(legacyNames);
  });

  test("combined groups leg = legacy rows + unknown-activity groups (typed)", async () => {
    const combined = requireReport("groups-and-sites-activity");
    const legacy = requireReport("m365-groups-activity");
    const legacyNames = (legacy.summarize(groupRows).rows ?? []).map((r) => String(r.group)).sort();
    const fetched = await combined.fetch(csvTx(groupRows, siteRows), { inactiveDays: 7 });
    const s = combined.summarize(fetched);
    const combinedNames = (s.rows ?? []).filter((r) => r.kind === "Group").map((r) => String(r.name)).sort();
    expect(legacyNames).toEqual(["ActiveGuests", "Finance"]);
    expect(combinedNames).toEqual(["ActiveGuests", "Finance", "UnknownGroup"]);
    // Stats reconcile: checked = legacy totals; unknown = groups-unknown + sites-unknown.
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

  test("legacy IDs stay resolvable but hidden; combined is offered", () => {
    for (const id of ["m365-groups-activity", "sharepoint-site-usage"]) {
      expect(getReport(id)).toBeDefined();
      expect(getReport(id)?.hidden).toBe(true);
    }
    expect(getReport("groups-and-sites-activity")?.hidden).toBeUndefined();
  });
});
