import { expect, test, describe } from "bun:test";
import { parseCsv } from "../src/services/graph/client";
import { requireReport } from "../src/services/reports/registry";

const activeUsersCountsReport = requireReport("active-users-counts");
const mailboxQuotaReport = requireReport("mailbox-quota");
const riskDetectionsReport = requireReport("risk-detections");
const spSignInsReport = requireReport("sp-sign-ins");
const teamsUserActivityReport = requireReport("teams-user-activity");

describe("parseCsv", () => {
  test("parses headers + rows, handles quoted fields with commas/quotes", () => {
    const csv = 'Name,Note\n"Doe, John","a ""quote"""\nJane,plain';
    const { headers, rows } = parseCsv(csv);
    expect(headers).toEqual(["Name", "Note"]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ Name: "Doe, John", Note: 'a "quote"' });
    expect(rows[1]).toEqual({ Name: "Jane", Note: "plain" });
  });
  test("empty input → empty", () => {
    expect(parseCsv("")).toEqual({ headers: [], rows: [] });
  });
});

describe("CSV report summaries (P7)", () => {
  test("mailbox-quota flags mailboxes >=90% quota", () => {
    const s = mailboxQuotaReport.summarize([
      { "User Principal Name": "a@x", "Storage Used (Byte)": "95", "Prohibit Send Quota (Byte)": "100" },
      { "User Principal Name": "b@x", "Storage Used (Byte)": "10", "Prohibit Send Quota (Byte)": "100" },
    ]);
    expect(s.count).toBe(1);
  });
  test("teams-user-activity flags stale last-activity", () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const row = (upn: string, last: string, licensed = "True") => ({ "User Principal Name": upn, "Last Activity Date": last, "Is Licensed": licensed, "Is Deleted": "False", "Report Refresh Date": day(0) });
    const s = teamsUserActivityReport.summarize([
      row("a@x", ""),
      row("b@x", day(0)),
      row("c@x", day(30)),
      row("d@x", day(30), "False"),
    ]);
    // Licensed users only; a blank last activity is unknown, not stale.
    expect(s.count).toBe(1);
    expect(s.variables.unknownActivity).toBe(1);
  });
  test("active-users-counts fetches the Office 365 services CSV endpoint", async () => {
    let path = "";
    await activeUsersCountsReport.fetch(
      {
        get: async () => ({ value: [], latencyMs: 1 }),
        getCsv: async (p) => {
          path = p;
          return { headers: ["Report Date"], rows: [], latencyMs: 1 };
        },
      },
      {},
    );
    expect(path).toBe("/reports/getOffice365ServicesUserCounts(period='D7')");
  });
});

describe("tier-3 summaries (P8)", () => {
  test("risk-detections counts real detections and active ones", () => {
    const now = new Date().toISOString();
    const s = riskDetectionsReport.summarize([
      { id: "1", userId: "u1", riskEventType: "anonymizedIPAddress", riskLevel: "high", riskState: "atRisk", currentRiskState: "atRisk", detectedDateTime: now },
      { id: "2", userId: "u2", riskEventType: "unfamiliarFeatures", riskLevel: "low", riskState: "remediated", riskDetail: "userPerformedSecuredPasswordReset", currentRiskState: "remediated", detectedDateTime: now },
    ]);
    // The count is users still at risk; the remediated user has no row.
    expect(s.count).toBe(1);
    expect(s.variables.totalDetections).toBe(2);
    expect(s.variables.highRisk).toBe(1);
    expect(s.variables.activeEvents).toBe(1);
    expect(s.variables.activeUsers).toBe(1);
    expect(s.rows).toHaveLength(1);
    expect(s.rows?.[0]).toMatchObject({ type: "anonymizedIPAddress", currentState: "atRisk" });
  });
  test("sp-sign-ins counts failures, not successes", () => {
    const s = spSignInsReport.summarize([
      { id: "1", appDisplayName: "App", status: { errorCode: 0 } },
      { id: "2", appDisplayName: "App2", status: { errorCode: 50126, failureReason: "bad" } },
    ]);
    expect(s.count).toBe(1);
    expect(s.variables.failed).toBe(1);
    expect(s.variables.totalSignIns).toBe(2);
  });
});
