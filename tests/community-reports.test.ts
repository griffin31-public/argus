import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildGraphRequest,
  communityReportSchema,
  formatProblem,
  loadCommunityReports,
  materializeFixture,
  readCommunityGuide,
  resolveTokens,
  validateReportFiles,
} from "@/plugins/community";
import { locateYamlLine } from "@/plugins/yaml-line-locator";
import { createFixtureTransport } from "@/services/reports/plugin-contract";
import { getCommunityEntry, getReport } from "@/services/reports/registry";

const READ_LIST = new Set(["User.Read.All", "AuditLog.Read.All"]);
const NOW = new Date("2026-12-05T12:00:00Z");

const DOC = "# X\n\n## What it finds\n\na\n\n## Why it matters\n\nb\n\n## How to fix\n\nc\n";

function baseYaml(overrides = ""): string {
  return `id: test-report
title: Test report
summary: A report used by the unit tests only.
author: "@octocat"
product: Entra ID
category: identity
severity: low
license: Microsoft Entra ID Free
permissions: [User.Read.All]
graph:
  path: /users
  filter: "createdDateTime ge {{daysAgo:7}}"
  select: [id, displayName, createdDateTime]
where:
  - field: createdDateTime
    withinDays: 7
columns:
  - field: displayName
    label: User
  - id
rowKey: id
fixture:
  value:
    - { id: "1", displayName: New, createdDateTime: "{{daysAgo:1}}" }
    - { id: "2", displayName: Old, createdDateTime: "{{daysAgo:30}}" }
${overrides}`;
}

