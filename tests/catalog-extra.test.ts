import { describe, test, expect } from "bun:test";
import { listReports } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";
import { requireReport } from "../src/services/reports/registry";

const auditLogSummaryReport = requireReport("audit-log-summary");
const conditionalAccessFailuresReport = requireReport("conditional-access-failures");
const deviceComplianceReport = requireReport("device-compliance");
const dlpAlertsReport = requireReport("dlp-alerts");
const dormantLicensedUsersReport = requireReport("dormant-licensed-users");
const inactiveGuestUsersReport = requireReport("inactive-guest-users");
const manualGraphQueryReport = requireReport("manual-graph-query");
const securityAlertsDigestReport = requireReport("security-alerts-digest");

const tx = (rows: unknown[]): GraphTransport => ({ get: async () => ({ value: rows as never[], latencyMs: 1 }) });
const old = new Date(Date.now() - 200 * 86_400_000).toISOString();

describe("full catalog", () => {
  test("registers all 28 reports", () => {
    expect(listReports().filter((r) => r.source === "builtin").length).toBe(28);
  });
});

test("inactive-guest-users flags 90d+ inactive", () => {
  const s = inactiveGuestUsersReport.summarize([
    { id: "1", userPrincipalName: "g1@x", signInActivity: { lastSuccessfulSignInDateTime: old, lastSignInDateTime: old } },
    { id: "2", userPrincipalName: "g2@x", signInActivity: { lastSuccessfulSignInDateTime: new Date().toISOString() } },
    { id: "3", userPrincipalName: "g3@x" },
  ]);
  // Successful sign-ins only; no data is listed as unknown, not counted as stale.
  expect(s.count).toBe(1);
  expect(s.variables.unknownActivity).toBe(1);
  expect(s.rows?.map((r) => r.activity)).toEqual(["stale", "unknown"]);
});

test("license-reclamation: disabled/never/dormant get reclaim recommendations", async () => {
  const txPath = (users: unknown[], skus: unknown[]): GraphTransport => ({
    get: async (path: string) => ({ value: (path.includes("subscribedSkus") ? skus : users) as never[], latencyMs: 1 }),
  });
  const rows = await dormantLicensedUsersReport.fetch(
    txPath(
      [
        { id: "1", displayName: "Disabled", userPrincipalName: "d@x", accountEnabled: false, assignedLicenses: [{ skuId: "s1" }], signInActivity: { lastSuccessfulSignInDateTime: new Date().toISOString() } },
        { id: "2", displayName: "Active", userPrincipalName: "a@x", accountEnabled: true, assignedLicenses: [{ skuId: "s1" }], signInActivity: { lastSuccessfulSignInDateTime: new Date().toISOString() } },
        { id: "3", displayName: "Never", userPrincipalName: "n@x", accountEnabled: true, assignedLicenses: [{ skuId: "s2" }] },
        { id: "4", displayName: "Stale", userPrincipalName: "st@x", accountEnabled: true, assignedLicenses: [{ skuId: "s1" }], signInActivity: { lastSuccessfulSignInDateTime: old } },
        { id: "5", displayName: "Unlicensed", userPrincipalName: "u@x", accountEnabled: true, assignedLicenses: [] },
      ],
      [{ skuId: "s1", skuPartNumber: "E5" }, { skuId: "s2", skuPartNumber: "E3" }],
    ),
    { dormantDays: 30 },
  );
  const s = dormantLicensedUsersReport.summarize(rows);
  expect(s.variables.licensedUsers).toBe(4); // unlicensed excluded
  expect(s.count).toBe(3); // disabled + unknown + dormant (active kept)
  expect(s.variables.disabledLicensed).toBe(1);
  expect(s.variables.dormantLicensed).toBe(1);
  expect(s.variables.unknownActivity).toBe(1); // no sign-in data is unknown, not "never"
  // Review, never "remove": a licence can back a retention hold.
  expect(s.rows?.find((r) => r.user === "Disabled")?.recommendation).toContain("Review");
  expect(s.rows?.find((r) => r.user === "Disabled")?.licenses).toBe("E5");
});

test("security-alerts-digest counts active + severity", () => {
  const s = securityAlertsDigestReport.summarize([
    { id: "1", severity: "high", status: "new" },
    { id: "2", severity: "medium", status: "resolved" },
  ]);
  expect(s.count).toBe(1); // active
  expect(s.variables.high).toBe(1);
});

test("dlp-alerts counts distinct Purview DLP alerts only", () => {
  const s = dlpAlertsReport.summarize([
    { id: "1", severity: "high", serviceSource: "dataLossPrevention" },
    { id: "1", severity: "high", serviceSource: "dataLossPrevention" },
    { id: "2", severity: "high", serviceSource: "microsoftDefenderForEndpoint" },
  ]);
  expect(s.count).toBe(1);
  expect(s.variables.high).toBe(1);
});

