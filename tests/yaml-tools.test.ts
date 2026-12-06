import { describe, expect, test } from "bun:test";
import {
  buildGraphPath,
  buildRow,
  coalesce,
  columnSchema,
  computeStats,
  conditionSchema,
  getField,
  graphQuerySchema,
  matchesAll,
  renderTemplate,
  resolveDateTokens,
  statSchema,
  testCondition,
} from "../src/plugins/tools";

/** Unit tests for the shared tools that YAML reports wire together. */

const NOW = new Date("2026-06-15T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const cond = (c: unknown) => conditionSchema.parse(c);
const col = (c: unknown) => columnSchema.parse(c);
const stats = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, statSchema.parse(v)]));

describe("fields", () => {
  const row = { a: { b: 1 }, list: [{ n: "" }, { n: "x" }, { n: "y" }], empty: "" };

  test("nested, array and output-column paths", () => {
    expect(getField(row, "a.b")).toBe(1);
    expect(getField(row, "a.missing.deeper")).toBeUndefined();
    expect(getField(row, "list[].n")).toEqual(["", "x", "y"]);
    expect(getField(row, "nope[].n")).toBeUndefined();
    expect(getField(row, "@col", { out: { col: "v" } })).toBe("v");
  });

  test("coalesce skips empty values and empty array items", () => {
    expect(coalesce(row, ["empty", "a.b"])).toBe(1);
    expect(coalesce(row, ["list[].n"])).toBe("x");
    expect(coalesce(row, ["empty", "missing"])).toBeUndefined();
  });
});

describe("templates", () => {
  test("fields, fallbacks and optional parts", () => {
    expect(renderTemplate("{{a}}-{{b|none}}", { a: 1 })).toBe("1-none");
    expect(renderTemplate("{{a}}[[ ({{b}})]]", { a: "x" })).toBe("x");
    expect(renderTemplate("{{a}}[[ ({{b}})]]", { a: "x", b: "y" })).toBe("x (y)");
    expect(renderTemplate("{{a}}[[ ({{b}})]]", { a: "x", b: "" })).toBe("x");
    expect(renderTemplate("{{o}}", { o: { k: 1 } })).toBe('{"k":1}');
  });
});

describe("conditions", () => {
  const row = { s: "Active", n: 0, tags: ["MFA required"], last: daysAgo(100), created: daysAgo(5) };

  test("value checks", () => {
    expect(testCondition(row, cond({ field: "s", equals: "Active" }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "s", in: ["a", "Active"] }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "s", notIn: ["Active"] }), NOW)).toBe(false);
    expect(testCondition(row, cond({ field: "n", notEmpty: true }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "n", falsy: true }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "missing", isEmpty: true }), NOW)).toBe(true);
  });

  test("contains is case-insensitive and works on lists", () => {
    expect(testCondition(row, cond({ field: "s", contains: "act" }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "tags", contains: ["mfa", "device"] }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "s", contains: ["device"] }), NOW)).toBe(false);
  });

  test("date checks, with fallbacks and missing dates", () => {
    expect(testCondition(row, cond({ field: "last", moreThanDays: 90 }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "created", withinDays: 7 }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "created", olderThanDays: 7 }), NOW)).toBe(false);
    expect(testCondition(row, cond({ fields: ["missing", "created"], moreThanDays: 90 }), NOW)).toBe(false);
    expect(testCondition(row, cond({ field: "missing", moreThanDays: 90 }), NOW)).toBe(false);
    expect(testCondition(row, cond({ field: "missing", moreThanDays: 90, orMissing: true }), NOW)).toBe(true);
  });

  test("matchesAll needs every test; an empty list passes", () => {
    expect(matchesAll(row, undefined, NOW)).toBe(true);
    expect(matchesAll(row, [cond({ field: "s", equals: "Active" }), cond({ field: "n", truthy: true })], NOW)).toBe(false);
  });

  test("a test needs exactly one field source and one check", () => {
    expect(conditionSchema.safeParse({ field: "a" }).success).toBe(false);
    expect(conditionSchema.safeParse({ field: "a", equals: 1, isEmpty: true }).success).toBe(false);
    expect(conditionSchema.safeParse({ field: "a", fields: ["b"], equals: 1 }).success).toBe(false);
  });
});

