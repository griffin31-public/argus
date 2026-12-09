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
