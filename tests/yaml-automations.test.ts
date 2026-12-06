import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadYamlAutomations, resolveInputs } from "../src/plugins/yaml-automations";
import type { AutomationGraphTransport } from "../src/services/automations/types";

/** The loader for catalog automations written in YAML (`automations/*.yaml`). */

const NOW = new Date("2026-06-15T12:00:00.000Z");
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "argus-yaml-automations-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

const BASE = `
version: 1.0.0
title: Sample automation
summary: Disables sample users for the loader tests.
category: identity
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [User.ReadWrite.All]
schedule: daily
recommendedMode: audit
tags: [sample]
params:
  - { key: minDays, label: Min days, type: number, description: Threshold., defaultValue: 10 }
inputs:
  days: { number: minDays, default: 10, min: 5 }
plan:
  read: { path: /users, top: 5, select: [id, upn, last] }
  evaluate: [{ field: id, notEmpty: true }]
  derive: [{ key: idle, ageDays: last }]
  where: [{ field: idle, atLeast: input.days }]
  action:
    targetType: user
    targetId: "{{id}}"
    targetLabel: { $: { fields: [upn, id] } }
    actionType: disable_user
    reason: "Idle {{idle}}d (min {{input.days}}d)"
    beforeState: { accountEnabled: true, idle: { $: { field: idle } } }
    rollback: { method: PATCH, path: "/users/{{id}}", body: { accountEnabled: true }, description: 'Re-enable "{{@targetLabel}}"' }
  summary: { some: "{{count}} of {{evaluated}} idle.", none: "None of {{evaluated}} idle." }
apply:
  writes:
    - { method: PATCH, path: "/users/{{targetId}}", body: { accountEnabled: false } }
  afterState: { accountEnabled: false }
`;

function recorder(rows: object[]) {
  const calls: string[] = [];
  const transport: AutomationGraphTransport = {
    async get<T>(path: string) {
      calls.push(`GET ${path}`);
      return { value: rows as T[], latencyMs: 0 };
    },
    async getOne<T>(path: string) {
      calls.push(`GET1 ${path}`);
      return { data: {} as T, latencyMs: 0 };
    },
    async post<T>(path: string, body?: unknown) {
      calls.push(`POST ${path} ${JSON.stringify(body)}`);
      return { data: {} as T, latencyMs: 0 };
    },
    async patch<T>(path: string, body: unknown) {
      calls.push(`PATCH ${path} ${JSON.stringify(body)}`);
      return { data: {} as T, latencyMs: 0 };
    },
    async delete(path: string) {
      calls.push(`DELETE ${path}`);
      return { latencyMs: 0 };
    },
  };
  return { transport, calls };
}

describe("YAML automations", () => {
  test("plan reads only, builds actions; apply sends the writes", async () => {
    const { entries, quarantined } = loadYamlAutomations(dirWith({ "sample-automation.yaml": `id: sample-automation${BASE}` }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const def = entries[0].definition;
    const read = recorder([
      { id: "u1", upn: "old@x", last: "2026-06-01T12:00:00Z" },
      { id: "u2", last: "2026-06-14T12:00:00Z" },
      { id: "u3", last: "0001-01-01T00:00:00Z" },
      { upn: "no-id@x" },
    ]);
    const plan = await def.plan(read.transport, { minDays: 1 });
    expect(read.calls).toEqual(["GET /users?$top=5&$select=id,upn,last"]);
    expect(plan.evaluatedCount).toBe(3);
    expect(plan.summary).toBe("1 of 3 idle.");
    expect(plan.actions).toEqual([
      {
        targetType: "user",
        targetId: "u1",
        targetLabel: "old@x",
        actionType: "disable_user",
        reason: "Idle 14d (min 5d)",
        beforeState: { accountEnabled: true, idle: 14 },
        rollbackPayload: { method: "PATCH", path: "/users/u1", body: { accountEnabled: true }, description: 'Re-enable "old@x"' },
      },
    ]);
    const write = recorder([]);
    const result = await def.apply(write.transport, plan.actions[0], {});
    expect(write.calls).toEqual(['PATCH /users/u1 {"accountEnabled":false}']);
    expect(result).toEqual({ afterState: { accountEnabled: false }, rollbackPayload: plan.actions[0].rollbackPayload });
  });

  test("bad files are quarantined", () => {
    const { entries, quarantined } = loadYamlAutomations(
      dirWith({
        "wrong-name.yaml": `id: sample-automation${BASE}`,
        "no-rollback.yaml": `id: no-rollback${BASE.replace(/    rollback:.*\n/, "")}`,
        "bad-computed.yaml": `id: bad-computed${BASE.replace("{ $: { field: idle } }", "{ $: { nope: idle } }")}`,
      }),
    );
    expect(entries).toEqual([]);
    expect(quarantined.map((q) => q.id).sort()).toEqual(["bad-computed", "no-rollback", "wrong-name"]);
  });

  test("inputs normalise job params", () => {
    expect(
      resolveInputs(
        { n: { number: "n", default: 9, min: 30 }, l: { list: "l", default: [] }, b: { boolean: "b", default: false }, s: { string: "s", default: "x" } },
        { n: "5", l: "a; b,\nc", b: "true", s: "  " },
      ),
    ).toEqual({ n: 30, l: ["a", "b", "c"], b: true, s: "x" });
  });
});
