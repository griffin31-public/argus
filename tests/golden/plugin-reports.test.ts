import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCommunityReports, materializeFixture } from "../../src/plugins/community";
import { loadDeclarativePlugins } from "../../src/plugins/declarative";
import { listReports } from "../../src/services/reports/registry";
import type { ReportPlugin } from "../../src/services/reports/types";
import type { GraphTransport } from "../../src/services/graph/client";
import { daysAgo, NOW } from "./clock";
import { expectGolden } from "./golden-file";

/**
 * Golden tests for community reports (`community-reports/`) and runtime
 * declarative plugins (`data/plugins`, examples in `examples/plugins`): the
 * request, the plugin's catalog metadata, and the summary for a fixed set of
 * rows at a fixed time. Moving these formats onto the shared tools must keep
 * these files byte-identical.
 */

/** Rows with every kind of cell value a flat table has to handle. */
const ODD_VALUES = [
  { id: "odd-1", displayName: "Object cell", mail: { primary: "x@y.example" }, createdDateTime: daysAgo(2), externalUserState: true, department: 42, manager: null },
  { id: "odd-2", displayName: "Array cell", mail: ["a@b.example"], createdDateTime: daysAgo(3), externalUserState: false, manager: [] },
  { id: "odd-3", createdDateTime: daysAgo(6.9), manager: "" },
  { id: "odd-4", displayName: "Bad date", createdDateTime: "not a date" },
];

const DOC = "## What it finds\nx\n## Why it matters\ny\n## How to fix\nz\n";

/** A community report using every `where` test, labels, beta, expand and top. */
const EVERY_TEST_YAML = `id: every-test-report
version: 1.2.3
title: Every test
summary: Exercises every where test the community format has.
author: "@octocat"
product: Exchange Online
category: security
severity: high
license: Microsoft 365 E3
permissions: [User.Read.All]
schedule: daily
maturity: stable
tags: [one, two]
graph:
  api: beta
  path: /users
  filter: "createdDateTime ge {{daysAgo:30}} and createdDateTime le {{now}}"
  select: [id, displayName, kind, enabled, createdDateTime, lastSeen, note]
  expand: manager($select=id)
  top: 25
where:
  - { field: kind, equals: member }
  - { field: enabled, notEquals: false }
  - { field: displayName, notEmpty: true }
  - { field: createdDateTime, withinDays: 30 }
  - { field: lastSeen, olderThanDays: 10 }
columns:
  - { field: displayName, label: Name }
  - kind
  - { field: manager.id, label: Manager }
  - enabled
rowKey: displayName
rule: { when: count_gt, threshold: 3 }
fixture:
  value:
    - { id: "1", displayName: A, kind: member, enabled: true, createdDateTime: "{{daysAgo:1}}", lastSeen: "{{daysAgo:20}}" }
`;

const EVERY_TEST_ROWS = [
  { id: "e1", displayName: "Pass", kind: "member", enabled: true, createdDateTime: daysAgo(1), lastSeen: daysAgo(20), manager: { id: "m1" } },
  { id: "e2", displayName: "Pass no manager", kind: "member", createdDateTime: daysAgo(29.9), lastSeen: daysAgo(10) },
  { id: "e3", displayName: "Wrong kind", kind: "guest", enabled: true, createdDateTime: daysAgo(1), lastSeen: daysAgo(20) },
  { id: "e4", displayName: "Disabled", kind: "member", enabled: false, createdDateTime: daysAgo(1), lastSeen: daysAgo(20) },
  { id: "e5", displayName: "Has note", kind: "member", note: "x", createdDateTime: daysAgo(1), lastSeen: daysAgo(20) },
  { id: "e6", displayName: "", kind: "member", createdDateTime: daysAgo(1), lastSeen: daysAgo(20) },
  { id: "e7", displayName: "Too old", kind: "member", createdDateTime: daysAgo(31), lastSeen: daysAgo(40) },
  { id: "e8", displayName: "Seen recently", kind: "member", createdDateTime: daysAgo(1), lastSeen: daysAgo(2) },
  { id: "e9", displayName: "No dates", kind: "member" },
  { id: "e10", displayName: "Numeric kind", kind: 1, createdDateTime: daysAgo(1), lastSeen: daysAgo(20) },
];

function transportFor(rows: Record<string, unknown>[], csvRows?: Record<string, string>[]) {
  const requests: string[] = [];
  const transport: GraphTransport = {
    async get<T>(path: string) {
      requests.push(`GET ${path}`);
      return { value: structuredClone(rows) as T[], latencyMs: 0 } as never;
    },
    async getCsv(path: string) {
      requests.push(`CSV ${path}`);
      const out = structuredClone(csvRows ?? []);
      return { headers: Object.keys(out[0] ?? {}), rows: out, latencyMs: 0 };
    },
  };
  return { transport, requests };
}

/** The catalog fields a plugin exposes, without its functions. */
function metadata(plugin: ReportPlugin<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(plugin).filter(([, v]) => typeof v !== "function"));
}

