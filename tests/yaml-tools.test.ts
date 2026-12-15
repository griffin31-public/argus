import { describe, expect, test } from "bun:test";
import {
  buildGraphPath,
  buildRow,
  coalesce,
  columnSchema,
  compileValueTree,
  computeStats,
  deriveFields,
  conditionSchema,
  getField,
  graphQuerySchema,
  matchesAll,
  renderTemplate,
  renderValue,
  resolveDateTokens,
  statSchema,
  testCondition,
  groupBySchema,
  groupRows,
  sortRows,
  unnestRows,
  unpivotRows,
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

describe("more tools: numbers, groups, lookups and row shaping", () => {
  test("numeric checks, regex, ignoreCase and any/all", () => {
    const row = { n: 5, limit: 4, s: "Office 365", sku: "POWER_BI_FREE" };
    expect(testCondition(row, cond({ field: "n", greaterThan: "limit" }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "n", atMost: 4 }), NOW)).toBe(false);
    expect(testCondition(row, cond({ field: "missing", lessThan: 1 }), NOW)).toBe(false);
    expect(testCondition(row, cond({ field: "s", equals: "office 365", ignoreCase: true }), NOW)).toBe(true);
    expect(testCondition(row, cond({ field: "sku", matches: "(^|_)free(_|$)" }), NOW)).toBe(true);
    expect(testCondition(row, cond({ any: [{ field: "n", equals: 1 }, { all: [{ field: "n", atLeast: 5 }, { field: "s", notEmpty: true }] }] }), NOW)).toBe(true);
    expect(conditionSchema.safeParse({ any: [{ field: "n", equals: 1 }], equals: 1 }).success).toBe(false);
  });

  test("computed sources", () => {
    const row = {
      a: 3,
      b: "1,000",
      end: daysAgo(-10),
      last: daysAgo(2.5),
      skus: [{ id: "x" }, { id: "y" }],
      csv: { "Storage Used (Byte)": "", "Storage Allocated (Byte)": "50" },
      html: "Tom&rsquo;s <b>apps</b>&nbsp;ok",
      ev: "leaked",
      detail: "none",
    } as Record<string, unknown>;
    const env = { now: NOW, tables: { names: { x: { label: "X-ray" } } }, params: { days: 9 } };
    const cols = [
      col({ key: "sum", sum: ["a", "b"] }),
      col({ key: "diff", difference: ["a", "b"] }),
      col({ key: "ratio", ratio: ["a", "zero"] }),
      col({ key: "pct", percent: ["a", "b"] }),
      col({ key: "until", daysUntil: "end" }),
      col({ key: "since", daysSince: "last" }),
      col({ key: "never", daysSince: "missing", default: "never" }),
      col({ key: "names", list: { each: "@ids", template: "{{.}}" } }),
      col({ key: "text", field: "html", format: "text" }),
      col({ key: "param", param: "days" }),
      col({ key: "why", parts: { separator: " · ", items: [{ field: "ev" }, { when: [{ field: "detail", notEquals: "none" }], field: "detail" }] } }),
    ];
    const ids = { ids: ["x", "y"] };
    const out = buildRow(cols, row, env);
    expect(out).toMatchObject({ sum: 1003, diff: -997, pct: 0, until: 10, since: 2, never: "never", text: "Tom's apps ok", param: 9, why: "leaked" });
    expect("ratio" in out).toBe(false);
    expect(buildRow([col({ key: "lic", lookup: { table: "names", key: "skus[].id", pick: "label", keepKey: true } })], row, env).lic).toBe('["X-ray","y"]');
    expect(buildRow([col({ key: "used", header: ["Storage Used", "Storage Allocated"] })], row.csv as Record<string, unknown>, env).used).toBe("50");
    expect(buildRow([col({ key: "x", cases: [{ field: "missing" }, { else: true, value: "fallback" }] })], ids, env).x).toBe("fallback");
  });

  test("stats: input scope, prefer, pick, keys, cases and hidden helpers", () => {
    const input = [{ s: 9, svc: [{ a: 1 }] }, { s: 4 }];
    const all = [{ n: "Office 365", v: 10 }, { n: "Teams", v: 3 }];
    const vars = computeStats(
      stats({
        days: { count: "input" },
        total: { sum: "v", prefer: [{ field: "n", notEquals: "office 365", ignoreCase: true }] },
        _cur: { pick: "s", from: "input" },
        _prev: { pick: "s", from: "input", index: 1 },
        delta: { difference: ["_cur", "_prev"] },
        trend: { cases: [{ when: [{ field: "delta", greaterThan: 0 }], value: "up" }, { else: true, value: "down" }] },
        fields: { keys: 2, from: "input" },
        none: { breakdown: "x", from: "matched", empty: "none" },
      }),
      { all, matched: [], input },
      [],
      NOW,
    );
    expect(vars).toEqual({ days: 2, total: 3, delta: 5, trend: "up", fields: "s, svc", none: "none" });
  });

  test("unpivot, unnest, group-by and sort", () => {
    expect(unpivotRows([{ "Exchange Active": "9", "Exchange Inactive": "1", Date: "d" }], { from: "last", suffixes: { Active: "on", Inactive: "off" }, nameKey: "svc" })).toEqual([
      { svc: "Exchange", on: "9", off: "1" },
    ]);
    expect(unpivotRows([{ a: 1 }], { from: "last", suffixes: { Active: "on" }, nameKey: "svc" })).toEqual([{ a: 1 }]);
    expect(unnestRows([{ id: 1, p: [{ k: "a" }], q: [{ k: "b" }] }, { id: 2 }], { each: ["p", "q"], as: "c" })).toEqual([
      { id: 1, p: [{ k: "a" }], q: [{ k: "b" }], c: { k: "a" } },
      { id: 1, p: [{ k: "a" }], q: [{ k: "b" }], c: { k: "b" } },
    ]);
    const grouped = groupRows(
      [
        { u: "a", t: "2026-06-01T00:00:00Z" },
        { u: "a", t: "2026-06-03T00:00:00Z" },
        { u: "b", t: "2026-06-02T00:00:00Z" },
      ],
      { key: "{{u}}", count: "n", latest: "t" },
    );
    expect(grouped).toEqual([
      { u: "a", t: "2026-06-03T00:00:00Z", n: 2 },
      { u: "b", t: "2026-06-02T00:00:00Z", n: 1 },
    ]);
    // row: latest — the newest row stands for the group; a row without a valid date never wins.
    expect(
      groupRows(
        [
          { u: "a", t: "not-a-date", ip: "1" },
          { u: "a", t: "2026-06-03T00:00:00Z", ip: "3" },
          { u: "a", t: "2026-06-01T00:00:00Z", ip: "2" },
          { u: "b", ip: "4" },
        ],
        { key: "{{u}}", count: "n", latest: "t", row: "latest" },
      ),
    ).toEqual([
      { u: "a", t: "2026-06-03T00:00:00Z", ip: "3", n: 3 },
      { u: "b", ip: "4", n: 1 },
    ]);
    expect(groupBySchema.safeParse({ key: "{{u}}", row: "latest" }).success).toBe(false);
    expect(sortRows([{ a: 1, b: "y" }, { a: 2, b: "x" }, { a: 1, b: "x" }], [{ field: "a", desc: true }, { field: "b" }])).toEqual([
      { a: 2, b: "x" },
      { a: 1, b: "x" },
      { a: 1, b: "y" },
    ]);
  });
});