test("conditional-access-failures shows users, apps, policies, reason, and remediation", () => {
  const s = conditionalAccessFailuresReport.summarize([
    { id: "1", userId: "u1", userPrincipalName: "a@x", appId: "app1", appDisplayName: "App1", conditionalAccessStatus: "failure", status: { failureReason: "Multi-factor authentication required" }, appliedConditionalAccessPolicies: [{ displayName: "Require MFA", result: "failure" }, { displayName: "Block legacy auth", result: "success" }] },
    { id: "2", userId: "u1", userPrincipalName: "a@x", appId: "app2", appDisplayName: "App2", conditionalAccessStatus: "failure", appliedConditionalAccessPolicies: [{ displayName: "Require compliant device", result: "failure" }] },
    { id: "3", userId: "u2", userPrincipalName: "b@x", appId: "app2", conditionalAccessStatus: "success", appliedConditionalAccessPolicies: [{ displayName: "Require MFA", result: "success" }] },
  ]);
  expect(s.count).toBe(2);
  expect(s.variables.affectedUsers).toBe(1);
  expect(s.variables.affectedApps).toBe(2);
  // Only the failed policy is attributed, never the ones that passed.
  expect(s.variables.policies).toContain("Require MFA: 1");
  expect(String(s.variables.policies)).not.toContain("Block legacy auth");
  const byPolicy = (policy: string) => s.rows?.find((r) => r.policy === policy);
  expect(byPolicy("Require MFA")).toMatchObject({ user: "a@x", reason: "Multi-factor authentication required", attempts: 1, recommendation: "Complete MFA registration/enrollment or review the MFA Conditional Access policy." });
  expect(byPolicy("Require compliant device")).toMatchObject({ user: "a@x", reason: "Conditional Access failure (details unavailable)", attempts: 1 });
});

test("conditional-access-failures groups repeat failures by user, policy and reason", () => {
  const fail = (id: string, user: string, at: string, reason: string, policy = "Require MFA") => ({
    id,
    userId: user,
    userPrincipalName: `${user}@x`,
    createdDateTime: at,
    conditionalAccessStatus: "failure",
    status: { failureReason: reason },
    appliedConditionalAccessPolicies: [{ displayName: policy, result: "failure" }],
  });
  const s = conditionalAccessFailuresReport.summarize([
    fail("1", "a", "2026-06-10T08:00:00Z", "MFA required"),
    fail("2", "a", "2026-06-12T08:00:00Z", "MFA required"),
    fail("3", "a", "2026-06-11T08:00:00Z", "MFA required"),
    fail("4", "a", "2026-06-11T09:00:00Z", "Device is not compliant"),
    fail("5", "b", "2026-06-09T08:00:00Z", "MFA required"),
  ]);
  // Every failed sign-in still counts; the table has one row per user + policy + reason.
  expect(s.count).toBe(5);
  expect(s.rows).toHaveLength(3);
  expect(s.rows?.[0]).toMatchObject({ user: "a@x", policy: "Require MFA", reason: "MFA required", attempts: 3, lastSeen: "2026-06-12 08:00:00Z" });
  const keys = (s.rows ?? []).map((r) => conditionalAccessFailuresReport.rowKey!(r));
  expect(new Set(keys).size).toBe(3);
});

test("conditional-access-failures fetches last-week failures with policy detail", async () => {
  let path = "";
  const rows = await conditionalAccessFailuresReport.fetch(
    {
      get: async <T>(p: string) => {
        path = p;
        return { value: [] as T[], latencyMs: 1 };
      },
    } satisfies GraphTransport,
    {},
  );
  expect(path).toContain("/auditLogs/signIns?$filter=createdDateTime ge ");
  expect(path).toContain("and conditionalAccessStatus eq 'failure'&$top=999");
  // No $select: sign-in logs don't document it for appliedConditionalAccessPolicies.
  expect(path).not.toContain("$select");
  expect(rows).toEqual([]);
});

test("device-compliance counts noncompliant", () => {
  const s = deviceComplianceReport.summarize([
    { id: "1", complianceState: "noncompliant", operatingSystem: "Windows" },
    { id: "2", complianceState: "compliant", operatingSystem: "iOS" },
  ]);
  expect(s.count).toBe(1);
  expect(s.variables.compliant).toBe(1);
});

test("audit-log-summary lists only high-risk changes and counts the rest", () => {
  const s = auditLogSummaryReport.summarize([
    { id: "1", activityDisplayName: "Update user", category: "UserManagement", result: "success" },
    { id: "2", activityDisplayName: "Add member to role", category: "RoleManagement", result: "failure" },
  ]);
  expect(s.count).toBe(1);
  expect(s.variables.totalEvents).toBe(2);
  expect(s.variables.failures).toBe(1);
  expect(s.rows?.[0]).toMatchObject({ id: "2", area: "Role assignment" });
  expect(String(s.rows?.[0]?.whatToCheck)).toContain("approved");
});

describe("manual-graph-query", () => {
  test("builds path from params and counts rows", async () => {
    let path = "";
    const transport: GraphTransport = {
      get: async (p: string) => {
        path = p;
        return { value: [{ id: "1", displayName: "x" }] as never[], latencyMs: 1 };
      },
    };
    const rows = await manualGraphQueryReport.fetch(transport, { endpoint: "/groups", select: "id,displayName" });
    expect(path).toBe("/groups?$select=id,displayName");
    const s = manualGraphQueryReport.summarize(rows);
    expect(s.count).toBe(1);
  });

  test("throws without endpoint", async () => {
    await expect(manualGraphQueryReport.fetch(tx([]), {})).rejects.toThrow();
  });
});
