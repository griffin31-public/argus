import { expect, test, describe } from "bun:test";
import { requireReport } from "../src/services/reports/registry";

const provisioningSummaryReport = requireReport("provisioning-summary");
const riskyServicePrincipalsReport = requireReport("risky-service-principals");
const secureScoreReport = requireReport("secure-score");

describe("catalog-new (Tier-1 JSON reports)", () => {
  test("secure-score summarizes current/max, trend, categories, and control recommendations", () => {
    const s = secureScoreReport.summarize([
      {
        id: "1",
        createdDateTime: "2026-06-17T00:00:00Z",
        snapshotAge: 1, // derived by fetch(); summarize() gets fetched rows
        currentScore: 60,
        maxScore: 100,
        activeUserCount: 12,
        licensedUserCount: 10,
        enabledServices: ["HasExchange"],
        averageComparativeScores: [{ basis: "AllTenants", averageScore: 45 }],
        controlScores: [
          { controlCategory: "Identity", controlName: "MFA", score: 8, implementationStatus: "MFA is enabled.", scoreInPercentage: 100 },
          { controlCategory: "Data", controlName: "DLP", score: 0, implementationStatus: "<p>DLP is not configured&nbsp;</p>", scoreInPercentage: 0 },
        ],
      },
      { id: "2", createdDateTime: "2026-06-16T00:00:00Z", snapshotAge: 2, currentScore: 55, maxScore: 100 },
    ]);
    expect(s.count).toBe(60);
    expect(s.variables.pctOfMax).toBe(60);
    expect(s.variables.previousScore).toBe(55);
    expect(s.variables.scoreDelta).toBe(5);
    expect(s.variables.scoreTrend).toBe("up");
    expect(s.variables.peerAvg).toBe(45);
    expect(s.variables.identityControls).toBe(8);
    expect(s.variables.dataControls).toBe(0);
    expect(s.variables.activeUsers).toBe(12);
    expect(s.variables.enabledServices).toBe("HasExchange");
    // Only documented control fields: no implementation status or advice inferred from points.
    expect(s.rows?.[0]).toMatchObject({ category: "Data", control: "DLP", score: 0 });
    expect(s.rows?.[0]).not.toHaveProperty("recommendation");
  });

  test("secure-score tolerates empty result", () => {
    const s = secureScoreReport.summarize([]);
    expect(s.count).toBe(0);
    expect(s.variables.pctOfMax).toBe(0);
  });

  test("secure-score fetches seven daily snapshots", async () => {
    let path = "";
    await secureScoreReport.fetch({ get: async (p: string) => { path = p; return { value: [], latencyMs: 1 }; } }, {});
    expect(path).toBe("/security/secureScores?$top=7");
  });

  test("provisioning-summary counts failures and skips", () => {
    const s = provisioningSummaryReport.summarize([
      { id: "1", provisioningAction: "create", provisioningStatusInfo: { status: "failure" }, targetIdentity: { displayName: "u1" } },
      { id: "2", provisioningAction: "update", provisioningStatusInfo: { status: "success" } },
      { id: "3", provisioningAction: "create", provisioningStatusInfo: { status: "skipped" } },
    ]);
    expect(s.count).toBe(2); // failures and skips are both listed
    expect(s.variables.totalEvents).toBe(3);
    expect(s.variables.skipped).toBe(1);
    expect(s.rows?.[0]?.target).toBe("u1");
  });

  test("risky-service-principals flags atRisk + compromised apps, counted once however many detections", () => {
    // Rows as fetch() builds them: one per detection, joined with the app's current risk.
    const s = riskyServicePrincipalsReport.summarize([
      { spId: "1", spName: "app1", currentLevel: "high", currentState: "atRisk", detection: "leakedCredentials", detected: "2026-06-17T00:00:00Z" },
      { spId: "1", spName: "app1", currentLevel: "high", currentState: "atRisk", detection: "suspiciousSignins", detected: "2026-06-16T00:00:00Z" },
      { spId: "2", spName: "app2", currentLevel: "high", currentState: "confirmedCompromised" },
      { spId: "3", spName: "app3", currentLevel: "low", currentState: "remediated", detection: "leakedCredentials" },
    ]);
    expect(s.count).toBe(2);
    expect(s.variables.highRisk).toBe(2);
    expect(s.variables.compromised).toBe(1);
    expect(s.rows).toHaveLength(3);
  });
});
