import { describe, test, expect } from "bun:test";
import { requireReport } from "../src/services/reports/registry";
import { isIncomplete } from "../src/plugins/yaml-reports";
import type { GraphTransport } from "../src/services/graph/client";

/**
 * Phase 3 (catalog audit IMPROVE items) behavioural regressions. Each test
 * pins one audit defect against silent regression: optional join context,
 * mandatory joins still failing, secure-score empty input, app-secret
 * unknown dates, and MFA registration excluding disabled accounts.
 */

const detections = [
  { id: "det-1", userId: "u-1", riskLevel: "high", riskState: "atRisk", riskEventType: "anomalousToken", detectedDateTime: "2026-12-08T10:00:00Z" },
  { id: "det-2", userId: "u-2", riskLevel: "low", riskState: "atRisk", riskEventType: "anomalousToken", detectedDateTime: "2026-12-08T11:00:00Z" },
  { id: "det-3", userId: "u-3", riskLevel: "medium", riskState: "atRisk", riskEventType: "leakedCredentials", detectedDateTime: "2026-12-08T12:00:00Z" },
];

describe("optional join context (risk-detections)", () => {
  test("a failed current-risk read keeps the events and marks the result incomplete", async () => {
    const report = requireReport("risk-detections");
    const tx: GraphTransport = {
      get: async (path) => {
        if (path.includes("riskDetections")) return { value: structuredClone(detections) as never[], latencyMs: 1 };
        throw new Error("current-risk read unavailable");
      },
    };
    const fetched = await report.fetch(tx, {});
    expect(fetched.length).toBe(3);
    expect(isIncomplete(fetched)).toBe(true);
    const s = report.summarize(fetched);
    // Each active event keeps its user's row: a failed read never hides a detection.
    expect(s.count).toBe(3);
    // No current-risk evidence: the derive must say unknown, never a guessed state.
    for (const row of s.rows ?? []) {
      expect(row.currentState).toBe("unknown");
      expect(String(row.recommendation)).toContain("current risk is unknown");
    }
  });

  test("a healthy current-risk read still enriches rows and is complete", async () => {
    const report = requireReport("risk-detections");
    const tx: GraphTransport = {
      get: async (path) => {
        if (path.includes("riskDetections")) return { value: structuredClone(detections) as never[], latencyMs: 1 };
        return {
          value: [
            { id: "u-1", riskState: "dismissed", riskLevel: "none" },
            { id: "u-3", riskState: "atRisk", riskLevel: "medium" },
          ] as never[],
          latencyMs: 1,
        };
      },
    };
    const fetched = await report.fetch(tx, {});
    expect(isIncomplete(fetched)).toBe(false);
    const s = report.summarize(fetched);
    const byUser = new Map((s.rows ?? []).map((r) => [String(r.userId), r]));
    // u-1 is no longer at risk: left out even though its event is still open.
    expect(byUser.has("u-1")).toBe(false);
    expect(byUser.get("u-2")?.currentState).toBe("unknown");
    expect(byUser.get("u-3")).toMatchObject({ currentState: "atRisk", currentLevel: "medium", type: "leakedCredentials" });
  });
});

describe("mandatory joins still fail the run (mfa-registration)", () => {
  test("a failed disabled-users read rejects instead of guessing scope", async () => {
    const report = requireReport("mfa-registration");
    const tx: GraphTransport = {
      get: async (path) => {
        if (path.includes("userRegistrationDetails")) {
          return { value: [{ id: "u-1", userPrincipalName: "a@contoso.example", isMfaRegistered: false }] as never[], latencyMs: 1 };
        }
        throw new Error("users read unavailable");
      },
    };
    await expect(report.fetch(tx, {})).rejects.toThrow("users read unavailable");
  });
});

describe("mfa-registration excludes disabled accounts", () => {
  test("disabled users without MFA leave both rows and denominators", async () => {
    const report = requireReport("mfa-registration");
    const regRows = [
      { id: "u-1", userPrincipalName: "enabled@contoso.example", isMfaRegistered: false, isMfaCapable: true },
      { id: "u-2", userPrincipalName: "disabled@contoso.example", isMfaRegistered: false, isMfaCapable: false },
      { id: "u-3", userPrincipalName: "registered@contoso.example", isMfaRegistered: true, isMfaCapable: true },
    ];
    const tx: GraphTransport = {
      get: async (path) => {
        if (path.includes("userRegistrationDetails")) return { value: structuredClone(regRows) as never[], latencyMs: 1 };
        return { value: [{ id: "u-2", accountEnabled: false }] as never[], latencyMs: 1 };
      },
    };
    const fetched = await report.fetch(tx, {});
    const s = report.summarize(fetched);
    expect(s.variables.totalUsers).toBe(2);
    expect((s.rows ?? []).map((r) => String(r.user))).toEqual(["enabled@contoso.example"]);
  });
});

describe("secure-score empty input is unavailable, not zero", () => {
  test("no snapshots yields unavailable scores and a zero snapshot count", async () => {
    const report = requireReport("secure-score");
    const tx: GraphTransport = { get: async () => ({ value: [] as never[], latencyMs: 1 }) };
    const fetched = await report.fetch(tx, {});
    const s = report.summarize(fetched);
    expect(s.variables.snapshots).toBe(0);
    expect(s.variables.currentScore).toBe("unavailable");
    expect(s.variables.maxScore).toBe("unavailable");
  });
});

describe("app-secrets-expiry surfaces unknown expiry dates", () => {
  test("a credential without endDateTime is listed as unknown date, not dropped", async () => {
    const report = requireReport("app-secrets-expiry");
    const apps = [
      {
        id: "app-1",
        displayName: "No-date app",
        passwordCredentials: [{ keyId: "k-1", displayName: "No expiry" }],
        keyCredentials: [],
      },
      {
        id: "app-2",
        displayName: "Expiring app",
        passwordCredentials: [{ keyId: "k-2", displayName: "Soon", endDateTime: "2026-12-20T00:00:00Z" }],
        keyCredentials: [],
      },
    ];
    const tx: GraphTransport = { get: async () => ({ value: structuredClone(apps) as never[], latencyMs: 1 }) };
    const fetched = await report.fetch(tx, {});
    const s = report.summarize(fetched);
    const states = (s.rows ?? []).map((r) => String(r.state ?? "")).sort();
    expect(s.variables.unknownDates).toBe(1);
    expect(states.some((v) => v.includes("unknown"))).toBe(true);
    expect(s.rows?.length).toBe(2);
  });
});

describe("risky principals order by severity", () => {
  test("risky-service-principals puts high risk first regardless of input order", async () => {
    const report = requireReport("risky-service-principals");
    const sps = [
      { id: "sp-low", displayName: "Low", riskLevel: "low", riskState: "atRisk", riskLastUpdatedDateTime: "2026-12-09T00:00:00Z" },
      { id: "sp-high", displayName: "High", riskLevel: "high", riskState: "confirmedCompromised", riskLastUpdatedDateTime: "2026-12-01T00:00:00Z" },
      { id: "sp-med", displayName: "Med", riskLevel: "medium", riskState: "atRisk", riskLastUpdatedDateTime: "2026-12-05T00:00:00Z" },
    ];
    const tx: GraphTransport = { get: async () => ({ value: structuredClone(sps) as never[], latencyMs: 1 }) };
    const fetched = await report.fetch(tx, {});
    const s = report.summarize(fetched);
    expect((s.rows ?? []).map((r) => String(r.servicePrincipal))).toEqual(["High", "Med", "Low"]);
  });
});
