# Write your first Argus report in 15 minutes

You don't need to know TypeScript, Next.js or the Argus codebase. A community report is **two small files** in `community-reports/`:

| File | What goes in it |
|---|---|
| `<id>.yaml` | What to read from Microsoft Graph, which columns to show, when to alert, and a fake Graph response to test with. |
| `<id>.md` | What it finds, why it matters, how to fix it — in plain words for an admin. |

Community reports are **read-only by design**. They can only read Microsoft Graph, only with permissions the Argus Reporting app already has, and they can never change anything in a tenant. Anything that changes a tenant is an automation, which stays a maintainer-reviewed TypeScript plugin (see [automations.md](automations.md)).

You don't need a Microsoft 365 tenant to build or test one.

---

## 1. Get the code (2 min)

You need [Bun](https://bun.sh) 1.4 or later and Git.

```bash
git clone https://github.com/griffin31-public/argus.git
cd argus
git switch dev
git switch -c report/my-report-id
bun install
```

Every report is submitted from a fork, also if you can push to the Argus repository: fork it on GitHub (or `gh repo fork --remote`) and push your branch to the fork. Pull requests go to the `dev` branch of `griffin31-public/argus`.

## 2. Create the two files (1 min)

```bash
bun run report:new stale-guest-accounts
```

This creates `community-reports/stale-guest-accounts.yaml` and `community-reports/stale-guest-accounts.md` with TODOs to fill in.

## 3. Fill in the YAML (7 min)

Here is a complete, working example ([guests-invited-last-7-days.yaml](../../community-reports/guests-invited-last-7-days.yaml)):

```yaml
id: guests-invited-last-7-days        # lowercase-with-dashes, same as the file name
version: 1.0.0
title: Guests invited in the last 7 days
summary: Lists guest accounts created in the last 7 days, so someone confirms each new outside user is expected.
author: "@your-github-handle"          # you get the credit in the catalog
product: Entra ID
category: identity
severity: medium
license: Microsoft Entra ID Free
permissions:
  - User.Read.All
recipient: identity-admins             # who acts on it
headline: "{{count}} guest accounts created in the last 7 days"
nextAction: "Confirm with the person who invited {{displayName}} that the guest is expected"

graph:
  path: /users
  filter: "userType eq 'Guest' and createdDateTime ge {{daysAgo:7}}"
  select: [id, displayName, mail, createdDateTime, externalUserState]

where:                                 # optional: checks Argus applies after Graph answers
  - field: createdDateTime
    withinDays: 7

columns:
  - field: displayName
    label: Guest
  - mail
  - field: createdDateTime
    label: Invited
  - id
rowKey: id

rule:
  when: new_items

fixture:                               # a fake Graph response — made-up data only
  value:
    - id: 0b7e5d1a-0000-4000-8000-000000000001
      displayName: Dana Contractor
      mail: dana@partner.example
      createdDateTime: "{{daysAgo:1}}"
      externalUserState: PendingAcceptance
    - id: 0b7e5d1a-0000-4000-8000-000000000003
      displayName: Old Guest
      mail: old@vendor.example
      createdDateTime: "{{daysAgo:40}}"   # filtered out by `where` — proves the rule works
      externalUserState: Accepted
```

### Field reference

| Field | Required | What it is |
|---|---|---|
| `id` | yes | 3–49 chars, lowercase and dashes. Must match the file name. |
| `version` | no | Semver, default `1.0.0`. Bump it when you change the report. |
| `title` | yes | Shown in the catalog and the email subject. |
| `summary` | yes | One or two sentences: what it lists and who should act. The Catalog shows only the first one, so keep it under 170 characters (`plugin:validate` checks this). |
| `author` | yes | Your GitHub handle, starting with `@`: the account that opens the pull request (the contribution guard checks it). `@argus-maintainers` is kept for the maintainers' own reports. |
| `product` | yes | One of: `Entra ID`, `Conditional Access`, `Exchange Online`, `SharePoint`, `OneDrive`, `Teams`, `Intune`, `Defender`, `Purview`, `Licensing`, `Groups`, `Microsoft 365`. |
| `category` | yes | `identity`, `security`, `infrastructure` or `custom`. |
| `severity` | yes | `info`, `low`, `medium`, `high` or `critical`. |
| `license` | yes | The Microsoft licence the tenant needs for this data, e.g. `Microsoft Entra ID P1`. |
| `permissions` | yes | Graph application permissions. Each must already be in the Reporting app's read list (see below). |
| `graph.path` | yes | Graph path, e.g. `/users`, `/groups`, `/auditLogs/signIns`. No query string. It must be one of the supported paths, and `permissions` must include a permission that can read it (both listed in `PATH_PERMISSIONS` in `src/plugins/community.ts`). |
| `graph.api` | no | `v1.0` (default) or `beta`. |
| `graph.filter` | no | OData `$filter`. `{{daysAgo:N}}` becomes the date N days ago; `{{now}}` is now. No URLs (`://`) and no `&`, `#` or `?`. |
| `graph.select` | no | Fields to return. Keep it small. |
| `graph.expand` | no | OData `$expand`, e.g. `manager($select=id,displayName)`. Expanded data still needs a permission the app has; maintainers check this in review. |
| `graph.top` | no | Page size (Argus follows all pages). |
| `where` | no | Up to 5 checks Argus applies to each row: `equals`, `notEquals`, `isEmpty`, `notEmpty`, `withinDays`, `olderThanDays`. Use it when Graph can't filter something, e.g. "no manager". |
| `columns` | yes | 1–10 columns. A field name (`mail`, `manager.displayName`) or `{ field, label }`. |
| `rowKey` | no | One of the column fields that identifies a row across runs (usually `id`). Required with `rule.when: new_items`. |
| `rule.when` | no | Default alert rule when an admin enables the report: `always`, `count_gt` (with `threshold`), `count_changed`, `new_items`. Default: `count_gt` 0. |
| `schedule` | no | `hourly`, `daily` or `weekly` (default). |
| `tags` | no | Up to 8 search tags. |
| `recipient` | no | Who acts on it: `identity-admins`, `security`, `helpdesk`, `it-operations` or `management`. A role, never an address. |
| `headline` | no | The email's headline (5–120 chars): what was found, in plain words, e.g. `"{{count}} enabled accounts have no manager"`. `{{count}}` is the number of rows found and the only placeholder allowed. Without it the email says "<title>: N found". |
| `nextAction` | no | One sentence (3–200 chars): what the recipient does for each row. Argus fills it in per row as a last **What to do** column, in Argus and in the email. `{{field}}` must be one of the column fields, and no column may be labelled "What to do". |
| `argus` | no | The oldest Argus that can run the report, e.g. `">=0.9.0"`. `report:new` fills in the version you have. |
| `contributors` | no | Up to 10 more GitHub handles (`@handle`) who helped. |
| `fixture.value` | yes | A fake Graph response: the rows Graph would return. Made-up data only, never real tenant data. |

### Which permissions can I use?

Only permissions the Argus Reporting app already has. Run `bun run docs:catalog` and look at **Application permissions (union)** in [report-catalog.md](report-catalog.md), or just run `bun run report:test` — it tells you if a permission is not allowed. If your report really needs a new permission, open a **Report idea** issue first so the maintainers can decide.

## 4. Write the .md (3 min)

It must have these three headings (CI checks them):

```markdown
# Guests invited in the last 7 days

## What it finds
Guest accounts created in the last 7 days.

## Why it matters
Every guest is an outside identity that can reach Teams and SharePoint…

## How to fix
1. Open each guest in the Microsoft Entra admin center → Users…
```

See [guests-invited-last-7-days.md](../../community-reports/guests-invited-last-7-days.md) for a full example.

The .md becomes the report's page on the Argus website (`argus.griffin31.com/catalog/reports/<id>`). The email doesn't repeat it: it shows your `headline`, the rows, and a **Why it matters and what to do** link to that page.

## 5. Test it without a tenant (1 min)

```bash
bun run report:test stale-guest-accounts
```

It checks your YAML and .md, runs the report against your fake response through the same code that sends real emails, and prints:

- the exact Graph call it will make (paste it into [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer) to try it on a test tenant),
- every row of your fake response as **Included**, **Left out** or **Can't tell** (left out only because a value is missing), with the reason,
- the test counts to paste into the pull request,
- the email subject,
- the path to an HTML preview of the email (`.report-test/<id>.html`) — open it in a browser.

If something is wrong, it says exactly what, e.g. `permission "Mail.Read.All" is not in the Reporting app's read list`.

### Optional: check it on your own tenant

If you run Argus from this checkout, start the report in its drafts folder, `data/community-drafts/` (with Docker that is the `./data` folder next to `docker-compose.yml`), instead of `community-reports/`:

```bash
bun run report:new --drafts stale-guest-accounts
```

A report you already started can be copied there instead: `cp community-reports/stale-guest-accounts.* data/community-drafts/`.

Open **Catalog** and choose **My drafts** (next to the tabs; it shows only when the folder has drafts). Open your draft and choose **Check on live data**: Argus runs it once with the Reporting app and shows every row as **Included**, **Left out** or **Can't tell** (left out only because a value is missing), with the reason. It only reads: nothing is saved, no report is added and no email is sent. If the draft has problems, the panel lists them with their line numbers instead.

Edit the draft until the rows look right; Argus reads it again each time. `bun run report:test --drafts` runs the same checks on every draft in the folder (`--drafts <id>` for one). When you are ready to submit, copy the two files into `community-reports/` (`cp data/community-drafts/stale-guest-accounts.* community-reports/`), or copy the prompt under **Submit to Argus** in the draft's panel to your coding agent: it opens the pull request for you with the contributor skill. Argus itself never touches GitHub.

Keep the draft after you submit. Put the pull request link in `data/community-drafts/stale-guest-accounts.pr` (one line; the agent does this for you) and the draft shows **Submitted** with the link, while jobs scheduled from it keep running. Once the report is in an Argus release you install, at the draft's version or newer, the draft shows **In the catalog now** with **Move to catalog**: its jobs switch to the catalog report and keep their run history, and the draft's files are deleted. A change to a report that is already in the catalog must bump `version`, or Argus can't tell your draft from the old one.

A draft never runs on its own. To use one before it is in a release, an admin chooses **Schedule as a job** in its panel: the job (shown as "Draft: <title>") runs the draft straight from its file, so each run picks up your latest edits. Its email has no website link yet. If the draft is deleted or stops passing its checks, the job's runs fail and say why.

## 6. Run the checks and open a pull request (1 min)

```bash
bun run plugin:validate
bun test tests/community-reports.test.ts
```

Run `bun run docs:catalog` so the catalog lists your report, then commit the two files and the updated `docs/04-Guides/report-catalog.md` (signed off: `git commit -s`). Nothing else: CI rejects a report pull request that changes other files. Push your branch and open a pull request to `dev`. The template asks five questions about who the report is for and the test counts `report:test` printed (counts only, never names or IDs from your tenant). A maintainer reviews every report before it ships.

---

## Use an AI assistant

Copy this prompt into Claude, ChatGPT, Copilot or any coding agent opened in your Argus checkout. Replace the first line with your idea.

```text
I want an Argus community report that: <describe what it should find, e.g. "lists
app registrations whose owners are all disabled users">.

Rules (follow exactly):
- First read docs/04-Guides/report-catalog.md and community-reports/ and tell me
  which existing report is closest to my idea, or suggest gaps if I have no idea yet.
- Before writing anything, ask me the five questions from
  .github/PULL_REQUEST_TEMPLATE.md and use my answers; don't guess them. If an
  existing report already covers my idea, tell me instead of building it.
- If you can load skills, use the argus-community-report skill in .claude/skills/.
- Read docs/04-Guides/write-a-report.md and the two examples in community-reports/.
- Create exactly two files: community-reports/<id>.yaml and community-reports/<id>.md.
  Do not change any other file.
- The report is read-only. Use only Graph GET paths and only permissions that
  `bun run report:test <id>` accepts. Never add automation, action or write fields.
- Use Microsoft Learn (learn.microsoft.com/graph) to confirm the Graph path, the
  $filter operators the property supports, and the least-privileged application
  permission. If Graph can't filter something, use `where` instead.
- Set `license` to the licence Microsoft documents for this data.
- The fixture is made-up data only (example.com / *.example domains, fake GUIDs).
  Include at least one row that should be filtered out, to prove the rule works.
- The .md has the headings "## What it finds", "## Why it matters", "## How to fix".
  "How to fix" gives admin-portal steps only.
- Set `recipient` and `nextAction` from my answers: who acts on it, and what they
  do for each row.
- Run `bun run report:test <id>` and `bun run plugin:validate` and fix every error
  until both pass. Show me the report:test output.
- Check it against the template's review standard, point by point, and tell me
  what fails.
- When I say submit: branch from dev, run bun run docs:catalog, commit the two
  files and docs/04-Guides/report-catalog.md (git commit -s),
  fill in the template with my five answers and the test counts report:test
  printed, show me the body, and open the pull request to dev only after I say yes.
```

---

## FAQ

**Can a YAML report change something in my tenant?** No. The loader rejects any write permission, any permission the Reporting app doesn't already have, and any automation-like field. It only ever does a Graph GET.

**My Graph query needs `ConsistencyLevel: eventual` / `$count` (advanced queries).** Not supported in YAML yet. Use a simpler `filter` plus `where`, or open a Report idea issue.

**My Graph path isn't supported.** `report:test` says so. Open a **Report idea** issue with the path you need, and a maintainer will add it.

**My report needs logic YAML can't express (joins, scoring, several calls).** Open a **Report idea** issue and describe it. Built-in reports and automations are built by the maintainers only, so pull requests from outside contributors that add automations, TypeScript code or any write action won't be accepted.

**Where does my report show up?** In the Argus catalog with a *Community report* badge and your GitHub handle, and in [report-catalog.md](report-catalog.md) under *Community reports*.
