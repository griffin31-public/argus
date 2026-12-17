/**
 * Try a community report without a tenant:
 *
 *   bun run report:test <id>            # community-reports/<id>.yaml
 *   bun run report:test path/to/x.yaml  # a report file anywhere
 *   bun run report:test --drafts [id]   # the drafts folder (data/community-drafts/), every draft or one
 *
 * Validates the YAML and its .md, replays the report's `fixture` (fake Graph
 * response) through the same fetch → summarize → email render a real run uses,
 * says for every row whether it is included, left out or can't be told (and
 * why), prints the test counts for the pull request, and writes the email to
 * .report-test/<id>.html.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  COMMUNITY_REPORTS_DIR,
  buildGraphRequest,
  communityDraftsDir,
  loadCommunityReports,
  materializeFixture,
  type CommunityReportEntry,
} from "@/plugins/community";
import { createFixtureTransport } from "@/services/reports/plugin-contract";
import { listReports } from "@/services/reports/registry";
import { explainCommunityRows } from "@/services/community/live-check";

const STATUS_LABEL = { included: "Included", excluded: "Left out", uncertain: "Can't tell" } as const;

const args = process.argv.slice(2);
const drafts = args.includes("--drafts");
const arg = args.find((a) => !a.startsWith("--"));
if (!arg && !drafts) {
  console.error("usage: bun run report:test <report-id | path/to/report.yaml>");
  console.error("       bun run report:test --drafts [report-id]");
  process.exit(1);
}

const isPath = !!arg && /\.ya?ml$/i.test(arg);
const dir = drafts ? communityDraftsDir() : isPath ? dirname(resolve(arg!)) : COMMUNITY_REPORTS_DIR;
const ids = arg
  ? [isPath ? basename(arg).replace(/\.ya?ml$/i, "") : arg]
  : !existsSync(dir)
    ? []
    : readdirSync(dir)
      .filter((f) => /\.ya?ml$/i.test(f))
      .map((f) => f.replace(/\.ya?ml$/i, ""))
      .sort();
if (ids.length === 0) {
  console.error(`✗ no drafts in ${dir}. Start one with  bun run report:new --drafts <id>`);
  process.exit(1);
}

// The Reporting app's read list = scopes the built-in reports already use.
const readList = new Set(
  listReports()
    .filter((r) => (r.source ?? "builtin") === "builtin")
    .flatMap((r) => r.requiredPermissions),
);
const { entries, quarantined } = loadCommunityReports(readList, dir);

let failed = 0;
for (const [i, id] of ids.entries()) {
  if (i > 0) console.log("\n" + "─".repeat(60) + "\n");
  if (!(await testOne(id))) failed += 1;
}
if (ids.length > 1) console.log(`\n${ids.length - failed} of ${ids.length} passed`);
process.exit(failed > 0 ? 1 : 0);

async function testOne(id: string): Promise<boolean> {
  const bad = quarantined.find((q) => q.id === id || q.file?.endsWith(`/${id}.yaml`) || q.file?.endsWith(`/${id}.yml`));
  if (bad) {
    console.error(`✗ ${id} is not valid yet:`);
    for (const e of bad.errors) console.error(`  - ${e}`);
    return false;
  }
  const entry = entries.find((e) => e.spec.id === id);
  if (!entry) {
    console.error(`✗ no report "${id}" in ${dir}`);
    return false;
  }
  await report(entry);
  return true;
}

async function report(entry: CommunityReportEntry): Promise<void> {
  const { spec, plugin } = entry;
  const now = new Date();
  const rows = materializeFixture(spec, now);
  const fetched = await plugin.fetch(createFixtureTransport({ params: {}, rows }), {});
  const result = explainCommunityRows(spec, fetched as Parameters<typeof explainCommunityRows>[1], now, {
    organizationName: "Contoso (fixture)",
  });

  const outDir = join(process.cwd(), ".report-test");
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, `${spec.id}.html`);
  writeFileSync(outFile, result.email.html, "utf8");

  const rule = plugin.recommendedRule;
  const { counts } = result;
  console.log(`✓ ${spec.id} v${spec.version} — ${spec.title} (by ${spec.author})`);
  console.log(`  product: ${spec.product} · severity: ${spec.severity} · licence: ${spec.license}`);
  if (spec.recipient) console.log(`  recipient: ${spec.recipient}`);
  if (spec.nextAction) console.log(`  next action: ${spec.nextAction}`);
  console.log(`  permissions: ${spec.permissions.join(", ")} (all in the Reporting app's read list)`);
  console.log(`  Graph call: GET ${buildGraphRequest(spec, now)}`);
  console.log(`  default rule: ${rule?.mode}${rule?.threshold !== undefined ? ` > ${rule.threshold}` : ""} · schedule: ${spec.schedule}`);
  console.log("");
  console.log("Rows in the fake Graph response:");
  const nameColumn = result.columns[0];
  for (const r of result.rows) {
    console.log(`  ${STATUS_LABEL[r.status].padEnd(10)} ${String(r.cells[nameColumn] ?? "—")}: ${r.reason}`);
  }
  if (counts.uncertain > 0) {
    console.log("");
    console.log(`  ! ${counts.uncertain} row(s) can't be told: a value the report tests is missing, and a real run leaves them out.`);
    console.log("    Select that field in graph.select, or test another one.");
  }
  console.log("");
  console.log("Test counts for the pull request:");
  console.log(`- Rows matched: ${counts.included}`);
  console.log(`- Rows excluded: ${counts.excluded}`);
  console.log(`- Rows uncertain (a value the report needs was missing): ${counts.uncertain}`);
  console.log("- Data: fictional fixture");
  console.log(`\nRule: ${result.rule.send ? "would send" : "would stay silent"}. ${result.rule.text}`);
  console.log("");
  console.log(`Subject: ${result.email.subject}`);
  console.log(`Email preview written to ${outFile}`);
}
