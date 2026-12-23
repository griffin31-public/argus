import { appendFileSync, existsSync, readdirSync } from "node:fs";
import {
  DECLARATIVE_EXAMPLES_DIR,
  collectDeclarativeDirTargets,
  collectRegistryTargets,
  runContracts,
  type PluginContractResult,
} from "@/services/reports/plugin-contract";
import { listReports } from "@/services/reports/registry";
import { COMMUNITY_REPORTS_DIR } from "@/plugins/community";
import { loadYamlReports } from "@/plugins/yaml-reports";
import { getQuarantinedAutomations, listAutomations } from "@/services/automations/registry";
import { runAutomationContracts } from "@/services/automations/contract";
import { firstSentenceProblem } from "@/lib/catalog-items";
import { checkGraphFieldsInDirs } from "@/plugins/graph-schema/check";
import { loadDriftPacks } from "@/plugins/yaml-drift-packs";

/**
 * CI plugin gate (`bun run plugin:validate`). Every rule lives in the shared
 * `src/services/reports/plugin-contract.ts` module (also used by
 * `tests/plugin-contract.test.ts`). Covers:
 *  - built-in YAML reports in ./reports (schema; a bad file is quarantined and fails here),
 *  - the fixture contract for EVERY report the runtime registry exposes
 *    (built-ins + declarative plugins from ARGUS_PLUGINS_DIR / ./data/plugins),
 *  - community YAML reports in ./community-reports (schema, read list, .md doc, fixture),
 *  - the shipped declarative examples in ./examples/plugins,
 *  - every Graph read and write in those YAML folders against Microsoft's Graph types (src/plugins/graph-schema).
 */

async function main() {
  const errors: string[] = [];

  const builtinIds = new Set(
    listReports()
      .filter((r) => (r.source ?? "builtin") === "builtin")
      .map((r) => r.id),
  );

  // 2b. Community reports: every <id>.md needs its <id>.yaml (the loader checks the reverse)
  if (existsSync(COMMUNITY_REPORTS_DIR)) {
    const files = readdirSync(COMMUNITY_REPORTS_DIR);
    for (const f of files) {
      if (!f.endsWith(".md") || f === "README.md") continue;
      const stem = f.slice(0, -3);
      if (!files.includes(`${stem}.yaml`) && !files.includes(`${stem}.yml`)) {
        errors.push(`community-reports/${f}: no matching ${stem}.yaml`);
      }
    }
  }

  // 3. Contract for every registered report (built-in + runtime declarative)
  const registry = collectRegistryTargets();
  errors.push(...registry.errors);
  const registryRun = await runContracts(registry.targets);
  errors.push(...registryRun.errors);

  // 4. Shipped declarative examples (contract parity + no collision with built-ins)
  const examples = collectDeclarativeDirTargets(DECLARATIVE_EXAMPLES_DIR);
  errors.push(...examples.errors);
  const exampleRun = await runContracts(examples.targets);
  errors.push(...exampleRun.errors);
  for (const r of exampleRun.results) {
    if (builtinIds.has(r.id)) errors.push(`${r.label}: example id "${r.id}" collides with a built-in report`);
  }

  const results: PluginContractResult[] = [...registryRun.results, ...exampleRun.results];
  const status = (r: PluginContractResult) => (r.errors.length === 0 ? "PASS" : "FAIL");

  console.log(
    `[plugins] Validated ${results.length} report plugin(s) ` +
      `(built-in YAML: ${loadYamlReports().entries.length}, ` +
      `declarative examples: ${exampleRun.results.length}).`,
  );
  for (const r of results) {
    const scopes = r.requiredPermissions.join(", ") || "none";
    console.log(
      `  ${status(r) === "PASS" ? "✓" : "✗"} ${r.id.padEnd(28)} v${r.version.padEnd(8)} ${r.category.padEnd(15)} ${r.source.padEnd(11)} [${scopes}]`,
    );
  }

  const ghSummary = process.env.GITHUB_STEP_SUMMARY;
  if (ghSummary) {
    const md = [
      `## Argus Report Plugins Security & Contract Check (${results.length} plugins)`,
      "",
      "| Plugin ID | Source | Version | Category | Read-Only Scopes | Status |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
      ...results.map(
        (r) =>
          `| \`${r.id}\` | ${r.source} | ${r.version} | ${r.category} | \`${r.requiredPermissions.join(", ") || "none"}\` | ${status(r)} |`,
      ),
      "",
    ].join("\n");
    appendFileSync(ghSummary, md, "utf8");
  }

  // Automation plugins: the same idea — one shared contract (src/services/automations/contract.ts).
  // Drift packs (./drift-packs): schema only; a bad file is quarantined and fails here.
  const driftPacks = loadDriftPacks();
  for (const q of driftPacks.quarantined) errors.push(`${q.file ?? q.id}: quarantined (${q.errors.join("; ")})`);
  console.log(`\n[plugins] ${driftPacks.entries.length} drift pack(s)`);

  for (const q of getQuarantinedAutomations()) errors.push(`${q.file ?? q.id}: quarantined (${q.errors.join("; ")})`);
  const automationResults = await runAutomationContracts(listAutomations());
  console.log(`\n[plugins] ${automationResults.length} automation plugin(s):`);
  for (const r of automationResults) {
    console.log(`  ${r.errors.length ? "✗" : "✓"} ${r.id}`);
    for (const e of r.errors) errors.push(`automation ${r.id}: ${e}`);
  }
  if (ghSummary) {
    appendFileSync(
      ghSummary,
      [
        `## Argus Automation Plugins Contract Check (${automationResults.length} automations)`,
        "",
        "| Automation ID | Status |",
        "| :--- | :--- |",
        ...automationResults.map((r) => `| \`${r.id}\` | ${r.errors.length ? "FAIL" : "PASS"} |`),
        "",
      ].join("\n"),
      "utf8",
    );
  }

  // The Catalog shows only the first sentence of a summary, so it must be short.
  for (const r of listReports()) {
    const source = r.source ?? "builtin";
    const problem = source === "declarative" ? null : firstSentenceProblem(r.description, source);
    if (problem) errors.push(`${source === "community" ? "community report" : "report"} ${r.id}: ${problem}`);
  }
  for (const a of listAutomations()) {
    const problem = firstSentenceProblem(a.description, "builtin");
    if (problem) errors.push(`automation ${a.id}: ${problem}`);
  }

  // Graph fields: every select, and every write body, in reports/, automations/ and community-reports/
  // must exist on its Graph type (beta types for `api: beta`).
  const graphCheck = checkGraphFieldsInDirs(process.cwd());
  console.log(`\n[plugins] ${graphCheck.reads} Graph read(s) and ${graphCheck.writes} write(s) checked against Microsoft Graph types.`);
  errors.push(...graphCheck.errors);

  if (errors.length > 0) {
    console.error("\n[plugins] Validation FAILED:");
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
}

await main();
