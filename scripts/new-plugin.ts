import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Scaffold a built-in report (`reports/<id>.yaml`) or automation (`automations/<id>.yaml`).
 * Both only wire the shared tools in src/plugins/tools/ together; the templates pass
 * `bun run plugin:validate` and the contract tests as they are.
 */
const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("--"));
const kind = args.find((a) => a.startsWith("--kind="))?.split("=")[1] ?? "report";
const category =
  args.find((a) => a.startsWith("--category="))?.split("=")[1] ?? (kind === "automation" ? "identity" : "security");

const REPORT_CATEGORIES = ["identity", "security", "infrastructure", "custom"];
const AUTOMATION_CATEGORIES = ["conditional-access", "identity", "security", "licensing", "governance", "devices"];

if (!id || !/^[a-z0-9][a-z0-9-]{2,48}$/.test(id) || !["report", "automation"].includes(kind)) {
  console.error(
    "Usage: bun run plugin:new <kebab-case-id> [--kind=report|automation] [--category=...]\n" +
      `  report categories:     ${REPORT_CATEGORIES.join(" | ")}\n` +
      `  automation categories: ${AUTOMATION_CATEGORIES.join(" | ")}`,
  );
  process.exit(1);
}

const categories = kind === "automation" ? AUTOMATION_CATEGORIES : REPORT_CATEGORIES;
if (!categories.includes(category)) {
  console.error(`Invalid ${kind} category "${category}". Must be one of: ${categories.join(", ")}.`);
  process.exit(1);
}

const dir = join(process.cwd(), kind === "automation" ? "automations" : "reports");
const file = join(dir, `${id}.yaml`);
if (existsSync(file)) {
  console.error(`Already exists: ${file}`);
  process.exit(1);
}

const title = id
  .split("-")
  .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  .join(" ");

const report = `id: ${id}
version: 1.0.0
title: ${title}
summary: Describe what Microsoft 365 signal this report tracks.
category: ${category}
service: Microsoft 365
icon: graph
metrics:
  - Total records
  - Named records
permissions:
  - Directory.Read.All
schedule: weekly
group: Argus - M365 Operations
tags:
  - ${category}
graph:
  path: /organization
  select: [id, displayName]
  top: 100
stats:
  totalRecords: { count: all }
  namedRecords: { count: all, where: [{ field: displayName, notEmpty: true }] }
columns:
  - { key: id, field: id }
  - { key: name, field: displayName, default: "—" }
rowKey: "{{id}}"

fixture:
  value:
    - { id: sample-1, displayName: Sample Item }
`;

const automation = `id: ${id}
version: 1.0.0
title: ${title}
# Rules (checked by plugin:validate and the automation contract in CI):
#  - plan only reads; every write lives in apply.writes;
#  - every action has a rollback, or says irreversible: true / reportOnly: true;
#  - permissions lists every Graph application permission used (read + write);
#  - riskLevel high must recommend audit; privileged scopes can't be low.
summary: Describe what this automation changes in the tenant, which objects it targets and how to undo it.
category: ${category}
riskLevel: high
service: Microsoft Entra ID
icon: entra
permissions: [User.ReadWrite.All, GroupMember.Read.All]
# Accounts on the protected list in Settings are never changed: users, apps, breakGlass, or [] for none.
protects: [users]
schedule: weekly
recommendedMode: audit
tags: [${category}]
# pairedReport: <report id from the catalog this automation acts on>
params:
  - key: excludedUpns
    label: Excluded accounts
    type: string_list
    description: User principal names that are never changed.
    defaultValue: []
inputs:
  excluded: { list: excludedUpns }
plan:
  read:
    path: /users
    filter: userType eq 'Guest' and accountEnabled eq true
    select: [id, userPrincipalName, accountEnabled]
    top: 999
  evaluate:
    - { field: id, notEmpty: true }
    - { field: userPrincipalName, notInList: input.excluded, ignoreCase: true }
  action:
    targetType: user
    targetId: "{{id}}"
    targetLabel: { $: { fields: [userPrincipalName, id] } }
    actionType: disable_user
    reason: Replace with the condition this automation enforces
    beforeState: { accountEnabled: true }
    plannedAfterState: { accountEnabled: false }
    rollback:
      method: PATCH
      path: "/users/{{id}}"
      body: { accountEnabled: true }
      description: 'Re-enable "{{@targetLabel}}"'
  summary:
    some: "{{count}} account(s) to change."
    none: Nothing to change.
apply:
  writes:
    - { method: PATCH, path: "/users/{{targetId}}", body: { accountEnabled: false } }
  afterState: { accountEnabled: false }
`;

writeFileSync(file, kind === "automation" ? automation : report, "utf8");
console.log(
  `[plugins] Scaffolded ${kind === "automation" ? "automations" : "reports"}/${id}.yaml.\n` +
    `Edit it, add a golden scenario in tests/golden/${kind === "automation" ? "automation" : "report"}-scenarios.ts, then run: bun run plugin:validate && bun test`,
);