describe("list tools: each, size, notContains, case-insensitive lookups", () => {
  const env = { now: NOW, tables: { skus: { "sku-a": { part: "A" }, "sku-b": {} } } };
  const row = {
    licenses: [{ skuId: "SKU-A", plans: ["p"] }, { skuId: "sku-b" }, { skuId: "sku-x" }, {}],
    groupSkus: ["sku-x"],
  };

  test("each filters, derives per item, maps and joins", () => {
    const kept = col({
      key: "k",
      each: {
        items: "licenses",
        derive: [{ key: "part", lookup: { table: "skus", key: "item.skuId", pick: "part", ignoreCase: true } }],
        where: [{ field: "item.skuId", notEmpty: true }, { field: "item.skuId", notInList: "groupSkus", ignoreCase: true }],
        value: { fields: ["part", "item.skuId"] },
        join: ", ",
      },
    });
    expect(buildRow([kept], row, env)).toEqual({ k: "A, sku-b" });
    const shaped = col({ key: "k", each: { items: "licenses", where: [{ field: "item.skuId", notEmpty: true }], shape: { id: { field: "item.skuId" }, plans: { field: "item.plans", default: [] } } } });
    expect(deriveFields([shaped], row, env).k).toEqual([
      { id: "SKU-A", plans: ["p"] },
      { id: "sku-b", plans: [] },
      { id: "sku-x", plans: [] },
    ]);
    const first = col({ key: "k", each: { items: "licenses", where: [{ field: "item.plans", notEmpty: true }], first: true } });
    expect(deriveFields([first], row, env).k).toEqual({ skuId: "SKU-A", plans: ["p"] });
    expect(deriveFields([col({ key: "k", each: { items: "missing" } })], row, env).k).toEqual([]);
  });

  test("size counts array items", () => {
    expect(deriveFields([col({ key: "n", size: "licenses" }), col({ key: "z", size: "nope" })], row, env)).toMatchObject({ n: 4, z: 0 });
  });

  test("notContains is the opposite of contains", () => {
    expect(testCondition({ ids: ["[ZTDID]:abc"] }, cond({ field: "ids", notContains: "[ztdid]:" }), NOW)).toBe(false);
    expect(testCondition({ ids: [] }, cond({ field: "ids", notContains: "[ztdid]:" }), NOW)).toBe(true);
  });
});