describe("columns", () => {
  test("sources, formats, defaults and earlier columns", () => {
    const columns = [
      col({ key: "user", field: "upn" }),
      col({ key: "when", field: "ts", format: "datetime", default: "—" }),
      col({ key: "day", field: "ts", format: "date" }),
      col({ key: "flag", field: "on", format: "boolean" }),
      col({ key: "os", template: "{{os|?}} {{ver|}}", format: "trim" }),
      col({ key: "blank", field: "empty", default: "none", defaultOnEmpty: true }),
      col({ key: "missing", field: "nope" }),
      col({
        key: "advice",
        cases: [
          { when: [{ field: "@user", contains: "admin" }], value: "review" },
          { else: true, value: "ok" },
        ],
      }),
      col({ key: "names", list: { each: "items", template: "{{name|?}}[[ ({{state}})]]", separator: "; " }, default: "—" }),
      col({ key: "noNames", list: { each: "none", template: "{{name}}" }, default: "—" }),
    ];
    const out = buildRow(
      columns,
      { upn: "admin@x", ts: "2026-06-01T10:20:30.123Z", on: 1, os: "Windows", empty: "", items: [{ name: "a", state: "on" }, { state: "" }] },
      NOW,
    );
    expect(out).toEqual({
      user: "admin@x",
      when: "2026-06-01 10:20:30Z",
      day: "2026-06-01",
      flag: "true",
      os: "Windows",
      blank: "none",
      advice: "review",
      names: "a (on); ?",
      noNames: "—",
    });
    expect("missing" in out).toBe(false);
  });

  test("a column needs exactly one source", () => {
    expect(columnSchema.safeParse({ key: "a" }).success).toBe(false);
    expect(columnSchema.safeParse({ key: "a", field: "x", template: "{{x}}" }).success).toBe(false);
  });
});

describe("stats", () => {
  const rows = [
    { u: "a", sev: "high", cat: "x", n: 2, pol: [{ name: "p1" }] },
    { u: "b", sev: "low", n: 3 },
    { u: "a", sev: "high", cat: "y", n: "bad", pol: [{ name: "p1" }, { name: "p2" }] },
  ];
  const matched = rows.filter((r) => r.sev === "high");

  test("every stat type, in order", () => {
    const vars = computeStats(
      stats({
        total: { count: "all" },
        high: { count: "matched" },
        lowCount: { count: "all", where: [{ field: "sev", equals: "low" }] },
        users: { distinct: "u" },
        top: { list: "u", from: "matched", unique: true },
        none: { list: "u", where: [{ field: "sev", equals: "medium" }] },
        cats: { breakdown: "cat", default: "other" },
        policies: { breakdown: "pol[].name" },
        policyNames: { distinct: "pol[].name" },
        sum: { sum: "n" },
        pct: { percent: ["high", "total"] },
        rest: { difference: ["total", "high"], min: 0 },
        fixed: { value: "v" },
      }),
      rows,
      matched,
      NOW,
    );
    expect(vars).toEqual({
      total: 3,
      high: 2,
      lowCount: 1,
      users: 2,
      top: "a",
      none: "none",
      cats: "x: 1, other: 1, y: 1",
      policies: "p1: 2, p2: 1",
      policyNames: 2,
      sum: 5,
      pct: 67,
      rest: 1,
      fixed: "v",
    });
  });

  test("percent of zero is 0", () => {
    expect(computeStats(stats({ a: { count: "all" }, p: { percent: ["a", "a"] } }), [], [], NOW)).toEqual({ a: 0, p: 0 });
  });
});

describe("graph requests", () => {
  test("query options keep the YAML order and resolve date tokens", () => {
    const q = graphQuerySchema.parse({ path: "/users", top: 999, filter: "x ge {{daysAgo:7}}", select: ["id", "upn"] });
    expect(buildGraphPath(q, NOW, ["path", "top", "filter", "select"])).toBe(
      "/users?$top=999&$filter=x ge 2026-06-08T12:00:00Z&$select=id,upn",
    );
    expect(buildGraphPath(q, NOW)).toBe("/users?$filter=x ge 2026-06-08T12:00:00Z&$select=id,upn&$top=999");
    expect(buildGraphPath(graphQuerySchema.parse({ api: "beta", path: "/a" }), NOW)).toBe("/beta/a");
  });

  test("tokens", () => {
    expect(resolveDateTokens("{{isoDaysAgo:1}}|{{now}}", NOW)).toBe("2026-06-14T12:00:00.000Z|2026-06-15T12:00:00Z");
  });

  test("paths stay relative and query options stay in their fields", () => {
    for (const path of ["users", "https://evil/x", "/users?$top=1", "/a/../b", "/beta/users"]) {
      expect(graphQuerySchema.safeParse({ path }).success).toBe(false);
    }
    expect(graphQuerySchema.safeParse({ path: "/users", filter: "a eq 1&$top=1" }).success).toBe(false);
  });
});
