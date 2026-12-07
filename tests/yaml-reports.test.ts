import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_REPORTS_DIR, loadYamlReports } from "../src/plugins/yaml-reports";
import { getReport, getYamlReportEntry } from "../src/services/reports/registry";
import type { GraphTransport } from "../src/services/graph/client";

/** The loader for built-in YAML reports (`reports/*.yaml`). */

const NOW = new Date("2026-06-15T12:00:00.000Z");
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "argus-yaml-reports-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

const BASE = `
version: 1.0.0
title: Sample report
summary: A sample report used by the loader tests.
category: security
service: Microsoft Entra ID
icon: entra
metrics: [One]
permissions: [AuditLog.Read.All]
schedule: daily
graph:
  path: /alerts
  top: 50
  select: [id, sev]
where:
  - { field: open, truthy: true }
stats:
  total: { count: all }
  open: { count: matched }
display:
  prefer:
    - { field: sev, equals: high }
columns:
  - { key: id, field: id }
  - { key: sev, field: sev, default: "—" }
rowKey: "{{id}}"
fixture:
  value:
    - { id: "1", sev: high, open: true }
`;

function transportFor(rows: object[]) {
  const requests: string[] = [];
  const transport = {
    async get(path: string) {
      requests.push(path);
      return { value: rows, latencyMs: 0 };
    },
    async getCsv() {
      throw new Error("not used");
    },
  } as unknown as GraphTransport;
  return { transport, requests };
}

describe("built-in YAML reports", () => {
  test("a valid file becomes a built-in report", async () => {
    const { entries, quarantined } = loadYamlReports(dirWith({ "sample-report.yaml": `id: sample-report${BASE}` }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const plugin = entries[0].plugin;
    expect(plugin).toMatchObject({ id: "sample-report", source: "builtin", dataSource: "graph-v1", author: "Argus Official", baselineSupport: true });

    const { transport, requests } = transportFor([
      { id: "1", sev: "low", open: true },
      { id: "2", sev: "high", open: true },
      { id: "3", sev: "high", open: false },
    ]);
    const rows = await plugin.fetch(transport, {});
    expect(requests).toEqual(["/alerts?$top=50&$select=id,sev"]);
    const summary = plugin.summarize(rows);
    expect(summary.count).toBe(2);
    expect(summary.variables).toEqual({ total: 3, open: 2 });
    // `prefer` narrows the table to high alerts...
    expect(summary.rows).toEqual([{ id: "2", sev: "high" }]);
    expect(plugin.rowKey!({ id: "2", sev: "high" })).toBe("2");
    // ...and falls back to every matched row when none are high.
    expect(plugin.summarize([{ id: "9", open: true }]).rows).toEqual([{ id: "9", sev: "—" }]);
  });

  test("bad files are quarantined, never loaded", () => {
    const { entries, quarantined } = loadYamlReports(
      dirWith({
        "wrong-name.yaml": `id: sample-report${BASE}`,
        "bad-count.yaml": `id: bad-count${BASE}count: nope\n`,
        "extra-key.yaml": `id: extra-key${BASE}script: run-me\n`,
        "dup-cols.yaml": `id: dup-cols${BASE.replace('{ key: sev, field: sev, default: "—" }', "{ key: id, field: sev }")}`,
        "not-yaml.yaml": "id: [unclosed",
        "notes.txt": "ignored",
      }),
    );
    expect(entries).toEqual([]);
    expect(quarantined.map((q) => q.id).sort()).toEqual(["bad-count", "dup-cols", "extra-key", "not-yaml", "wrong-name"]);
    expect(quarantined.find((q) => q.id === "wrong-name")!.errors[0]).toContain("sample-report.yaml");
  });

  test("the shipped reports/ folder loads cleanly and every file is in the catalog", () => {
    const { entries, quarantined } = loadYamlReports(BUILTIN_REPORTS_DIR);
    expect(quarantined).toEqual([]);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(getReport(e.spec.id)?.source).toBe("builtin");
      expect(getYamlReportEntry(e.spec.id)?.file).toBe(e.file);
    }
  });
});