function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "argus-community-"));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe("community YAML reports", () => {
  test("a valid report loads, filters with `where`, and maps columns", async () => {
    const dir = dirWith({ "test-report.yaml": baseYaml(), "test-report.md": DOC });
    const { entries, quarantined } = loadCommunityReports(READ_LIST, dir, { now: () => NOW });
    expect(quarantined).toEqual([]);
    expect(entries).toHaveLength(1);
    const e = entries[0];
    expect(e.plugin.source).toBe("community");
    expect(e.plugin.author).toBe("@octocat");
    expect(e.plugin.recommendedRule).toEqual({ mode: "count_gt", threshold: 0 });

    const rows = materializeFixture(e.spec, NOW);
    const fetched = await e.plugin.fetch(createFixtureTransport({ params: {}, rows }), {});
    const summary = e.plugin.summarize(fetched);
    expect(summary.count).toBe(1);
    expect(summary.rows).toEqual([{ User: "New", id: "1" }]);
    expect(e.plugin.rowKey?.(summary.rows![0])).toBe("1");
  });

  test("the Graph request resolves date tokens and query options", () => {
    const spec = communityReportSchema.parse(Bun.YAML.parse(baseYaml()));
    expect(buildGraphRequest(spec, NOW)).toBe(
      "/users?$filter=createdDateTime ge 2026-11-28T12:00:00Z&$select=id,displayName,createdDateTime",
    );
    expect(resolveTokens("{{ daysAgo:1 }}", NOW)).toBe("2026-12-04T12:00:00Z");
  });

  test("a missing .md quarantines the report", () => {
    const dir = dirWith({ "test-report.yaml": baseYaml() });
    const { entries, quarantined } = loadCommunityReports(READ_LIST, dir);
    expect(entries).toHaveLength(0);
    expect(quarantined[0].errors.join(" ")).toContain("missing test-report.md");
  });

  test("a .md without the required headings quarantines the report", () => {
    const dir = dirWith({ "test-report.yaml": baseYaml(), "test-report.md": "# X\n\n## What it finds\n" });
    const { quarantined } = loadCommunityReports(READ_LIST, dir);
    expect(quarantined[0].errors.join(" ")).toContain('"## How to fix"');
  });

  test("permissions outside the Reporting app's read list are rejected", () => {
    const yaml = baseYaml().replace("permissions: [User.Read.All]", "permissions: [Sites.Read.All]");
    const { quarantined } = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }));
    expect(quarantined[0].errors.join(" ")).toContain("not in the Reporting app's read list");
  });

  test("write permissions are rejected", () => {
    const yaml = baseYaml().replace("permissions: [User.Read.All]", "permissions: [User.ReadWrite.All]");
    const { quarantined } = loadCommunityReports(
      new Set(["User.ReadWrite.All"]),
      dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }),
    );
    expect(quarantined[0].errors.join(" ")).toContain("is not allowed");
  });

  test("YAML can never define an automation", () => {
    const yaml = baseYaml("automation:\n  action: disable-user\n");
    const { entries, quarantined } = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }));
    expect(entries).toHaveLength(0);
    expect(quarantined[0].errors.join(" ")).toContain("can never define an automation");
  });

  test("required fields and a fixture are enforced", () => {
    const yaml = baseYaml()
      .replace(/^severity: low\n/m, "")
      .replace(/^fixture:[\s\S]*$/m, "");
    const { quarantined } = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }));
    const msg = quarantined[0].errors.join(" ");
    expect(msg).toContain("severity");
    expect(msg).toContain("fixture");
  });

  test("query strings, external URLs and a mismatched file name are rejected", () => {
    const yaml = baseYaml().replace("path: /users", "path: /users?$top=5");
    const q1 = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC })).quarantined;
    expect(q1[0].errors.join(" ")).toContain("filter/select");

    const q2 = loadCommunityReports(READ_LIST, dirWith({ "other-name.yaml": baseYaml(), "other-name.md": DOC })).quarantined;
    expect(q2[0].errors.join(" ")).toContain("file name must be test-report.yaml");
  });

  test("the Graph path must match a listed permission", () => {
    const wrongScope = baseYaml().replace("permissions: [User.Read.All]", "permissions: [AuditLog.Read.All]");
    const q1 = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": wrongScope, "test-report.md": DOC })).quarantined;
    expect(q1[0].errors.join(" ")).toContain("needs one of these permissions: User.Read.All, Directory.Read.All");

    const unknownPath = baseYaml().replace("path: /users", "path: /sites");
    const q2 = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": unknownPath, "test-report.md": DOC })).quarantined;
    expect(q2[0].errors.join(" ")).toContain("not in the list of supported Graph paths");

    const nested = baseYaml().replace("path: /users", "path: /auditLogs/signIns").replace("permissions: [User.Read.All]", "permissions: [AuditLog.Read.All]");
    const ok = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": nested, "test-report.md": DOC }));
    expect(ok.quarantined).toEqual([]);
  });

  test("a URL inside a filter is rejected with a clear message", () => {
    const yaml = baseYaml().replace(
      'filter: "createdDateTime ge {{daysAgo:7}}"',
      "filter: \"mail eq 'https://x.example'\"",
    );
    const { quarantined } = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }));
    expect(quarantined[0].errors.join(" ")).toContain("filter can't contain a URL");
  });

  test("path tricks, query injection and a bad rowKey are rejected", () => {
    const load = (yaml: string) =>
      loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC })).quarantined[0]?.errors.join(" ") ?? "";
    expect(load(baseYaml().replace("path: /users", "path: /users/%2e%2e/security/incidents"))).toContain("no %-encoding");
    expect(load(baseYaml().replace("path: /users", "path: /users/./x"))).toContain("no . or .. segments");
    expect(
      load(baseYaml().replace('filter: "createdDateTime ge {{daysAgo:7}}"', 'filter: "true&$search=x"')),
    ).toContain("can't contain & # or ?");
    expect(load(baseYaml().replace("rowKey: id", "rowKey: mail"))).toContain("rowKey must be one of the columns");
    expect(load(baseYaml().replace("rowKey: id\n", "") + "rule:\n  when: new_items\n")).toContain("needs a rowKey");
  });

  test("the shipped community reports are in the catalog", () => {
    for (const id of ["guests-invited-last-7-days", "users-without-manager"]) {
      expect(getReport(id)?.source).toBe("community");
      expect(getCommunityEntry(id)?.docFile).toEndWith(`${id}.md`);
    }
  });
});

