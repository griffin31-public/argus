import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { listReports } from "../../src/services/reports/registry";
import type { GraphTransport } from "../../src/services/graph/client";
import { NOW } from "./clock";
import { expectGolden } from "./golden-file";
import { REPORT_SCENARIOS, type ReportScenario } from "./report-scenarios";

/**
 * Golden tests for every built-in report: the Graph requests it makes, and the
 * count, template variables, rows and row keys it produces from a fixed scenario
 * at a fixed time. The YAML conversion must reproduce these files exactly.
 */

function fakeTransport(scenario: ReportScenario) {
  const requests: string[] = [];
  const route = <T>(table: Record<string, T[]> | undefined, path: string): T[] => {
    const bare = path.split("?")[0];
    const rows = table?.[bare];
    if (!rows) throw new Error(`golden scenario has no data for ${bare}`);
    return structuredClone(rows);
  };
  const transport: GraphTransport = {
    async get<T>(path: string) {
      requests.push(`GET ${path}`);
      return { value: route(scenario.json, path) as T[], latencyMs: 0 } as never;
    },
    async getCsv(path: string) {
      requests.push(`CSV ${path}`);
      const rows = route(scenario.csv, path);
      return { headers: Object.keys(rows[0] ?? {}), rows, latencyMs: 0 };
    },
  };
  return { transport, requests };
}

beforeAll(() => setSystemTime(NOW));
afterAll(() => setSystemTime());

/** Every built-in report, TypeScript or YAML (community and runtime plugins have their own checks). */
const BUILTIN_REPORT_PLUGINS = listReports().filter((r) => (r.source ?? "builtin") === "builtin");

describe("report goldens", () => {
  test("every built-in report has a golden scenario", () => {
    const missing = BUILTIN_REPORT_PLUGINS.map((p) => p.id).filter((id) => !REPORT_SCENARIOS[id]);
    expect(missing).toEqual([]);
  });

  for (const plugin of BUILTIN_REPORT_PLUGINS) {
    const scenario = REPORT_SCENARIOS[plugin.id];
    if (!scenario) continue;
    test(plugin.id, async () => {
      const { transport, requests } = fakeTransport(scenario);
      const rows = await plugin.fetch(transport, scenario.params ?? {});
      const summary = plugin.summarize(rows);
      const rowKeys = plugin.rowKey ? (summary.rows ?? []).map((r) => plugin.rowKey!(r)) : null;
      // Row keys tell new rows from seen ones between runs: two rows must never share one.
      if (rowKeys) expect(new Set(rowKeys).size).toBe(rowKeys.length);
      expectGolden("reports", plugin.id, {
        requests: requests.sort(),
        count: summary.count,
        variables: summary.variables,
        rows: summary.rows ?? [],
        rowKeys,
      });
    });
  }
});
