import { test, expect, describe } from "bun:test";
import { requireReport } from "../src/services/reports/registry";

const signInAnomaliesReport = requireReport("sign-in-anomalies");
type SignIn = Record<string, unknown>;

describe("sign-in-anomalies summarize", () => {
  const rows: SignIn[] = [
    { id: "1", userPrincipalName: "a@x", appDisplayName: "My App", appId: "app-1", ipAddress: "1.1.1.1", status: { errorCode: 65001, failureReason: "consent {identifier}" }, location: { countryOrRegion: "US" }, createdDateTime: "2026-06-16T05:40:00Z" },
    { id: "2", userPrincipalName: "a@x", appDisplayName: "My App", appId: "app-1", ipAddress: "1.1.1.1", status: { errorCode: 65001 }, createdDateTime: "2026-06-16T06:00:00Z" },
    { id: "3", userPrincipalName: "b@x", status: { errorCode: 0 }, createdDateTime: "2026-06-16T07:00:00Z" }, // success — not an anomaly
    { id: "4", userPrincipalName: "c@x", status: { errorCode: 99999, failureReason: "weird {token} thing" }, createdDateTime: "2026-06-16T08:00:00Z" },
  ];

  test("counts failures only and excludes successful sign-ins", () => {
    expect(signInAnomaliesReport.summarize(rows).count).toBe(3); // two 65001 + one 99999; success dropped
  });

  test("aggregates by user+error+app with attempt count, app label, status, date", () => {
    const r0 = signInAnomaliesReport.summarize(rows).rows?.[0];
    expect(r0).toMatchObject({ user: "a@x", app: "My App (app-1)", status: "Failed", attempts: 2 });
    expect(String(r0?.date)).toContain("2026-06-16"); // most-recent attempt in the group
  });

  test("decodes known error codes + recommendation, and never emits placeholder garble", () => {
    const out = signInAnomaliesReport.summarize(rows).rows ?? [];
    const consent = out.find((r) => r.user === "a@x");
    expect(consent?.reason).toBe("Consent is required");
    expect(String(consent?.recommendation)).toContain("consent");
    // Unmapped code whose raw reason has a placeholder → clean code reference, not garble.
    const weird = out.find((r) => r.user === "c@x");
    expect(weird?.reason).toBe("Sign-in failed (error 99999)");
  });
});

describe("sign-in-anomalies legacy clients", () => {
  const rows: SignIn[] = [
    { id: "1", userPrincipalName: "a@x", appDisplayName: "Exchange", appId: "exo", clientAppUsed: "IMAP4", status: { errorCode: 0 }, createdDateTime: "2026-06-16T05:00:00Z" },
    { id: "2", userPrincipalName: "a@x", appDisplayName: "Exchange", appId: "exo", clientAppUsed: "IMAP4", status: { errorCode: 0 }, createdDateTime: "2026-06-16T07:00:00Z" },
    { id: "3", userPrincipalName: "a@x", appDisplayName: "Exchange", appId: "exo", clientAppUsed: "Authenticated SMTP", status: { errorCode: 0 }, createdDateTime: "2026-06-16T06:00:00Z" },
    { id: "4", userPrincipalName: "b@x", appDisplayName: "Exchange", appId: "exo", clientAppUsed: "POP3", status: { errorCode: 50126 }, createdDateTime: "2026-06-16T08:00:00Z" },
    { id: "5", userPrincipalName: "c@x", appDisplayName: "Teams", clientAppUsed: "Browser", status: { errorCode: 0 }, createdDateTime: "2026-06-16T09:00:00Z" },
  ];

  test("lists legacy sign-ins per user and protocol with the block-legacy fix", () => {
    const s = signInAnomaliesReport.summarize(rows);
    // The main number is still failed sign-ins only.
    expect(s.count).toBe(1);
    expect(s.variables.failedSignIns).toBe(1);
    expect(s.variables.legacyAuthSignIns).toBe(4);
    expect(s.variables.usersWithFailures).toBe("b@x");
    const legacy = (s.rows ?? []).filter((r) => r.status === "Legacy client");
    expect(legacy.map((r) => [r.user, r.protocol, r.attempts])).toEqual([
      ["a@x", "imap4", 2],
      ["a@x", "authenticated smtp", 1],
    ]);
    for (const r of legacy) expect(r.recommendation).toBe("Block legacy authentication with a Conditional Access policy.");
    expect(String(legacy[0].date)).toContain("2026-06-16 07:00");
    // Same user and app, two protocols: two row keys.
    const keys = legacy.map((r) => signInAnomaliesReport.rowKey!(r));
    expect(new Set(keys).size).toBe(2);
  });

  test("a failed legacy sign-in stays a failure row, keeps its key and adds the legacy fix", () => {
    const failed = (signInAnomaliesReport.summarize(rows).rows ?? []).find((r) => r.user === "b@x");
    expect(failed).toMatchObject({ status: "Failed", errorCode: 50126, client: "pop3", reason: "Wrong username or password" });
    expect(failed?.protocol).toBeUndefined();
    expect(String(failed?.recommendation)).toEndWith("Also block legacy authentication with a Conditional Access policy.");
    expect(signInAnomaliesReport.rowKey!(failed!)).toBe("b@x|Exchange (exo)|50126");
  });
});
