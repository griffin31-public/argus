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

  test("an app with no active owner gets its own row; unreadable owner state is never called unowned", async () => {
    const report = requireReport("app-secrets-expiry");
    const apps = [
      // Every owner disabled.
      { id: "app-1", displayName: "Orphan", passwordCredentials: [], keyCredentials: [], owners: [{ id: "u-1", userPrincipalName: "gone@x", accountEnabled: false }] },
      // An owner without its enabled state (limited information without User.Read.All).
      { id: "app-2", displayName: "Unknown", owners: [{ id: "u-2" }] },
      // One enabled owner among disabled ones: fine.
      { id: "app-3", displayName: "Owned", owners: [{ id: "u-3", accountEnabled: false }, { id: "sp-3", displayName: "Bot", accountEnabled: true }] },
      // Owners not returned at all: not reported.
      { id: "app-4", displayName: "NotExpanded" },
    ];
    const tx: GraphTransport = { get: async () => ({ value: structuredClone(apps) as never[], latencyMs: 1 }) };
    const s = report.summarize(await report.fetch(tx, {}));
    expect(s.variables.appsWithoutActiveOwner).toBe(1);
    expect(s.variables.appsWithUnknownOwnerState).toBe(1);
    expect((s.rows ?? []).map((r) => [r.app, r.state, r.owners])).toEqual([
      ["Orphan", "no active owner", "gone@x (disabled)"],
      ["Unknown", "owner state unknown", "u-2 (state unknown)"],
    ]);
    expect(String(s.rows?.[0]?.fix)).toStartWith("Assign an active owner");
  });
});

describe("risky principals order by severity", () => {
  test("risky-service-principals puts compromised, then high risk first, and reads each app's owners once", async () => {
    const report = requireReport("risky-service-principals");
    const sps = [
      { id: "sp-low", displayName: "Low", riskLevel: "low", riskState: "atRisk", riskLastUpdatedDateTime: "2026-12-09T00:00:00Z" },
      { id: "sp-high", displayName: "High", riskLevel: "high", riskState: "confirmedCompromised", riskLastUpdatedDateTime: "2026-12-01T00:00:00Z" },
      { id: "sp-med", displayName: "Med", riskLevel: "medium", riskState: "atRisk", riskLastUpdatedDateTime: "2026-12-05T00:00:00Z" },
      { id: "sp-ok", displayName: "Fine", riskLevel: "none", riskState: "dismissed" },
    ];
    const detections = [
      { id: "d-1", riskEventType: "suspiciousSignins", servicePrincipalId: "sp-med", detectedDateTime: "2026-12-04T00:00:00Z" },
      { id: "d-2", riskEventType: "suspiciousSignins", servicePrincipalId: "sp-med", detectedDateTime: "2026-12-05T00:00:00Z" },
      { id: "d-3", riskEventType: "leakedCredentials", servicePrincipalId: "sp-ok", detectedDateTime: "2026-12-05T00:00:00Z" },
    ];
    const paths: string[] = [];
    const tx: GraphTransport = {
      get: async <T>(path: string) => {
        paths.push(path);
        if (path.startsWith("/identityProtection/riskyServicePrincipals")) return { value: structuredClone(sps) as T[], latencyMs: 1 };
        if (path.startsWith("/identityProtection/servicePrincipalRiskDetections")) return { value: structuredClone(detections) as T[], latencyMs: 1 };
        if (path === "/servicePrincipals/sp-med/owners") return { value: [{ id: "u-1", userPrincipalName: "owner@contoso.example", accountEnabled: true }] as T[], latencyMs: 1 };
        return { value: [] as T[], latencyMs: 1 };
      },
    };
    const fetched = await report.fetch(tx, {});
    const s = report.summarize(fetched);
    expect((s.rows ?? []).map((r) => String(r.servicePrincipal))).toEqual(["High", "Med", "Low"]);
    expect(s.rows?.[1]).toMatchObject({ detection: "suspiciousSignins", detections: 2, owners: "owner@contoso.example" });
    expect(String(s.rows?.[1]?.fix)).toContain("sign-ins");
    expect(s.rows?.[2]).toMatchObject({ detection: "none in the last 90 days", detections: 0, owners: "none" });
    expect(String(s.rows?.[0]?.fix)).toStartWith("Confirmed compromised");
    // Owners are read once per app at risk, never for apps that are not.
    expect(paths.filter((p) => p.endsWith("/owners")).sort()).toEqual(["/servicePrincipals/sp-high/owners", "/servicePrincipals/sp-low/owners", "/servicePrincipals/sp-med/owners"]);
  });
});
