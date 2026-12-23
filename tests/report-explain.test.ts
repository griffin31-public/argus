import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { communityPipeline, communityReportSchema, materializeFixture } from "@/plugins/community";
import { explainCondition, testCondition, type Condition } from "@/plugins/tools";
import { buildReportRuntime, explainRows, type ReportPipeline } from "@/plugins/yaml-reports";
import { buildRenderInput } from "@/services/report-engine/render-input";

const NOW = new Date("2026-12-16T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe("explainCondition", () => {
  const row = {
    displayName: "Avery",
    department: "Finance",
    accountEnabled: true,
    seats: 5,
    limit: 3,
    tags: ["vip", "remote"],
    version: "10.0.19044",
    minVersion: "10.0.19045",
    lastSignIn: daysAgo(94),
    allowed: ["Finance", "Sales"],
    manager: null,
  };

  // [test, expected result, expected reason]
  const cases: [Condition, "pass" | "fail" | "uncertain", string][] = [
    [{ field: "department", equals: "Finance" }, "pass", 'department is "Finance"'],
    [{ field: "department", equals: "Sales" }, "fail", 'department is "Finance", not "Sales"'],
    [{ field: "department", notEquals: "Sales" }, "pass", 'department is "Finance", not "Sales"'],
    [{ field: "department", in: ["Sales", "R&D"] }, "fail", 'department is "Finance", not one of "Sales", "R&D"'],
    [{ field: "department", notIn: ["Finance"] }, "fail", 'department is "Finance"'],
    [{ field: "department", inList: "allowed" }, "pass", 'department is "Finance", which is in allowed'],
    [{ field: "department", notInList: "allowed" }, "fail", 'department is "Finance", which is in allowed'],
    [{ field: "displayName", sameAs: "department" }, "fail", "displayName differs from department"],
    [{ field: "manager", isEmpty: true }, "pass", "manager is empty"],
    [{ field: "manager", notEmpty: true }, "fail", "manager is empty"],
    [{ field: "jobTitle", exists: true }, "fail", "jobTitle is missing"],
    [{ field: "version", versionBelow: "minVersion" }, "pass", 'version is "10.0.19044", below "10.0.19045"'],
    [{ field: "accountEnabled", truthy: true }, "pass", "accountEnabled is true"],
    [{ field: "accountEnabled", falsy: true }, "fail", "accountEnabled is true"],
    [{ field: "tags", contains: "vip" }, "pass", 'tags contains "vip"'],
    [{ field: "tags", notContains: "vip" }, "fail", 'tags contains "vip"'],
    [{ field: "displayName", matches: "^av" }, "pass", "displayName matches /^av/"],
    [{ field: "seats", greaterThan: 10 }, "fail", "seats is 5, not over 10"],
    [{ field: "seats", atLeast: "limit" }, "pass", "seats is 5, at least 3"],
    [{ field: "seats", lessThan: 3 }, "fail", "seats is 5, not under 3"],
    [{ field: "seats", atMost: 5 }, "pass", "seats is 5, at most 5"],
    [{ field: "lastSignIn", olderThanDays: 90 }, "pass", "lastSignIn was 94 days ago (90 or more)"],
    [{ field: "lastSignIn", withinDays: 30 }, "fail", "lastSignIn was 94 days ago (more than 30)"],
    [{ field: "lastSignIn", moreThanDays: 100 }, "fail", "lastSignIn was 94 days ago (100 or less)"],
    [{ field: "displayName", olderThanDays: 1 }, "fail", "displayName is not a date"],
    // A value the test needs is missing: uncertain, not a silent "no".
    [{ field: "createdDateTime", olderThanDays: 30 }, "uncertain", "createdDateTime is missing"],
    [{ field: "jobTitle", equals: "Analyst" }, "uncertain", "jobTitle is missing"],
    [{ field: "seats", greaterThan: "quota" }, "uncertain", "quota is missing"],
    [{ field: "officeLocation", contains: "HQ" }, "uncertain", "officeLocation is missing"],
    [{ fields: ["lastSignIn2", "created2"], olderThanDays: 30 }, "uncertain", "lastSignIn2, created2 are missing"],
    // ...unless missing is the answer, or the test says how to count it.
    [{ field: "createdDateTime", olderThanDays: 30, orMissing: true }, "pass", "createdDateTime is missing (counted as a match)"],
    [{ field: "jobTitle", notEquals: "Analyst" }, "pass", 'jobTitle is missing, not "Analyst"'],
    [{ field: "jobTitle", falsy: true }, "pass", "jobTitle is missing"],
    // Groups.
    [{ any: [{ field: "department", equals: "Sales" }, { field: "seats", atLeast: 5 }] }, "pass", "seats is 5, at least 5"],
    [{ any: [{ field: "department", equals: "Sales" }, { field: "jobTitle", equals: "x" }] }, "uncertain", "jobTitle is missing"],
    [{ any: [{ field: "department", equals: "Sales" }, { field: "seats", atLeast: 9 }] }, "fail", 'department is "Finance", not "Sales"; seats is 5, under 9'],
    [{ all: [{ field: "jobTitle", equals: "x" }, { field: "seats", atLeast: 9 }] }, "fail", "seats is 5, under 9"],
    [{ all: [{ field: "jobTitle", equals: "x" }, { field: "seats", atLeast: 1 }] }, "uncertain", "jobTitle is missing"],
  ];

  test.each(cases)("%p is %s: %s", (c, result, reason) => {
    const e = explainCondition(row, c, NOW);
    expect(e.result).toBe(result);
    expect(e.reason).toBe(reason);
    // The explanation never disagrees with the real test.
    expect(e.result === "pass").toBe(testCondition(row, c, NOW));
  });

  test("uncertain lists the missing fields", () => {
    expect(explainCondition(row, { field: "signInActivity.lastSignInDateTime", olderThanDays: 90 }, NOW).missing).toEqual([
      "signInActivity.lastSignInDateTime",
    ]);
  });
});