describe("more list tools: split, sort, formats, field comparisons, merged value trees", () => {
  const env = { now: NOW };

  test("split, each over several arrays with unique + sort, shape with cases", () => {
    const row = { scope: " Mail.Send  user.read ", a: ["b", "a"], b: ["a", "c:1"] };
    expect(deriveFields([col({ key: "s", split: { field: "scope", pattern: "\\s+" } })], row, env).s).toEqual(["Mail.Send", "user.read"]);
    expect(deriveFields([col({ key: "u", each: { items: ["a", "b"], unique: true, sort: true } })], row, env).u).toEqual(["a", "b", "c:1"]);
    const shaped = col({
      key: "r",
      each: { items: "b", shape: { kind: { cases: [{ when: [{ field: "item", contains: ":" }], value: "v6" }, { else: true, value: "v4" }] }, v: { field: "item" } } },
    });
    expect(deriveFields([shaped], row, env).r).toEqual([{ kind: "v4", v: "a" }, { kind: "v6", v: "c:1" }]);
  });

  test("format lists, lower and uri; object defaults", () => {
    expect(buildRow([col({ key: "x", field: "v", format: ["trim", "lower"] })], { v: " A@B.example " }, env)).toEqual({ x: "a@b.example" });
    expect(buildRow([col({ key: "x", field: "v", format: "uri" })], { v: "a b@c" }, env)).toEqual({ x: "a%20b%40c" });
    expect(deriveFields([col({ key: "x", field: "nope", default: {} })], {}, env).x).toEqual({});
  });

  test("sameAs / notSameAs compare two fields", () => {
    expect(testCondition({ a: false, b: false }, cond({ field: "a", sameAs: "b" }), NOW)).toBe(true);
    expect(testCondition({ a: "X", b: "x" }, cond({ field: "a", notSameAs: "b", ignoreCase: true }), NOW)).toBe(false);
  });

  test("value trees merge objects and leave out missing keys", () => {
    const { tree, errors } = compileValueTree({ m: { $merge: [{ $: { field: "cur" } }, { b: 2 }] }, gone: { $: { field: "nope" } }, kept: null });
    expect(errors).toEqual([]);
    expect(renderValue(tree, { cur: { a: 1, b: 1 } }, env)).toEqual({ m: { a: 1, b: 2 }, kept: null });
  });
});

describe("version and presence checks, named items", () => {
  test("exists and versionBelow", () => {
    expect(testCondition({ a: [] }, cond({ field: "a", exists: true }), NOW)).toBe(true);
    expect(testCondition({}, cond({ field: "a", exists: true }), NOW)).toBe(false);
    expect(testCondition({ v: "10.0.19045", min: "10.0.22000" }, cond({ field: "v", versionBelow: "min" }), NOW)).toBe(true);
    expect(testCondition({ v: "13", min: "13.0" }, cond({ field: "v", versionBelow: "min" }), NOW)).toBe(false);
    expect(testCondition({ v: "13" }, cond({ field: "v", versionBelow: "min" }), NOW)).toBe(false);
  });

  test("each: `as` names the item so a nested each sees both; plain values count as one item", () => {
    const row = { users: [{ id: "u1", keys: ["a"] }, { id: "u2", keys: ["b"] }], rules: [{ key: "b" }], x: "one", y: null };
    const spec = col({
      key: "m",
      each: { items: "users", as: "user", derive: [{ key: "rule", each: { items: "rules", where: [{ field: "item.key", inList: "user.keys" }], first: true } }], where: [{ field: "rule", notEmpty: true }], value: { field: "user.id" } },
    });
    expect(deriveFields([spec], row, { now: NOW }).m).toEqual(["u2"]);
    expect(deriveFields([col({ key: "s", each: { items: ["x", "y", "users[].id"] } })], row, { now: NOW }).s).toEqual(["one", "u1", "u2"]);
  });
});