describe("readCommunityGuide", () => {
  test("pulls What it finds and the How to fix steps as plain text", () => {
    const dir = mkdtempSync(join(tmpdir(), "argus-guide-"));
    writeFileSync(
      join(dir, "x.md"),
      "# X\n\n## What it finds\n\nGuests added **this week**.\n\n## Why it matters\n\nRisk.\n\n## How to fix\n\n1. Open **Users** in `Entra`.\n2. Block *unexpected* guests.\n\n## Notes\n\nNone.\n",
    );
    expect(readCommunityGuide("x", dir)).toEqual({ finds: "Guests added this week.", fix: ["Open Users in Entra.", "Block unexpected guests."] });
    expect(readCommunityGuide("missing", dir)).toBeNull();
  });

  test("every shipped community report has a guide with fix steps", () => {
    for (const id of ["guests-invited-last-7-days", "users-without-manager"]) {
      expect(readCommunityGuide(id)?.fix.length).toBeGreaterThan(0);
    }
  });
});

describe("report format fields (argus, recipient, nextAction, contributors)", () => {
  const FIELDS = `argus: ">=0.1.0"
recipient: identity-admins
nextAction: "Ask {{displayName}}'s manager whether account {{id}} is still needed"
contributors: ["@octocat", "@hubot"]
`;
  const check = (yaml: string, appVersion = "0.8.1") =>
    validateReportFiles({ stem: "test-report", yaml, md: DOC, allowedScopes: READ_LIST, appVersion });
  const messages = (yaml: string, appVersion?: string) => check(yaml, appVersion).problems.map((p) => p.message).join(" | ");

  test("a report with all four fields loads; older reports without them still do", () => {
    const dir = dirWith({ "test-report.yaml": baseYaml(FIELDS), "test-report.md": DOC });
    const { entries, quarantined } = loadCommunityReports(READ_LIST, dir, { appVersion: "0.8.1" });
    expect(quarantined).toEqual([]);
    expect(entries[0].spec).toMatchObject({ argus: ">=0.1.0", recipient: "identity-admins", contributors: ["@octocat", "@hubot"] });
    expect(check(baseYaml()).problems).toEqual([]);
  });

  test("a report that needs a newer Argus is set aside with one plain message, before the strict parse", () => {
    const yaml = baseYaml(`argus: ">=0.9.0"\nfieldFromTheFuture: true\n`);
    expect(check(yaml).problems).toEqual([{ path: "argus", line: 26, message: "needs Argus 0.9.0 or later (this is 0.8.1)" }]);
    expect(check(yaml, "0.9.0").problems.map((p) => p.path)).toEqual(["report"]);
    expect(check(baseYaml(`argus: ">=0.8.1"\n`)).problems).toEqual([]);
  });

  test("argus takes a minimum version only", () => {
    for (const v of ['"0.9.0"', '"^0.9.0"', '">=0.9"', '"<=1.0.0"']) {
      expect(messages(baseYaml(`argus: ${v}\n`))).toContain('e.g. ">=0.9.0"');
    }
  });

  test("recipient is a role from the fixed list, never an address", () => {
    expect(messages(baseYaml("recipient: security\n"))).toBe("");
    expect(messages(baseYaml("recipient: admins@contoso.example\n"))).toContain("identity-admins");
  });

  test("nextAction may only use the report's columns", () => {
    const problems = check(baseYaml('nextAction: "Email {{mail}} about {{ displayName }}"\n')).problems;
    expect(problems).toEqual([
      { path: "nextAction", line: 26, message: "{{mail}} is not one of the report's columns; use one of: displayName, id" },
    ]);
    expect(messages(baseYaml("nextAction: Review the account\n"))).toBe("");
  });

  test("contributors are up to 10 unique GitHub handles", () => {
    const many = Array.from({ length: 11 }, (_, i) => `"@user${i}"`).join(", ");
    expect(messages(baseYaml(`contributors: [${many}]\n`))).toContain("10");
    expect(messages(baseYaml('contributors: ["@octocat", "@OctoCat"]\n'))).toContain("same handle twice");
    expect(messages(baseYaml("contributors: [octocat]\n"))).toContain("GitHub handles starting with @");
  });
});