describe("explainRows", () => {
  const pipeline: ReportPipeline = {
    graph: { path: "/users", format: "json" },
    where: [
      { field: "accountEnabled", equals: true },
      { field: "signInActivity.lastSignInDateTime", olderThanDays: 90 },
    ],
    count: "matched",
    stats: {},
    display: { from: "matched", limit: 50 },
    columns: [{ key: "User", field: "displayName", default: "—" }],
  } as ReportPipeline;
  const rows = [
    { displayName: "Stale", accountEnabled: true, signInActivity: { lastSignInDateTime: daysAgo(120) } },
    { displayName: "Active", accountEnabled: true, signInActivity: { lastSignInDateTime: daysAgo(3) } },
    { displayName: "Disabled", accountEnabled: false },
    { displayName: "Never", accountEnabled: true },
  ];

  test("every row is included, excluded or uncertain with a reason", () => {
    const out = explainRows(pipeline, rows, { now: NOW });
    expect(out.map((r) => [r.row.displayName, r.status, r.reason])).toEqual([
      ["Stale", "included", "accountEnabled is true; signInActivity.lastSignInDateTime was 120 days ago (90 or more)"],
      ["Active", "excluded", "signInActivity.lastSignInDateTime was 3 days ago (under 90)"],
      // A clear "no" wins over a missing value.
      ["Disabled", "excluded", "accountEnabled is false, not true"],
      ["Never", "uncertain", "signInActivity.lastSignInDateTime is missing"],
    ]);
    expect(out[3].missing).toEqual(["signInActivity.lastSignInDateTime"]);
  });

  test("included matches summarize; the guard throws when they disagree", () => {
    const runtime = buildReportRuntime(pipeline, { now: () => NOW });
    const summary = runtime.summarize(rows);
    expect(summary.count).toBe(1);
    expect(explainRows(pipeline, rows, { now: NOW, summary }).filter((r) => r.status === "included")).toHaveLength(1);
    expect(() => explainRows(pipeline, rows, { now: NOW, summary: { ...summary, count: 2 } })).toThrow(
      "Row explanations disagree with the report: 1 included, but the report counts 2",
    );
  });

  test("no tests: every row is included", () => {
    const out = explainRows({ ...pipeline, where: undefined }, rows, { now: NOW });
    expect(out.every((r) => r.status === "included")).toBe(true);
  });

  test("the shipped community reports agree with their own summarize on the fixture", () => {
    for (const id of ["users-without-manager", "guests-invited-last-7-days"]) {
      const spec = communityReportSchema.parse(Bun.YAML.parse(readFileSync(join(process.cwd(), "community-reports", `${id}.yaml`), "utf8")));
      const pipe = communityPipeline(spec);
      const input = materializeFixture(spec, NOW);
      const summary = buildReportRuntime(pipe, { now: () => NOW }).summarize(input);
      const out = explainRows(pipe, input, { now: NOW, summary });
      expect(out).toHaveLength(input.length);
      expect(out.filter((r) => r.status === "included")).toHaveLength(summary.count);
    }
  });
});

describe("buildRenderInput", () => {
  const facts = {
    report: { name: "Stale accounts", category: "identity" },
    summary: { count: 4, variables: { totalRecords: 10 }, rows: [{ User: "A" }] },
    executionId: "exec-1",
    decisionReason: "4 items, over 0",
    incomplete: false,
    context: { organizationName: "Contoso", timezone: "UTC", organizationLogo: null },
  };

  test("a first run (or a test with no history) shows no trend and counts as first run", () => {
    const input = buildRenderInput({ ...facts, previousCount: null });
    expect(input).toMatchObject({
      reportName: "Stale accounts",
      organizationName: "Contoso",
      count: 4,
      executiveSummary: "4 item(s) detected. 4 items, over 0.",
      trendPercent: 0,
      trendDirection: "flat",
      isFirstRun: true,
      isAnomaly: false,
      addedCount: 0,
      removedCount: 0,
      totalCount: 1,
    });
  });

  test("the total is the number of rows, not the main number", () => {
    const row = { User: "A" };
    const total = (summary: Partial<typeof facts.summary> & { allRows?: (typeof row)[] }) =>
      buildRenderInput({ ...facts, summary: { ...facts.summary, ...summary }, previousCount: 2 }).totalCount;
    // A score of 500 with 30 rows, and one of 40 with 60 rows of which the table shows 50.
    expect(total({ count: 500, rows: Array(30).fill(row) })).toBe(30);
    expect(total({ count: 40, rows: Array(50).fill(row), allRows: Array(60).fill(row) })).toBe(60);
    // A report without rows has only its count.
    expect(total({ rows: undefined })).toBe(4);
  });

  test("a later run compares with the last count; an incomplete run shows no trend", () => {
    expect(buildRenderInput({ ...facts, previousCount: 2 })).toMatchObject({ trendPercent: 100, trendDirection: "up", isFirstRun: false });
    const incomplete = buildRenderInput({ ...facts, previousCount: 2, incomplete: true });
    expect(incomplete).toMatchObject({ trendPercent: 0, trendDirection: "flat", trendNotEvaluated: true });
    expect(incomplete.executiveSummary).toContain("Some items could not be checked this run");
  });
});
