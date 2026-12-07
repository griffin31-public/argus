import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { defaultParamsForAutomation, listAutomations } from "../../src/services/automations/registry";
import type { AutomationGraphTransport } from "../../src/services/automations/types";
import { AUTOMATION_SCENARIOS, type AutomationScenario } from "./automation-scenarios";
import { NOW } from "./clock";
import { expectGolden } from "./golden-file";

/**
 * Golden tests for every catalog automation. For each scenario they record:
 *  - the Graph reads plan() makes and the plan it returns (every action, its
 *    before/after state and rollback payload), or the error it throws;
 *  - for every action that is not report-only, the exact writes apply() sends
 *    and what it returns.
 * The YAML conversion must reproduce these files exactly.
 */

type Call = { method: string; path: string; body?: unknown };

function fakeTransport(scenario: AutomationScenario) {
  const calls: Call[] = [];
  const answer = (path: string): unknown => {
    const v = scenario.read(path);
    return typeof v === "function" ? (v as () => unknown)() : v;
  };
  const transport: AutomationGraphTransport = {
    async get<T>(path: string) {
      calls.push({ method: "GET", path });
      const v = answer(path);
      return { value: structuredClone(Array.isArray(v) ? v : []) as T[], latencyMs: 0 };
    },
    async getOne<T>(path: string) {
      calls.push({ method: "GET1", path });
      return { data: structuredClone(answer(path) ?? {}) as T, latencyMs: 0 };
    },
    async post<T>(path: string, body?: unknown) {
      calls.push({ method: "POST", path, body });
      return { data: {} as T, latencyMs: 0 };
    },
    async patch<T>(path: string, body: unknown) {
      calls.push({ method: "PATCH", path, body });
      return { data: {} as T, latencyMs: 0 };
    },
    async delete(path: string) {
      calls.push({ method: "DELETE", path });
      return { latencyMs: 0 };
    },
  };
  return { transport, calls };
}

beforeAll(() => setSystemTime(NOW));
afterAll(() => setSystemTime());

describe("automation goldens", () => {
  test("every catalog automation has golden scenarios", () => {
    const missing = listAutomations().map((d) => d.id).filter((id) => !AUTOMATION_SCENARIOS[id]?.length);
    expect(missing).toEqual([]);
  });

  for (const def of listAutomations()) {
    for (const scenario of AUTOMATION_SCENARIOS[def.id] ?? []) {
      test(`${def.id} / ${scenario.name}`, async () => {
        // Same as the engine: catalog defaults first, then the policy's own params.
        const params = { ...defaultParamsForAutomation(def), ...scenario.params };
        const planRun = fakeTransport(scenario);
        let plan: Awaited<ReturnType<typeof def.plan>> | null = null;
        let planError: string | null = null;
        try {
          plan = await def.plan(planRun.transport, params);
        } catch (err) {
          planError = err instanceof Error ? err.message : String(err);
        }
        // plan() must stay read-only.
        expect(planRun.calls.filter((c) => c.method !== "GET" && c.method !== "GET1")).toEqual([]);

        const applies = [];
        for (const action of plan?.actions ?? []) {
          if (action.reportOnly) continue;
          const applyRun = fakeTransport(scenario);
          const result = await def.apply(applyRun.transport, structuredClone(action), params);
          applies.push({ targetId: action.targetId, actionType: action.actionType, writes: applyRun.calls, result });
        }

        expectGolden("automations", `${def.id}.${scenario.name}`, {
          params,
          reads: planRun.calls.map((c) => `${c.method} ${c.path}`),
          planError,
          plan,
          applies,
        });
      });
    }
  }
});
