import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadYamlAutomations, resolveInputs } from "../src/plugins/yaml-automations";
import type { AutomationGraphTransport } from "../src/services/automations/types";
import { GraphApiError } from "../src/lib/errors";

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
protects: []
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

  test("lookups, stop cases, several sources, per-item actions, stats and per-item writes", async () => {
    const yaml = `id: multi-source
version: 1.0.0
title: Multi-source automation
summary: Exercises lookups, stop cases, sources and per-item actions.
category: governance
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [Group.ReadWrite.All]
protects: []
schedule: daily
recommendedMode: audit
tags: [sample]
inputs:
  keep: { list: keep }
  skipSecond: { boolean: skipSecond, default: false }
plan:
  lookups:
    names: { read: { path: /names }, key: id, ignoreCase: true, where: [{ field: name, notEmpty: true }] }
  stop:
    - { when: [{ field: lookups.names, equals: 0 }], summary: "No names." }
  sources:
    - read: { path: /groups }
      optional: true
      evaluate: [{ field: id, notEmpty: true }]
      steps:
        - stats: { kept: { count: all, where: [{ field: id, inList: input.keep }] } }
        - read: { path: "/groups/{{id}}/members", as: members, list: true, when: [{ field: stats.kept, greaterThan: 0 }] }
        - derive: [{ key: name, lookup: { table: names, key: id, pick: name, ignoreCase: true } }]
      actions:
        - forEach: members
          when: [{ field: item.id, notInList: input.keep }]
          targetType: user
          targetId: "{{id}}"
          targetLabel: "{{name}} / {{item.id}}"
          actionType: remove_member
          reason: "Not kept"
          beforeState: { member: true }
          rollback: null
          irreversible: true
          meta: { ids: ["{{item.id}}"] }
    - when: [{ field: input.skipSecond, falsy: true }]
      optional: true
      read: { path: /broken }
      action: { targetType: user, targetId: x, targetLabel: x, actionType: x, reason: x, beforeState: {}, reportOnly: true }
  summary:
    cases: [{ when: [{ field: byType.remove_member, atLeast: 2 }], text: "{{count}} removals on {{targets}} group(s)." }]
    some: "{{count}} removal."
    none: "Nothing."
apply:
  require: { when: [{ field: actionType, equals: remove_member }], message: "Only removals." }
  writes:
    - { method: DELETE, path: "/groups/{{targetId}}/members/{{item}}", forEach: meta.ids }
  afterState: { removed: true }
`;
    const { entries, quarantined } = loadYamlAutomations(dirWith({ "multi-source.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const def = entries[0].definition;
    const calls: string[] = [];
    const answers: Record<string, unknown> = {
      "/names": [{ id: "G1", name: "Group one" }, { id: "g2" }],
      "/groups": [{ id: "g1" }, { id: "" }],
      "/groups/g1/members": [{ id: "keep" }, { id: "m1" }, { id: "m2" }],
    };
    const transport = {
      async get<T>(path: string) {
        calls.push(path);
        if (path === "/broken") throw new Error("Forbidden");
        return { value: (answers[path] ?? []) as T[], latencyMs: 0 };
      },
      async getOne<T>() {
        return { data: {} as T, latencyMs: 0 };
      },
      async post<T>() {
        return { data: {} as T, latencyMs: 0 };
      },
      async patch<T>() {
        return { data: {} as T, latencyMs: 0 };
      },
      async delete(path: string) {
        calls.push(`DELETE ${path}`);
        return { latencyMs: 0 };
      },
    } as AutomationGraphTransport;
    const plan = await def.plan(transport, { keep: ["keep", "g1"] });
    expect(calls).toEqual(["/names", "/groups", "/groups/g1/members", "/broken"]);
    expect(plan.evaluatedCount).toBe(1);
    expect(plan.summary).toBe("2 removals on 1 group(s).");
    expect(plan.actions.map((a) => [a.targetLabel, a.rollbackPayload, a.irreversible])).toEqual([
      ["Group one / m1", null, true],
      ["Group one / m2", null, true],
    ]);
    calls.length = 0;
    expect(await def.apply(transport, plan.actions[0], {})).toEqual({ afterState: { removed: true }, rollbackPayload: null });
    expect(calls).toEqual(["DELETE /groups/g1/members/m1"]);
    await expect(def.apply(transport, { ...plan.actions[0], actionType: "other" }, {})).rejects.toThrow("Only removals.");

    answers["/names"] = [{ id: "g9" }];
    calls.length = 0;
    expect((await def.plan(transport, {})).summary).toBe("No names.");
    expect(calls).toEqual(["/names"]);
  });

  test("collect lists, single-object and list-field sources, per-row reads that may fail or repeat", async () => {
    const yaml = `id: rows-sources
version: 1.0.0
title: Rows and sources
summary: Exercises collect, readOne, rows and per-row read errors.
category: governance
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [Policy.Read.All]
protects: []
schedule: daily
recommendedMode: audit
tags: [sample]
inputs:
  ids: { list: ids, matches: "^p-[0-9]+$" }
plan:
  collect:
    domains: { read: { path: /organization }, value: { each: { items: domains, value: { field: item.name, format: lower } } } }
  sources:
    - rows: input.ids
      steps:
        - read: { path: "/things/{{value}}", as: thing, onError: skip }
        - read: { path: "/owners/{{thing.owner}}", as: owner, onError: empty, cache: true }
      action:
        targetType: user
        targetId: "{{value}}"
        targetLabel: "{{owner.name|nobody}}"
        actionType: check
        reason: "domains {{domainsText}}"
        beforeState: {}
        reportOnly: true
        derive: [{ key: domainsText, each: { items: lists.domains, join: "+" } }]
    - readOne: /policy
      where: [{ field: state, notEquals: on }]
      action: { targetType: conditionalAccessPolicy, targetId: "{{id}}", targetLabel: "{{id}}", actionType: enable, reason: "{{state}}", beforeState: {}, reportOnly: true }
  summary: { some: "{{count}} for {{row.value}}", none: "none" }
apply:
  writes: [{ method: PATCH, path: "/x/{{targetId}}", body: {} }]
  afterState: {}
`;
    const { entries, quarantined } = loadYamlAutomations(dirWith({ "rows-sources.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const calls: string[] = [];
    const one: Record<string, unknown> = { "/things/p-1": { owner: "o1" }, "/things/p-3": { owner: "o1" }, "/owners/o1": { name: "Olga" }, "/policy": { id: "pol", state: "off" } };
    const transport = {
      async get<T>(path: string) {
        calls.push(path);
        return { value: [{ domains: [{ name: "A.example" }, { name: "b.example" }] }] as T[], latencyMs: 0 };
      },
      async getOne<T>(path: string) {
        calls.push(path);
        if (!(path in one)) throw new Error("NotFound");
        return { data: one[path] as T, latencyMs: 0 };
      },
    } as unknown as AutomationGraphTransport;
    const plan = await entries[0].definition.plan(transport, { ids: ["p-1", "bad id", "p-2", "p-3"] });
    // Rows go through the steps one at a time; the second /owners/o1 comes from the cache.
    expect(calls).toEqual(["/organization", "/things/p-1", "/owners/o1", "/things/p-2", "/things/p-3", "/policy"]);
    expect(plan.actions.map((a) => `${a.targetId} ${a.targetLabel} ${a.reason}`)).toEqual([
      "p-1 Olga domains a.example+b.example",
      "p-3 Olga domains a.example+b.example",
      "pol pol off",
    ]);
    // No evaluate step: every row read counts (3 ids that passed the input filter + the policy).
    expect(plan.evaluatedCount).toBe(4);
    expect(plan.summary).toBe("3 for p-1");
  });

  test("a cached read that failed marks every row that reads it, not only the first", async () => {
    const yaml = `id: cached-mark
version: 1.0.0
title: Cached mark
summary: A per-row read with cache and onError mark.
category: governance
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [Policy.Read.All]
protects: []
schedule: daily
recommendedMode: audit
tags: [sample]
inputs:
  ids: { list: ids }
plan:
  rows: input.ids
  steps:
    - read: { path: "/apis/{{value}}", as: api, onError: mark, cache: true }
  action: { targetType: user, targetId: "{{value}}", targetLabel: "{{value}}", actionType: check, reason: "{{apiError|ok}}", beforeState: {}, reportOnly: true }
  summary: { some: "{{count}}", none: "none" }
apply:
  writes: [{ method: PATCH, path: "/x/{{targetId}}", body: {} }]
  afterState: {}
`;
    const { entries, quarantined } = loadYamlAutomations(dirWith({ "cached-mark.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const calls: string[] = [];
    const transport = {
      async getOne<T>(path: string) {
        calls.push(path);
        if (path === "/apis/down") throw new Error("Graph 503");
        return { data: { id: path } as T, latencyMs: 0 };
      },
    } as unknown as AutomationGraphTransport;
    const plan = await entries[0].definition.plan(transport, { ids: ["down", "up", "down"] });
    expect(calls).toEqual(["/apis/down", "/apis/up"]);
    expect(plan.actions.map((a) => `${a.targetId} ${a.reason}`)).toEqual(["down Graph 503", "up ok", "down Graph 503"]);
  });

  test("fail cases stop the plan; collect when/unique; evaluated from a list; list counts in the summary", async () => {
    const yaml = `id: fail-and-count
version: 1.0.0
title: Fail and count
summary: Exercises fail steps, collect options and the evaluated override.
category: governance
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [Group.Read.All]
protects: []
schedule: daily
recommendedMode: audit
tags: [sample]
inputs:
  names: { list: names }
plan:
  collect:
    names:
      rows: input.names
      steps:
        - fail: [{ when: [{ field: value, matches: "^bad" }], message: 'Bad name "{{value}}"' }]
    unique: { rows: input.names, value: { field: value, format: lower }, unique: true }
    people: { when: [{ field: input.names, notEmpty: true }], read: { path: /people } }
  stop:
    - { when: [{ field: counts.names, equals: 0 }], summary: "No names." }
  rows: lists.unique
  action: { targetType: user, targetId: "{{value}}", targetLabel: "{{value}}", actionType: note, reason: x, beforeState: {}, reportOnly: true }
  evaluated: lists.people
  summary: { some: "{{count}} of {{counts.names}} names, {{evaluated}} people", none: none }
apply:
  writes: [{ method: PATCH, path: "/x", body: {} }]
  afterState: {}
`;
    const { entries, quarantined } = loadYamlAutomations(dirWith({ "fail-and-count.yaml": yaml }), { now: () => NOW });
    expect(quarantined).toEqual([]);
    const def = entries[0].definition;
    const read = recorder([{ id: "p1" }, { id: "p2" }, { id: "p3" }]);
    const plan = await def.plan(read.transport, { names: ["Ann", "ann", "Bob"] });
    expect(plan.actions.map((a) => a.targetId)).toEqual(["ann", "bob"]);
    expect(plan.evaluatedCount).toBe(3);
    expect(plan.summary).toBe("2 of 3 names, 3 people");
    await expect(def.plan(read.transport, { names: ["ok", "bad-1"] })).rejects.toThrow('Bad name "bad-1"');
    read.calls.length = 0;
    expect((await def.plan(read.transport, {})).summary).toBe("No names.");
    expect(read.calls).toEqual([]);
  });
});

describe("built-in catalog folders", () => {
  test("a missing built-in automations folder is reported, not an empty catalog", async () => {
    const { loadYamlAutomations } = await import("../src/plugins/yaml-automations");
    const prev = process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR;
    process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR = "/nonexistent/argus-automations";
    try {
      const res = loadYamlAutomations();
      expect(res.entries).toEqual([]);
      expect(res.quarantined.map((q) => q.errors.join(" ")).join(" ")).toMatch(/not found/);
    } finally {
      if (prev === undefined) delete process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR;
      else process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR = prev;
    }
  });

  test("a missing built-in reports folder is reported, not an empty catalog", async () => {
    const { loadYamlReports } = await import("../src/plugins/yaml-reports");
    const prev = process.env.ARGUS_BUILTIN_REPORTS_DIR;
    process.env.ARGUS_BUILTIN_REPORTS_DIR = "/nonexistent/argus-reports";
    try {
      expect(loadYamlReports().quarantined.map((q) => q.errors.join(" ")).join(" ")).toMatch(/not found/);
    } finally {
      if (prev === undefined) delete process.env.ARGUS_BUILTIN_REPORTS_DIR;
      else process.env.ARGUS_BUILTIN_REPORTS_DIR = prev;
    }
  });
});

describe("optional reads", () => {
  // A collected list the plan relies on to spare targets (like active PIM activations):
  // an empty list here would turn every spared target into a removal.
  const yaml = `id: optional-read
version: 1.0.0
title: Optional read
summary: Removes members unless a collected list spares them.
category: governance
riskLevel: low
service: Microsoft Entra ID
icon: entra
permissions: [Group.ReadWrite.All]
protects: []
schedule: daily
recommendedMode: audit
tags: [sample]
plan:
  collect:
    spared: { optional: true, read: { path: /spared }, value: { field: id } }
  sources:
    - optional: true
      read: { path: /members }
      where: [{ field: id, notInList: lists.spared }]
      action: { targetType: user, targetId: "{{id}}", targetLabel: "{{id}}", actionType: remove_member, reason: x, beforeState: {}, rollback: null, irreversible: true }
  summary: { some: "{{count}} removal(s).", none: "Nothing." }
apply:
  writes: [{ method: DELETE, path: "/groups/g/members/{{targetId}}" }]
  afterState: { removed: true }
`;
  const failing = (failPath: string, graphStatus: number): AutomationGraphTransport =>
    ({
      async get<T>(path: string) {
        if (path === failPath) throw new GraphApiError("Graph read failed", { graphStatus });
        const rows: Record<string, unknown[]> = { "/spared": [{ id: "pim-1" }], "/members": [{ id: "pim-1" }, { id: "u-2" }] };
        return { value: (rows[path] ?? []) as T[], latencyMs: 0 };
      },
    }) as unknown as AutomationGraphTransport;
  const def = () => loadYamlAutomations(dirWith({ "optional-read.yaml": yaml }), { now: () => NOW }).entries[0].definition;

  test("a feature the tenant lacks (4xx) gives an empty list and the plan goes on", async () => {
    const plan = await def().plan(failing("/spared", 403), {});
    expect(plan.actions.map((a) => a.targetId)).toEqual(["pim-1", "u-2"]);
  });

  test("throttling or an outage fails the plan instead of acting on an empty list", async () => {
    for (const status of [429, 503]) {
      await expect(def().plan(failing("/spared", status), {})).rejects.toThrow("Graph read failed");
      await expect(def().plan(failing("/members", status), {})).rejects.toThrow("Graph read failed");
    }
  });
});
