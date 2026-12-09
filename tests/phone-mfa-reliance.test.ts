import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { getReport } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";
import { isIncomplete } from "../src/plugins/yaml-reports";

/**
 * phone-mfa-reliance: who still depends on SMS / voice MFA, judged by each method's
 * last use (not only by what is registered).
 */

const NOW = new Date("2026-12-08T09:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
beforeAll(() => setSystemTime(NOW));
afterAll(() => setSystemTime());

const PHONE = "#microsoft.graph.phoneAuthenticationMethod";
const AUTHENTICATOR = "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod";
const FIDO2 = "#microsoft.graph.fido2AuthenticationMethod";
const PASSWORD = "#microsoft.graph.passwordAuthenticationMethod";
const EMAIL = "#microsoft.graph.emailAuthenticationMethod";
const phone = (lastUsed?: string, phoneType = "mobile") => ({ "@odata.type": PHONE, phoneType, ...(lastUsed ? { lastUsedDateTime: lastUsed } : {}) });
const other = (type: string, lastUsed?: string) => ({ "@odata.type": type, ...(lastUsed ? { lastUsedDateTime: lastUsed } : {}) });

const reg = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  userPrincipalName: `${id}@contoso.example`,
  userDisplayName: id,
  userType: "member",
  isAdmin: false,
  methodsRegistered: ["mobilePhone", "microsoftAuthenticatorPush"],
  userPreferredMethodForSecondaryAuthentication: "push",
  ...extra,
});

const REGISTRATIONS = [
  reg("only-registered", { methodsRegistered: ["mobilePhone"], userPreferredMethodForSecondaryAuthentication: "sms" }),
  reg("only-in-use"),
  reg("mixed"),
  reg("mixed-admin", { isAdmin: true }),
  reg("other-in-use"),
  reg("no-recent"),
  reg("lookup-failed"),
  reg("phone-removed"),
  reg("disabled"),
  reg("no-phone", { methodsRegistered: ["microsoftAuthenticatorPush"] }),
  reg("admin-phone-only", { isAdmin: true, methodsRegistered: ["mobilePhone"] }),
  reg("guest", { userType: "guest" }),
];

const METHODS: Record<string, unknown[]> = {
  "only-registered": [phone(daysAgo(100)), other(PASSWORD, daysAgo(1)), other(EMAIL, daysAgo(1))],
  "only-in-use": [phone(daysAgo(2)), other(AUTHENTICATOR, daysAgo(400))],
  mixed: [phone(daysAgo(5)), other(AUTHENTICATOR, daysAgo(3))],
  "mixed-admin": [phone(daysAgo(10), "alternateMobile"), phone(), other(FIDO2, daysAgo(1))],
  "other-in-use": [phone(daysAgo(90)), other(AUTHENTICATOR, daysAgo(1))],
  "no-recent": [phone(), other(AUTHENTICATOR)],
  "phone-removed": [other(AUTHENTICATOR, daysAgo(1))],
  "admin-phone-only": [phone(daysAgo(1))],
};

function graph(extraMethods: Record<string, unknown[]> = {}) {
  const requests: string[] = [];
  const methods = { ...METHODS, ...extraMethods };
  const transport = {
    async get(path: string) {
      requests.push(path);
      const bare = path.split("?")[0];
      if (bare === "/reports/authenticationMethods/userRegistrationDetails") return { value: structuredClone(REGISTRATIONS), latencyMs: 0 };
      if (bare === "/users") return { value: REGISTRATIONS.map((r) => ({ id: r.id, accountEnabled: r.id !== "disabled" })), latencyMs: 0 };
      const m = /^\/users\/([^/]+)\/authentication\/methods$/.exec(bare);
      if (m && methods[m[1]]) return { value: structuredClone(methods[m[1]]), latencyMs: 0 };
      throw Object.assign(new Error(`Request failed for ${bare}`), { graphStatus: 403 });
    },
  } as unknown as GraphTransport;
  return { transport, requests };
}

async function run(params: Record<string, unknown> = {}, extraMethods?: Record<string, unknown[]>) {
  const report = getReport("phone-mfa-reliance");
  if (!report) throw new Error("phone-mfa-reliance is not registered");
  const { transport, requests } = graph(extraMethods);
  const rows = await report.fetch(transport, params);
  return { summary: report.summarize(rows), requests, report, rows };
}