describe("validateReportFiles", () => {
  test("the loader and validateReportFiles report the same problems for the same bad file", () => {
    const yaml = baseYaml("recipient: everyone\n")
      .replace("permissions: [User.Read.All]", "permissions: [Sites.Read.All]")
      .replace('filter: "createdDateTime ge {{daysAgo:7}}"', 'filter: "true&$search=x"');
    const direct = validateReportFiles({ stem: "test-report", yaml, md: null, allowedScopes: READ_LIST });
    const loaded = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml })).quarantined;
    expect(loaded).toHaveLength(1);
    expect(direct.problems.length).toBeGreaterThan(0);
    expect(loaded[0].errors).toEqual(
      direct.problems.map((p) => (p.line ? `Line ${p.line}, ${p.path}: ${p.message}` : p.path ? `${p.path}: ${p.message}` : p.message)),
    );
  });

  test("errors name the line they refer to", () => {
    const yaml = baseYaml().replace('filter: "createdDateTime ge {{daysAgo:7}}"', 'filter: "true&$search=x"');
    const { quarantined } = loadCommunityReports(READ_LIST, dirWith({ "test-report.yaml": yaml, "test-report.md": DOC }));
    expect(quarantined[0].errors).toEqual(["Line 12, graph.filter: filter can't contain & # or ? (they would add or cut query options)"]);
  });

  test("a missing .md and permission problems are reported together", () => {
    const yaml = baseYaml().replace("permissions: [User.Read.All]", "permissions: [Sites.Read.All]");
    const { problems } = validateReportFiles({ stem: "test-report", yaml, md: null, allowedScopes: READ_LIST });
    expect(problems.map((p) => p.line ?? p.message)).toEqual([9, 11, "missing test-report.md (every report needs a .md: what it finds, why, how to fix)"]);
  });

  test("a missing top-level field says so, with no line to point at", () => {
    const yaml = baseYaml().replace("title: Test report\n", "");
    const { problems } = validateReportFiles({ stem: "test-report", yaml, md: DOC, allowedScopes: READ_LIST });
    expect(problems.map(formatProblem)).toEqual(['title is missing: add "title:"']);
  });

  test("a missing nested field points at its parent's line", () => {
    const yaml = baseYaml().replace("  path: /users\n", "");
    const { problems } = validateReportFiles({ stem: "test-report", yaml, md: DOC, allowedScopes: READ_LIST });
    expect(problems.map(formatProblem)).toEqual(['Line 10, graph.path is missing: add "path:" under graph']);
  });

  test("broken YAML is one plain problem", () => {
    const { problems } = validateReportFiles({ stem: "x", yaml: "id: [unclosed", md: DOC, allowedScopes: READ_LIST });
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toStartWith("not valid YAML");
  });
});

describe("locateYamlLine", () => {
  const YAML = `# comment
id: x
graph:
  path: /users

  filter: "a eq 'b'"
  select: [id, displayName]
columns:
  - field: displayName
    label: User
  - id
  -
    field: mail
where:
- field: manager
  isEmpty: true
fixture:
  value:
    - id: "1"
      manager:
        id: m
`;
  test.each([
    [["id"], 2],
    [["graph"], 3],
    [["graph", "filter"], 6],
    [["graph", "select", 1], 7],
    [["columns", 0, "label"], 10],
    [["columns", 1], 11],
    [["columns", 2, "field"], 13],
    [["where", 0, "isEmpty"], 16],
    [["fixture", "value", 0, "manager", "id"], 21],
    [["graph", "top"], 3],
    [["severity"], undefined],
  ] as const)("%p is on line %p", (path, line) => {
    expect(locateYamlLine(YAML, path)).toBe(line);
  });
});