async function snapshot(plugin: ReportPlugin<Record<string, unknown>>, rows: Record<string, unknown>[], csvRows?: Record<string, string>[]) {
  const { transport, requests } = transportFor(rows, csvRows);
  const fetched = await plugin.fetch(transport, {});
  const summary = plugin.summarize(fetched);
  return {
    requests,
    metadata: metadata(plugin),
    count: summary.count,
    variables: summary.variables,
    rows: summary.rows ?? [],
    rowKeys: plugin.rowKey ? (summary.rows ?? []).map((r) => plugin.rowKey!(r)) : null,
  };
}

const READ_LIST = new Set(["User.Read.All", "Group.Read.All", "Reports.Read.All"]);
let tmp = "";

beforeAll(() => {
  setSystemTime(NOW);
  tmp = mkdtempSync(join(tmpdir(), "argus-golden-plugins-"));
  writeFileSync(join(tmp, "every-test-report.yaml"), EVERY_TEST_YAML);
  writeFileSync(join(tmp, "every-test-report.md"), DOC);
});
afterAll(() => {
  setSystemTime();
  rmSync(tmp, { recursive: true, force: true });
});

/** The Reporting app's read list, as `report:test` and the app build it: scopes the built-in reports use. */
const APP_READ_LIST = new Set(
  listReports()
    .filter((r) => (r.source ?? "builtin") === "builtin")
    .flatMap((r) => r.requiredPermissions),
);

/**
 * Community reports whose output is frozen here. New reports are not added: a
 * contributor's pull request may only change its two report files, and
 * `report:test` plus the contract tests already check every report.
 */
const PINNED_COMMUNITY_REPORTS = ["guests-invited-last-7-days", "users-without-manager"];

describe("community report goldens", () => {
  const { entries, quarantined } = loadCommunityReports(APP_READ_LIST, undefined, { now: () => NOW });

  test("all community reports load", () => {
    expect(quarantined).toEqual([]);
    expect(entries.map((e) => e.spec.id)).toEqual(expect.arrayContaining(PINNED_COMMUNITY_REPORTS));
  });

  for (const entry of entries.filter((e) => PINNED_COMMUNITY_REPORTS.includes(e.spec.id))) {
    test(entry.spec.id, async () => {
      const rows = [...materializeFixture(entry.spec, NOW), ...ODD_VALUES];
      expectGolden("reports", `community.${entry.spec.id}`, await snapshot(entry.plugin, rows));
    });
  }

  test("every-test-report", async () => {
    const loaded = loadCommunityReports(READ_LIST, tmp, { now: () => NOW });
    expect(loaded.quarantined).toEqual([]);
    expectGolden("reports", "community.every-test-report", await snapshot(loaded.entries[0].plugin, EVERY_TEST_ROWS));
  });
});

describe("declarative plugin goldens", () => {
  const { entries, quarantined } = loadDeclarativePlugins(join(import.meta.dir, "..", "..", "examples", "plugins"));

  test("all example plugins load", () => {
    expect(quarantined).toEqual([]);
    expect(entries.map((e) => e.spec.id).sort()).toEqual(["active-users-csv-example", "security-groups-inventory"]);
  });

  for (const entry of entries) {
    test(entry.spec.id, async () => {
      const f = entry.spec.fixtures ?? {};
      const extraCsv = [{ "User Principal Name": "carol@contoso.com", "Has Exchange License": "", "Last Activity Date": "2026-06-01" }];
      const rows = [...(f.rows ?? []), ...ODD_VALUES, { id: "big", displayName: { nested: [1, 2] }, mailEnabled: null, createdDateTime: 7 }];
      const csv = f.csvRows ? [...f.csvRows, ...extraCsv] : undefined;
      expectGolden("reports", `declarative.${entry.spec.id}`, await snapshot(entry.plugin, rows, csv));
    });
  }

  test("filterEquals and rowLimit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "argus-golden-decl-"));
    try {
      writeFileSync(
        join(dir, "filtered.json"),
        JSON.stringify({
          apiVersion: "argus.report/v1",
          id: "filtered-example",
          version: "2.0.0",
          name: "Filtered example",
          category: "custom",
          description: "Declarative plugin with filters and a row limit.",
          requiredPermissions: ["Group.Read.All"],
          baselineSupport: true,
          query: {
            endpoint: "/groups?$select=id,displayName,mailEnabled,securityEnabled&$top=999",
            rowLimit: 2,
            columns: ["displayName", "id"],
            filterEquals: { mailEnabled: false, securityEnabled: true },
          },
        }),
      );
      const loaded = loadDeclarativePlugins(dir);
      expect(loaded.quarantined).toEqual([]);
      const rows = [
        { id: "g1", displayName: "One", mailEnabled: false, securityEnabled: true },
        { id: "g2", displayName: "Two", mailEnabled: true, securityEnabled: true },
        { id: "g3", displayName: "Three", mailEnabled: false, securityEnabled: true },
        { id: "g4", displayName: "Four", mailEnabled: false, securityEnabled: "true" },
        { id: "g5", mailEnabled: false, securityEnabled: true },
      ];
      expectGolden("reports", "declarative.filtered-example", await snapshot(loaded.entries[0].plugin, rows));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
