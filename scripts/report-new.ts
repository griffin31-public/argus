/**
 * Scaffold a community report: `bun run report:new [--drafts] <kebab-case-id>`
 * Creates <id>.yaml and <id>.md from the template in community-reports/, or with
 * --drafts in the drafts folder, where Catalog → My drafts and "Check on live
 * data" see it at once. Fill in the TODOs, then run `bun run report:test`.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMUNITY_REPORTS_DIR, REPORT_RECIPIENTS, communityDraftsDir } from "@/plugins/community";
import pkg from "../package.json";

const args = process.argv.slice(2);
const drafts = args.includes("--drafts");
const id = args.find((a) => !a.startsWith("--"));
if (!id || !/^[a-z0-9][a-z0-9-]{2,48}$/.test(id)) {
  console.error("usage: bun run report:new [--drafts] <kebab-case-id>   e.g. bun run report:new --drafts stale-guest-accounts");
  process.exit(1);
}
const dir = drafts ? communityDraftsDir() : COMMUNITY_REPORTS_DIR;
const where = drafts ? dir : "community-reports";
const yamlPath = join(dir, `${id}.yaml`);
const mdPath = join(dir, `${id}.md`);
if (existsSync(yamlPath) || existsSync(mdPath)) {
  console.error(`${where}/${id}.yaml or .md already exists`);
  process.exit(1);
}
const title = id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

const yaml = `# Community report — guide: docs/04-Guides/write-a-report.md
id: ${id}
version: 1.0.0
title: ${title}
summary: TODO one sentence — what this report lists and who should act on it.
author: "@your-github-handle"
product: Entra ID            # Entra ID | Conditional Access | Exchange Online | SharePoint | OneDrive | Teams | Intune | Defender | Purview | Licensing | Groups | Microsoft 365
category: identity           # identity | security | infrastructure | custom
severity: medium             # info | low | medium | high | critical
license: Microsoft Entra ID Free
permissions:                 # must already be in the Argus Reporting app's read list
  - User.Read.All
schedule: weekly             # hourly | daily | weekly
argus: ">=${pkg.version}"           # the oldest Argus that can run this report
recipient: identity-admins   # who acts on it: ${REPORT_RECIPIENTS.join(" | ")}
headline: "{{count}} guest accounts were created this week"   # the email's headline; {{count}} = rows found
nextAction: "TODO what the recipient does for each row, e.g. Ask who invited {{displayName}} if the guest still needs access"

graph:
  path: /users               # Graph path, no query string
  filter: "userType eq 'Guest'"   # optional OData $filter; {{daysAgo:N}} = N days ago
  select: [id, displayName, createdDateTime]

# Optional checks Argus applies after Graph answers (also proven by the fixture):
# where:
#   - field: createdDateTime
#     withinDays: 7          # or: equals / notEquals / isEmpty / notEmpty / olderThanDays

columns:
  - displayName
  - field: createdDateTime
    label: Created
  - id
rowKey: id

rule:
  when: count_gt             # always | count_gt | count_changed | new_items
  threshold: 0

# Fake Graph response used by \`bun run report:test ${id}\` and CI. Use made-up data only.
fixture:
  value:
    - id: 00000000-0000-4000-8000-000000000001
      displayName: Example User
      createdDateTime: "{{daysAgo:2}}"
`;

const md = `# ${title}

## What it finds

TODO — one or two sentences: which objects show up in this report.

## Why it matters

TODO — the risk or cost if nobody looks at this.

## How to fix

1. TODO — the admin portal steps to fix or review each item.
`;

mkdirSync(dir, { recursive: true });
writeFileSync(yamlPath, yaml, "utf8");
writeFileSync(mdPath, md, "utf8");
console.log(`Created ${where}/${id}.yaml and ${where}/${id}.md`);
console.log(`Next: fill in the TODOs, then run  bun run report:test ${drafts ? "--drafts " : ""}${id}`);
if (drafts) console.log("It shows in Catalog → My drafts. Move both files to community-reports/ when you submit.");
