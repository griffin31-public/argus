import { describe, test, expect } from "bun:test";
import { listReports, getReport } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";
import { requireReport } from "../src/services/reports/registry";

const appSecretsExpiryReport = requireReport("app-secrets-expiry");
const licenseUtilizationReport = requireReport("license-utilization");
const mfaRegistrationReport = requireReport("mfa-registration");
const riskyUsersReport = requireReport("risky-users");

const tx = (rows: unknown[]): GraphTransport => ({ get: async () => ({ value: rows as never[], latencyMs: 1 }) });

describe("registry", () => {
  test("registers the full catalog", () => {
    expect(listReports().filter((r) => r.source === "builtin").length).toBe(28);
    expect(getReport("risky-users")).toBeDefined();
    expect(getReport("nope")).toBeUndefined();
  });
});

describe("risky-users", () => {
  test("counts at-risk, flags high", async () => {
    const rows = await riskyUsersReport.fetch(
      tx([
        { id: "1", userPrincipalName: "a@x", riskLevel: "high", riskState: "atRisk" },
        { id: "2", userPrincipalName: "b@x", riskLevel: "low", riskState: "remediated" },
      ]),
      {},
    );
    const s = riskyUsersReport.summarize(rows);
    expect(s.count).toBe(1); // only non-remediated
    expect(s.variables.highRisk).toBe(1);
  });
});

describe("mfa-registration", () => {
  test("counts unregistered + percent", () => {
    const s = mfaRegistrationReport.summarize([
      { userPrincipalName: "a@x", isMfaRegistered: true },
      { userPrincipalName: "b@x", isMfaRegistered: false },
      { userPrincipalName: "c@x", isMfaRegistered: false },
    ]);
    expect(s.count).toBe(2);
    expect(s.variables.registeredPercent).toBe(33);
  });

  test("lists admins without MFA first, with a status and a fix per row", () => {
    const s = mfaRegistrationReport.summarize([
      { userPrincipalName: "a@x", isAdmin: false, isMfaRegistered: false },
      { userPrincipalName: "b@x", isAdmin: true, isMfaRegistered: true },
      { userPrincipalName: "c@x", isAdmin: true, isMfaRegistered: false },
      { userPrincipalName: "d@x", isMfaRegistered: false },
    ]);
    // Admins don't change what counts as registered.
    expect(s.count).toBe(3);
    expect(s.variables.registeredPercent).toBe(25);
    expect(s.variables.adminsNotRegistered).toBe(1);
    const rows = s.rows ?? [];
    expect(rows.map((r) => r.user)).toEqual(["c@x", "a@x", "d@x"]);
    expect(rows[0]).toMatchObject({ status: "Admin not registered", admin: "yes" });
    expect(String(rows[0].recommendation)).toStartWith("Urgent: register Microsoft Authenticator or a passkey");
    expect(rows[1]).toMatchObject({ status: "Not registered", admin: "no", recommendation: "Register Microsoft Authenticator or a passkey and confirm it works." });
    expect(rows[2]).toMatchObject({ status: "Not registered", admin: "unknown" });
  });
});

describe("license-utilization", () => {
  test("computes available + overprovisioned", () => {
    const s = licenseUtilizationReport.summarize([
      { skuPartNumber: "E3", appliesTo: "User", capabilityStatus: "Enabled", prepaidUnits: { enabled: 100 }, consumedUnits: 80 },
      { skuPartNumber: "E5", appliesTo: "User", capabilityStatus: "Enabled", prepaidUnits: { enabled: 10 }, consumedUnits: 12 },
    ]);
    expect(s.variables.totalEnabled).toBe(110);
    // Headroom per SKU, not netted: E5's shortage doesn't eat E3's free seats.
    expect(s.variables.available).toBe(20);
    expect(s.variables.overageSeats).toBe(2);
    expect(s.count).toBe(1); // E5 over-assigned
  });
});

describe("app-secrets-expiry", () => {
  test("buckets credentials by expiry window", () => {
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const later = new Date(Date.now() + 200 * 86_400_000).toISOString();
    const s = appSecretsExpiryReport.summarize([
      { displayName: "App1", appId: "a", passwordCredentials: [{ displayName: "s1", endDateTime: soon }] },
      { displayName: "App2", appId: "b", keyCredentials: [{ displayName: "cert", endDateTime: later }] },
    ]);
    expect(s.count).toBe(1); // only the one within 90d
    expect(s.variables.expiringWithin30).toBe(1);
  });
});