describe("phone-mfa-reliance", () => {
  test("reads methods only for enabled members with a registered phone", async () => {
    const { requests } = await run();
    const methodReads = requests.filter((p) => p.endsWith("/authentication/methods")).sort();
    expect(methodReads).toEqual(
      ["admin-phone-only", "lookup-failed", "mixed", "mixed-admin", "no-recent", "only-in-use", "only-registered", "other-in-use", "phone-removed"].map((id) => `/users/${id}/authentication/methods`).sort(),
    );
  });

  test("classifies every phone user by last use and flags who depends on the phone", async () => {
    const { summary } = await run();
    const byUser = Object.fromEntries((summary.rows ?? []).map((r) => [r.user, r]));
    // Flagged: phone is the only method, phone is the only method seen in use, or an admin still uses it.
    // Users whose methods could not be read are listed as "Not checked" but never counted as flagged.
    expect(Object.keys(byUser).sort()).toEqual(["admin-phone-only@contoso.example", "lookup-failed@contoso.example", "mixed-admin@contoso.example", "only-in-use@contoso.example", "only-registered@contoso.example"]);
    expect(byUser["lookup-failed@contoso.example"]).toMatchObject({ status: "Not checked", recommendation: "Not checked: Request failed for /users/lookup-failed/authentication/methods 403" });
    // Every admin row, whatever its status, starts with the emergency-access guardrail.
    for (const u of ["admin-phone-only@contoso.example", "mixed-admin@contoso.example"]) expect(String(byUser[u].recommendation)).toStartWith("Emergency-access accounts: review with their owner");
    expect(byUser["admin-phone-only@contoso.example"]).toMatchObject({ status: "Phone only registered", admin: "yes" });
    expect(byUser["only-registered@contoso.example"]).toMatchObject({ status: "Phone only registered", otherMethods: "—", defaultMethod: "sms" });
    expect(byUser["only-in-use@contoso.example"]).toMatchObject({ status: "Only phone use observed", otherMethods: "microsoftAuthenticator", undatedMethods: "—", window: "60 days" });
    expect(byUser["mixed-admin@contoso.example"]).toMatchObject({ status: "Admin uses phone", admin: "yes", phoneMethods: "alternateMobile, mobile", otherMethods: "fido2", undatedMethods: "phone" });
    expect(summary.variables).toMatchObject({
      phoneUsers: 7,
      atRisk: 4,
      phoneOnlyRegistered: 2,
      phoneOnlyInUse: 1,
      adminsUsingPhone: 2,
      mixedUse: 2,
      otherMethodInUse: 1,
      noRecentUse: 1,
      notChecked: 1,
      thresholdDays: 60,
    });
    expect(summary.count).toBe(4);
  });

  test("the inactivity window is a job setting", async () => {
    // At 4 days the phone used 5 and 10 days ago no longer counts: both mixed users move to other-in-use.
    const { summary } = await run({ inactiveDays: 4 });
    expect(summary.variables).toMatchObject({ thresholdDays: 4, mixedUse: 0, otherMethodInUse: 3 });
  });

  test("a user whose methods could not be read is not checked, never clean", async () => {
    const { summary, rows } = await run();
    expect(summary.variables?.notChecked).toBe(1);
    // Checked counts only users whose methods were read (the failed one is "not checked").
    expect(summary.variables?.phoneUsers).toBe(7);
    // The run could not check everyone, so row history must not compare it.
    expect(isIncomplete(rows)).toBe(true);
    const { summary: allFailed } = await run({}, Object.fromEntries(Object.keys(METHODS).map((k) => [k, undefined as unknown as unknown[]])));
    expect(allFailed.variables).toMatchObject({ atRisk: 0, notChecked: 9 });
    expect(allFailed.count).toBe(0);
    expect(allFailed.rows?.every((r) => r.status === "Not checked")).toBe(true);
  });

  test("a list cut at Graph's page limit marks the run incomplete", async () => {
    const report = getReport("phone-mfa-reliance")!;
    const transport = {
      async get(path: string) {
        const bare = path.split("?")[0];
        if (bare.endsWith("userRegistrationDetails")) return { value: [reg("cut")], latencyMs: 0, truncated: true };
        if (bare === "/users") return { value: [], latencyMs: 0 };
        return { value: [phone(daysAgo(200)), other(AUTHENTICATOR, daysAgo(1))], latencyMs: 0 };
      },
    } as unknown as GraphTransport;
    const rows = await report.fetch(transport, {});
    expect(isIncomplete(rows)).toBe(true);
    expect(report.summarize(rows).count).toBe(0);
  });

  test("users that could not be checked stay in the 50-row table however many users are flagged", async () => {
    const report = getReport("phone-mfa-reliance")!;
    const regs = [...Array.from({ length: 50 }, (_, i) => reg(`flagged-${i}`, { methodsRegistered: ["mobilePhone"] })), reg("unreadable")];
    const transport = {
      async get(path: string) {
        const bare = path.split("?")[0];
        if (bare.endsWith("userRegistrationDetails")) return { value: regs, latencyMs: 0 };
        if (bare === "/users") return { value: [], latencyMs: 0 };
        if (bare.includes("/unreadable/")) throw Object.assign(new Error("Forbidden"), { graphStatus: 403 });
        return { value: [phone(daysAgo(1))], latencyMs: 0 };
      },
    } as unknown as GraphTransport;
    const s = report.summarize(await report.fetch(transport, {}));
    expect(s.variables).toMatchObject({ atRisk: 50, notChecked: 1 });
    expect(s.rows).toHaveLength(50);
    expect(s.rows?.[0]).toMatchObject({ user: "unreadable@contoso.example", status: "Not checked" });
  });
});
