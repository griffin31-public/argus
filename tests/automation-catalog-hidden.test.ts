import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolSet } from "ai";

const dir = mkdtempSync(join(tmpdir(), "argus-auto-hidden-"));
process.env.ARGUS_DB_PATH = join(dir, "test.db");
process.env.ARGUS_MASTER_KEY = "5".repeat(64);

const { useRetiredFixtures } = await import("./fixtures/retired-catalog/use");
const fixtures = await useRetiredFixtures();
const { runMigrations } = await import("../src/db/migrate");
const { closeDb } = await import("../src/db/client");
const { automationPoliciesDao } = await import("../src/db/dao/automations");
const { agentRunsDao, agentProposalsDao } = await import("../src/db/dao/agents");
const { AUTOMATION_SOLUTION_PACKS, getAutomation, listAutomations, listCatalogAutomations } = await import(
  "../src/services/automations/registry"
);
const { requiredAutomationScopes } = await import("../src/services/graph/automation-client");
const { buildAgentTools } = await import("../src/services/agents/tools");
const { agentsService, decideProposal } = await import("../src/services/agents/service");
const createRoute = await import("../src/app/api/automations/route");
const policyRoute = await import("../src/app/api/automations/[id]/route");
const catalogRoute = await import("../src/app/api/automations/catalog/route");

beforeAll(() => runMigrations());
afterAll(async () => {
  await fixtures.restore();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/**
 * Retirement contract, as for reports (tests/catalog-hidden.test.ts): a `hidden`
 * automation is removed from every new-policy surface but stays resolvable, so
 * saved policies keep running and can be rolled back. The built-in catalog has
 * no retired automation now, so these tests add one from tests/fixtures/retired-catalog.
 */
const RETIRED = ["retired-example-automation"];
const retired = RETIRED[0]!;
const offered = listCatalogAutomations()[0]!.id;

const req = (method: string, body: unknown) =>
  new Request("http://x", { method, headers: { "content-type": "application/json", "x-argus-user": "alice" }, body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const exec = (t: ToolSet[string] | undefined, input: unknown) =>
  (t!.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "t", messages: [] });

function savedPolicy(automationType: string) {
  return automationPoliciesDao.create({ name: "Saved", automationType, mode: "audit", params: {}, scheduleType: "manual", status: "active" });
}

describe("registry", () => {
  test("the built-in catalog has no retired automation", async () => {
    const { reloadAutomations } = await import("../src/services/automations/registry");
    const saved = process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR;
    delete process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR;
    try {
      reloadAutomations();
      expect(listAutomations().filter((a) => a.hidden)).toEqual([]);
      expect(getAutomation(retired)).toBeUndefined();
    } finally {
      process.env.ARGUS_BUILTIN_AUTOMATIONS_DIR = saved;
      reloadAutomations();
    }
  });

  test("a retired automation still resolves for saved policies", () => {
    expect(getAutomation(retired)?.hidden).toBe(true);
    expect(listAutomations().some((a) => a.id === retired)).toBe(true);
  });

  test("hidden set is exactly the recorded retirees (no accidental hides)", () => {
    expect(listAutomations().filter((a) => a.hidden).map((a) => a.id).sort()).toEqual(RETIRED);
    const catalogIds = new Set(listCatalogAutomations().map((a) => a.id));
    expect(listAutomations().filter((a) => !catalogIds.has(a.id)).map((a) => a.id).sort()).toEqual(RETIRED);
  });

  test("no solution pack offers a retired automation", () => {
    for (const p of AUTOMATION_SOLUTION_PACKS) for (const id of p.automationIds) expect(getAutomation(id)?.hidden).toBeFalsy();
  });

  test("consent scopes still cover retired automations", async () => {
    const scopes = await requiredAutomationScopes();
    for (const p of getAutomation(retired)!.requiredPermissions) expect(scopes).toContain(p);
  });
});

describe("policy API", () => {
  test("creating a new policy for a retired automation is refused", async () => {
    const res = await createRoute.POST(req("POST", { name: "x", automationType: retired, scheduleType: "manual" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/retired/);
  });

  test("switching a policy to a retired automation is refused; a saved one can still be edited", async () => {
    const other = savedPolicy(offered);
    const switched = await policyRoute.PUT(req("PUT", { automationType: retired }), ctx(other.id));
    expect(switched.status).toBe(400);

    const saved = savedPolicy(retired);
    const renamed = await policyRoute.PUT(req("PUT", { name: "Renamed", automationType: retired }), ctx(saved.id));
    expect(renamed.status).toBe(200);
    expect(automationPoliciesDao.findById(saved.id)?.name).toBe("Renamed");
  });

  test("the catalog API lists a retired automation only while it has policies, flagged hidden", async () => {
    for (const p of automationPoliciesDao.findAll()) automationPoliciesDao.delete(p.id);
    const items = async () =>
      ((await (await catalogRoute.GET()).json()).data.items as { id: string; hidden?: boolean; policies: unknown[] }[]);
    expect((await items()).some((i) => i.id === retired)).toBe(false);
    expect((await items()).find((i) => i.id === offered)?.hidden).toBeUndefined();

    savedPolicy(retired);
    const item = (await items()).find((i) => i.id === retired);
    expect(item?.hidden).toBe(true);
    expect(item?.policies).toHaveLength(1);
  });
});

describe("AI investigations", () => {
  const baseInput = {
    name: "Proposer",
    description: "",
    instructions: "Look at guest accounts and suggest fixes.",
    tools: ["propose_automation" as const],
    reportIds: [],
    maxSteps: 8,
    scheduleType: "manual" as const,
    schedulePreset: null,
    cronExpression: null,
    status: "active" as const,
  };

  test("list_automations leaves retired ones out and propose_automation refuses them", async () => {
    const agent = agentsService.create(baseInput, "alice");
    const run = agentRunsDao.start({ agentId: agent.id, trigger: "manual", triggeredBy: "alice", provider: "ollama", model: "llama3" });
    const tools = buildAgentTools({
      runId: run.id,
      agentId: agent.id,
      tools: ["propose_automation"],
      reportIds: [],
      transport: {} as never,
      steps: [],
    });
    const listed = (await exec(tools.list_automations, {})) as { id: string }[];
    expect(listed.some((a) => a.id === retired)).toBe(false);
    expect(listed.some((a) => a.id === offered)).toBe(true);

    const refused = (await exec(tools.propose_automation, { automationId: retired, params: {}, reason: "evidence" })) as { error?: string };
    expect(refused.error).toMatch(/Unknown automation/);
    expect(agentProposalsDao.list("pending").some((p) => p.automationType === retired)).toBe(false);
  });

  test("an older pending suggestion for a retired automation can't be approved", async () => {
    const agent = agentsService.create({ ...baseInput, name: "Older" }, "alice");
    const run = agentRunsDao.start({ agentId: agent.id, trigger: "manual", triggeredBy: "alice", provider: "ollama", model: "llama3" });
    const p = agentProposalsDao.create({ runId: run.id, agentId: agent.id, automationType: retired, params: {}, reason: "Because" });
    const before = automationPoliciesDao.findAll().length;
    await expect(decideProposal(p.id, "approve", "admin", { startAudit: async () => undefined })).rejects.toThrow(/no longer in the catalog/);
    expect(automationPoliciesDao.findAll().length).toBe(before);
  });
});
