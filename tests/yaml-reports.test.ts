import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_REPORTS_DIR, isIncomplete, loadYamlReports } from "../src/plugins/yaml-reports";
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

  test("readEach reads one more Graph list per row, marks failed reads and never builds a path from an empty value", async () => {
    const yaml = `id: per-row-read${BASE.replace("graph:\n  path: /alerts\n  top: 50\n  select: [id, sev]\n", "graph:\n  path: /alerts\nreadEach:\n  path: /users/{{id}}/methods\n  as: methods\n  when: [{ field: open, truthy: true }]\n  typeAs: kind\n")}`;
    const { entries, quarantined } = loadYamlReports(dirWith({ "per-row-read.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const requests: string[] = [];
    const transport = {
      async get(path: string) {
        requests.push(path);
        if (path === "/alerts") return { value: [{ id: "a/1", open: true }, { id: "b", open: true }, { id: "c", open: false }, { open: true }], latencyMs: 0 };
        if (path === "/users/a%2F1/methods") return { value: [{ "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", phoneType: "mobile" }], latencyMs: 0 };
        throw Object.assign(new Error("Forbidden"), { graphStatus: 403 });
      },
    } as unknown as GraphTransport;
    const rows = (await entries[0].plugin.fetch(transport, {})) as Record<string, unknown>[];
    // Path values are URL-encoded; rows failing `when` and rows without the value are not read.
    expect(requests.sort()).toEqual(["/alerts", "/users/a%2F1/methods", "/users/b/methods"]);
    expect(rows[0].methods).toEqual([{ "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", kind: "phoneAuthenticationMethod", phoneType: "mobile" }]);
    expect(rows[1]).toMatchObject({ methods: [], methodsError: "Forbidden", methodsErrorCode: "403" });
    expect(rows[2].methods).toBeUndefined();
    expect(rows[3]).toMatchObject({ methods: [], methodsError: "Not read: the row has no value for the request path" });
    expect(isIncomplete(rows)).toBe(true);
  });

  test("readEach stops at its row limit, keeps at most four reads in flight and marks cut lists incomplete", async () => {
    const yaml = `id: per-row-cap${BASE.replace("graph:\n  path: /alerts\n  top: 50\n  select: [id, sev]\n", "graph:\n  path: /alerts\nreadEach:\n  path: /users/{{id}}/methods\n  as: methods\n  max: 8\n")}`;
    const { entries } = loadYamlReports(dirWith({ "per-row-cap.yaml": yaml }), { now: () => NOW });
    let inFlight = 0;
    let peak = 0;
    const transport = (cutAt?: string) =>
      ({
        async get(path: string) {
          if (path === "/alerts") return { value: Array.from({ length: 10 }, (_, i) => ({ id: String(i) })), latencyMs: 0 };
          inFlight++;
          peak = Math.max(peak, inFlight);
          await new Promise((r) => setTimeout(r, 2));
          inFlight--;
          return { value: [{ x: 1 }], latencyMs: 0, truncated: path === cutAt };
        },
      }) as unknown as GraphTransport;
    const rows = (await entries[0].plugin.fetch(transport(), {})) as Record<string, unknown>[];
    expect(peak).toBe(4);
    expect(rows.slice(8).map((r) => r.methodsError)).toEqual(["Not read: more than 8 rows to read in one run", "Not read: more than 8 rows to read in one run"]);
    expect(isIncomplete(rows)).toBe(true);
    const cut = (await entries[0].plugin.fetch(transport("/users/3/methods"), {})) as Record<string, unknown>[];
    expect(cut[3].methodsError).toBe("Not read: Graph returned more items than Argus reads in one run");
    // A complete run is not marked.
    const ok = (await loadYamlReports(dirWith({ "per-row-cap.yaml": yaml.replace("  max: 8\n", "") }), { now: () => NOW }).entries[0].plugin.fetch(transport(), {})) as Record<string, unknown>[];
    expect(isIncomplete(ok)).toBe(false);
  });

  test("readEach rows that ask for the same path share one request, and a shared failure marks each of them", async () => {
    const yaml = `id: per-row-shared${BASE.replace("graph:\n  path: /alerts\n  top: 50\n  select: [id, sev]\n", "graph:\n  path: /alerts\nreadEach:\n  path: /users/{{owner}}/methods\n  as: methods\n")}`;
    const { entries, quarantined } = loadYamlReports(dirWith({ "per-row-shared.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const requests: string[] = [];
    const transport = {
      async get(path: string) {
        requests.push(path);
        if (path === "/alerts") return { value: [{ id: "1", owner: "u1" }, { id: "2", owner: "u1" }, { id: "3", owner: "u2" }, { id: "4", owner: "u1" }, { id: "5", owner: "u2" }], latencyMs: 0 };
        if (path === "/users/u1/methods") return { value: [{ x: 1 }], latencyMs: 0 };
        throw Object.assign(new Error("Forbidden"), { graphStatus: 403 });
      },
    } as unknown as GraphTransport;
    const rows = (await entries[0].plugin.fetch(transport, {})) as Record<string, unknown>[];
    expect(requests.sort()).toEqual(["/alerts", "/users/u1/methods", "/users/u2/methods"]);
    expect(rows.map((r) => r.methods)).toEqual([[{ x: 1 }], [{ x: 1 }], [], [{ x: 1 }], []]);
    expect(rows.filter((r) => r.methodsError === "Forbidden").map((r) => r.id)).toEqual(["3", "5"]);
    expect(isIncomplete(rows)).toBe(true);
  });

  test("a main list from job params cut at the page limit marks a per-row report incomplete", async () => {
    const yaml = `id: per-row-params${BASE.replace("graph:\n  path: /alerts\n  top: 50\n  select: [id, sev]\n", "graphFromParams:\n  path: endpoint\n  missing: Give the endpoint.\nreadEach:\n  path: /users/{{id}}/methods\n  as: methods\n")}`;
    const { entries, quarantined } = loadYamlReports(dirWith({ "per-row-params.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const transport = {
      async get(path: string) {
        if (path.startsWith("/alerts")) return { value: [{ id: "1" }], latencyMs: 0, truncated: true };
        return { value: [{ x: 1 }], latencyMs: 0 };
      },
    } as unknown as GraphTransport;
    const rows = (await entries[0].plugin.fetch(transport, { endpoint: "/alerts" })) as Record<string, unknown>[];
    // Every per-row read worked, but the list itself was cut.
    expect(rows[0].methodsError).toBeUndefined();
    expect(isIncomplete(rows)).toBe(true);
  });
});
