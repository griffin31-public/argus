import { expect, test, describe } from "bun:test";
import type { GraphTransport } from "../src/services/graph/client";
import { requireReport } from "../src/services/reports/registry";

const customAttrAuditsReport = requireReport("custom-attr-audits");
const riskDetectionsReport = requireReport("risk-detections");
const spRiskDetectionsReport = requireReport("sp-risk-detections");
const spSignInsReport = requireReport("sp-sign-ins");
const tier3Reports = [riskDetectionsReport, spRiskDetectionsReport, customAttrAuditsReport, spSignInsReport];

describe("catalog-tier3 summaries", () => {
  const now = new Date().toISOString();

  test("user risk detections: one row per user and type, only users still at risk, with a fix per type", () => {
    const earlier = new Date(Date.now() - 3_600_000).toISOString();
    const s = riskDetectionsReport.summarize([
      { id: "1", userId: "u1", riskEventType: "maliciousIPAddress", riskLevel: "medium", riskState: "atRisk", userPrincipalName: "a@x", detectedDateTime: earlier, currentRiskLevel: "high", currentRiskState: "atRisk", ipAddress: "203.0.113.9" },
      { id: "1b", userId: "u1", riskEventType: "maliciousIPAddress", riskLevel: "high", riskState: "atRisk", userPrincipalName: "a@x", detectedDateTime: now, currentRiskLevel: "high", currentRiskState: "atRisk", ipAddress: "203.0.113.10" },
      { id: "2", userId: "u2", riskEventType: "leakedCredentials", riskLevel: "medium", riskState: "remediated", riskDetail: "userPerformedSecuredPasswordReset", userPrincipalName: "b@x", detectedDateTime: now, currentRiskState: "remediated" },
      { id: "3", userId: "u3", riskEventType: "leakedCredentials", riskLevel: "high", riskState: "atRisk", userPrincipalName: "c@x", detectedDateTime: now, currentRiskLevel: "high", currentRiskState: "confirmedCompromised" },
      { id: "4", userId: "u4", riskEventType: "brandNewType", riskLevel: "low", riskState: "atRisk", userPrincipalName: "d@x", detectedDateTime: now, currentRiskLevel: "low", currentRiskState: "atRisk" },
    ]);
    expect(s.count).toBe(3);
    expect(s.variables.totalDetections).toBe(5);
    expect(s.variables.highRisk).toBe(2);
    expect(s.variables.activeEvents).toBe(4);
    expect(s.variables.activeUsers).toBe(3);
    expect(s.variables.compromisedUsers).toBe(1);
    expect(s.variables.types).toContain("maliciousIPAddress: 2");
    // Confirmed compromised first, then by current user risk.
    expect(s.rows?.map((r) => r.userId)).toEqual(["u3", "u1", "u4"]);
    expect(s.rows?.[0]).toMatchObject({ user: "c@x", currentState: "confirmedCompromised", detection: "Leaked credentials" });
    expect(String(s.rows?.[0].recommendation)).toStartWith("The user is confirmed compromised");
    // Two events of one type become one row that shows the newest event.
    expect(s.rows?.[1]).toMatchObject({ user: "a@x", type: "maliciousIPAddress", detections: 2, level: "high", ipAddress: "203.0.113.10", currentState: "atRisk" });
    expect(String(s.rows?.[1].recommendation)).toContain("reset the password");
    // An unknown type keeps its raw name and gets the general fix.
    expect(s.rows?.[2]).toMatchObject({ type: "brandNewType", detection: "brandNewType" });
    expect(String(s.rows?.[2].recommendation)).toStartWith("Review this detection in Entra ID Protection");
  });

  test("user risk detections: empty input stays zero", () => {
    const s = riskDetectionsReport.summarize([]);
    expect(s.count).toBe(0);
    expect(s.variables.highRisk).toBe(0);
    expect(s.variables.activeEvents).toBe(0);
    expect(s.rows).toEqual([]);
  });

  test("SP risk detections: one row per real detection with current principal state", () => {
    const s = spRiskDetectionsReport.summarize([
      { id: "1", riskEventType: "investigationsThreatIntelligence", riskLevel: "high", riskState: "atRisk", servicePrincipalDisplayName: "App A", servicePrincipalId: "sp-a", appId: "app-a", detectedDateTime: now, currentRiskState: "atRisk" },
      { id: "2", riskEventType: "leakedCredentials", riskLevel: "medium", riskState: "remediated", servicePrincipalDisplayName: "App B", servicePrincipalId: "sp-b", detectedDateTime: now, currentRiskState: "remediated" },
    ]);
    expect(s.count).toBe(2);
    expect(s.variables.highRisk).toBe(1);
    expect(s.variables.activeEvents).toBe(1);
    expect(s.variables.activeServicePrincipals).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ servicePrincipal: "App A", servicePrincipalId: "sp-a", appId: "app-a", level: "high", eventState: "atRisk", currentState: "atRisk" });
    expect(s.rows?.[1]).toMatchObject({ servicePrincipal: "App B", eventState: "remediated" });
  });

  test("SP risk detections: no synthetic rows, no $top on the event API, current state joined by id", async () => {
    const paths: string[] = [];
    const rows = await spRiskDetectionsReport.fetch(
      {
        get: async <T>(path: string) => {
          paths.push(path);
          if (path.includes("/identityProtection/servicePrincipalRiskDetections")) {
            return { value: [{ id: "1", riskEventType: "investigationsThreatIntelligence", riskLevel: "high", riskState: "atRisk", servicePrincipalDisplayName: "App A", servicePrincipalId: "sp-a", appId: "app-a", detectedDateTime: "2026-06-17T08:00:00Z" }] as T[], latencyMs: 1 };
          }
          if (path.includes("/identityProtection/riskyServicePrincipals")) {
            // sp-z has risk state but no detection: it must not become a fake detection row.
            return { value: [{ id: "sp-a", riskLevel: "none", riskState: "remediated" }, { id: "sp-z", riskLevel: "high", riskState: "atRisk" }] as T[], latencyMs: 1 };
          }
          return { value: [] as T[], latencyMs: 1 };
        },
      } satisfies GraphTransport,
      {},
    );
    expect(paths[0]).toContain("/identityProtection/servicePrincipalRiskDetections?$filter=detectedDateTime ge ");
    expect(paths[0]).not.toContain("$top=");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "1", currentRiskState: "remediated" });
  });

  test("custom attribute audits: counts failures, shows targets, unknown actor stays unknown", () => {
    const s = customAttrAuditsReport.summarize([
      { id: "1", activityDisplayName: "Add", result: "success", activityDateTime: now, initiatedBy: { user: { userPrincipalName: "admin@x" } }, targetResources: [{ displayName: "u1" }] },
      { id: "2", activityDisplayName: "Delete", result: "failure", activityDateTime: now },
    ]);
    expect(s.count).toBe(2);
    expect(s.variables.failures).toBe(1);
    expect(s.rows?.[0]).toMatchObject({ activity: "Add", by: "admin@x", targets: "u1" });
    expect(s.rows?.[1]).toMatchObject({ by: "unknown", result: "failure" });
  });

  test("SP sign-ins: failures only, grouped by app and error code, missing status is unknown (not success)", () => {
    const s = spSignInsReport.summarize([
      { id: "1", appDisplayName: "App A", servicePrincipalId: "sp-a", createdDateTime: now, status: { errorCode: 0 } },
      { id: "2", appDisplayName: "App A", servicePrincipalId: "sp-a", createdDateTime: now, status: { errorCode: 7000222 } },
      { id: "3", appDisplayName: "App A", servicePrincipalId: "sp-a", createdDateTime: now, status: { errorCode: 7000222 } },
      { id: "4", appDisplayName: "App A", servicePrincipalId: "sp-a", createdDateTime: now, status: { errorCode: 50126, failureReason: "bad cred" } },
      { id: "5", appDisplayName: "App B", servicePrincipalId: "sp-b", createdDateTime: now },
    ]);
    expect(s.count).toBe(3);
    expect(s.variables.failed).toBe(3);
    expect(s.variables.unknown).toBe(1);
    expect(s.variables.distinctApps).toBe(2);
    expect(s.variables.failedApps).toBe(1);
    // Successes and rows without a status are counted, never listed.
    expect(s.rows).toHaveLength(2);
    expect(s.rows?.[0]).toMatchObject({ app: "App A", errorCode: 7000222, attempts: 2, reason: "Client secret expired" });
    expect(String(s.rows?.[0]?.recommendation)).toContain("new secret");
    // A code missing from the table falls back to Graph's own text.
    expect(s.rows?.[1]).toMatchObject({ errorCode: 50126, attempts: 1, reason: "bad cred" });
  });

  test("user risk detections: fetch joins current risky-user state by user id", async () => {
    const paths: string[] = [];
    const rows = await riskDetectionsReport.fetch(
      {
        get: async <T>(path: string) => {
          paths.push(path);
          if (path.includes("/identityProtection/riskDetections")) {
            return { value: [{ id: "1", userId: "u1", riskEventType: "maliciousIPAddress", riskLevel: "high", riskState: "atRisk", userPrincipalName: "A@X", detectedDateTime: "2026-06-17T08:00:00Z" }] as T[], latencyMs: 1 };
          }
          if (path.includes("/identityProtection/riskyUsers")) {
            return { value: [{ id: "u1", riskLevel: "none", riskState: "remediated" }, { id: "u9", riskLevel: "high", riskState: "atRisk" }] as T[], latencyMs: 1 };
          }
          return { value: [] as T[], latencyMs: 1 };
        },
      } satisfies GraphTransport,
      {},
    );
    expect(paths[0]).toContain("/identityProtection/riskDetections?$top=500&$filter=detectedDateTime ge ");
    expect(paths[0]).toContain("userId");
    expect(rows).toHaveLength(1); // u9 has no detection: no synthetic row
    expect(rows[0]).toMatchObject({ currentRiskLevel: "none", currentRiskState: "remediated" });
  });

  test("registry exports all four tier-3 reports", () => {
    expect(tier3Reports.map((r) => r.id).sort()).toEqual(
      ["custom-attr-audits", "risk-detections", "sp-risk-detections", "sp-sign-ins"],
    );
  });
});
