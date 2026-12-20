---
name: argus-community-report
description: Build an Argus community report — a read-only YAML + Markdown report in community-reports/ — from an idea to a passing `bun run report:test` and `bun run plugin:validate`, then the pull request to `dev`. Use when a contributor (or an agent working for one) wants to add a new report to Argus, or fix a community report that fails its checks.
---

# Building an Argus community report

A community report is two files you write in `community-reports/`. When you submit, the regenerated `docs/04-Guides/report-catalog.md` goes in the pull request with them (step 7); nothing else does:

| File | What goes in it |
|---|---|
| `<id>.yaml` | Metadata, one Microsoft Graph GET, optional `where` checks, columns, a default alert rule and a fake Graph response (`fixture`). |
| `<id>.md` | What it finds, why it matters, how to fix it, in plain words for an admin. |

This is the only plugin path open to outside contributors. Built-in reports, automations and anything that changes a tenant are maintainer-only (see the end of this file).

The full field reference is in `docs/04-Guides/write-a-report.md`. Read it, and the two examples (`community-reports/guests-invited-last-7-days.*`, `community-reports/users-without-manager.*`), before writing anything.

## The safety rules (the loader enforces them, never work around them)

1. **Read-only.** A report only ever does one Graph GET. Only `*.Read.*` permissions.
2. **Existing permissions only.** Every entry in `permissions` must already be used by a built-in report (the Reporting app's read list). `report:test` tells you if one isn't. Need a new one? Stop and suggest a **Report idea** issue instead.
3. **Path matches permissions.** `graph.path` must start with a prefix in `PATH_PERMISSIONS` (`src/plugins/community.ts`), and `permissions` must include one of the scopes listed for that prefix. No query string in `path`.
4. **No action-like keys anywhere in the YAML:** `automation(s)`, `action(s)`, `remediate`, `remediation`, `write`, `method`, `body`. Not even as a comment-like field.
5. **Filters are plain OData.** No URLs (`://`) and no `&`, `#` or `?` in `filter`. Use `{{daysAgo:N}}` / `{{now}}` for dates.
6. **The `.md` has the three headings** `## What it finds`, `## Why it matters`, `## How to fix`, and no `TODO` left in it (the YAML title/summary can't contain `TODO` either).
7. **Fake data only** in `fixture`: `*.example` domains, made-up GUIDs, no real tenant names, users or IDs.
8. **Touch only your two files.** Don't edit `src/`, `PATH_PERMISSIONS`, tests or other reports unless a maintainer asked for it. The one other file in your pull request is the catalog that `bun run docs:catalog` regenerates (step 7); don't edit it by hand.

If the idea can't be done within these rules (needs a write, a new permission, several Graph calls, joins, scoring, `$count`/`ConsistencyLevel: eventual`), don't force it. Tell the user it needs a **Report idea** issue, and say why.

## Workflow

### 0. Know what Argus already has

Before discussing the idea, read what exists, so you can recommend instead of only transcribing:

- `docs/04-Guides/report-catalog.md`: every built-in report by area (Identity, Exchange, SharePoint, Devices, ...), with its id and the question it answers.
- `community-reports/*.yaml`: the community reports (`title` and `summary` say what each covers).
- Open report ideas, if `gh` works here: `gh issue list --label "report idea" --state open`. An idea someone already asked for is a good one to build.

Use this in two ways. When the user's idea overlaps a report, say which one, what it already covers and what it doesn't. Then help them choose: drop it, narrow it to the gap, or suggest a change to the existing report in an issue. Names can mislead, so compare what each report answers, not just titles (`inactive-guest-users` already covers guests who haven't signed in for 90 days). When the user has no idea yet, or asks what would be worth building, suggest two or three gaps. Good gaps are an area with few reports, a question an admin asks often that no report answers, or an open report idea. Each must fit the safety rules below: one Graph GET with permissions Argus already holds.

### 1. Pin down the idea with the five questions

The pull request template asks five questions, and maintainers judge the report by the answers. Ask them now, before any YAML, because they decide what you build: who receives it becomes `recipient`, what they do becomes `nextAction`, when Argus stays silent becomes the alert rule. Use the user's own words; offer a suggestion when they're unsure, but don't answer for them.

1. What real problem does this solve?
2. Who should receive it? (identity admins, security, helpdesk, IT operations or management)
3. What should that person do when they get it?
4. When should Argus stay silent?
5. Why isn't an existing report enough? You already know the catalog from step 0, so name the closest report and help the user say what this one adds.

Keep the answers: the submit step reuses them. Then decide:

- `id`: 3–49 chars, lowercase-with-dashes (e.g. `stale-guest-accounts`).
- The Graph path, and the property you filter on.
- The alert rule: `new_items` (needs `rowKey`), `count_gt` with `threshold`, `count_changed`, or `always`.

### 2. Check Graph on Microsoft Learn

Before writing YAML, confirm on learn.microsoft.com/graph (Microsoft Learn MCP if available):

- The resource path, and whether it's `v1.0` or only `beta`.
- Which `$filter` operators the property supports. If Graph can't filter it (for example "has no manager"), plan a `where` check instead.
- The least-privileged **application** permission. Then check it's in the read list: `bun run docs:catalog` and look at *Application permissions (union)* in `docs/04-Guides/report-catalog.md`, or just run `report:test` later.
- The licence Microsoft documents for this data (for `license`).

### 3. Scaffold

Ask the user whether they run Argus from this checkout (from source, or Docker with `./data` here). If they do, work in the drafts folder, so they can check the report on their own tenant at any point without copying:

```bash
bun run report:new --drafts <id>   # data/community-drafts/<id>.yaml and .md; shows in Catalog → My drafts
bun run report:new <id>            # community-reports/<id>.yaml and .md, when they don't run Argus here
```

If Argus runs from another folder, set `ARGUS_COMMUNITY_DRAFTS_DIR` to its drafts folder. Both create the two files with TODOs. With `--drafts`, every later `report:test <id>` is `report:test --drafts <id>`.

### 4. Fill in the YAML

- `author`: the contributor's GitHub handle (`@handle`), not the placeholder. Ask the user for it. Don't take it from `git log` or `gh`: the checkout may belong to someone else, and the handle is the contributor's credit. It must be the account that opens the pull request: the contribution guard fails a report whose author is someone else or `@argus-maintainers`.
- `recipient`: the answer to question 2, as one of `identity-admins`, `security`, `helpdesk`, `it-operations`, `management`.
- `nextAction`: the answer to question 3 as one sentence about one row, e.g. `Confirm with the person who invited {{displayName}} that the guest is expected`. `{{field}}` must be a column field. `report:new` leaves a TODO here, and `report:test` fails until it is replaced.
- `headline`: the email's headline, what was found in plain words, e.g. `"{{count}} enabled accounts have no manager"`. `{{count}}` is the only placeholder. Don't repeat "why it matters" here: the email links to the report's page on the Argus website, built from the `.md`.
- `rule`: from question 4. "Silent when nothing new" is `new_items`; "silent when there are none" is `count_gt` with `threshold: 0`.
- `argus`: leave what `report:new` wrote (the oldest Argus that can run the report).
- `permissions`: the one least-privileged read scope that matches `graph.path`.
- `graph.select`: only the fields you show or check. Every field in it must appear in `columns`, a `where` check, `rowKey` or `{{field}}` in `nextAction`; drop the rest before you test. Reviewers fail reports that read more than they show.
- `graph.expand`: only when needed, and the expanded data must be readable with a permission the app has.
- `where`: up to 5 checks (`equals`, `notEquals`, `isEmpty`, `notEmpty`, `withinDays`, `olderThanDays`).
- `columns`: 1–10, unique. Include the field you use as `rowKey` (usually `id`).
- `fixture.value`: 2–4 fake rows, shaped like what Graph returns *after* `filter` and `select` (the test replays them as-is; `graph.filter` is not applied to the fixture). If you use `where`, **include at least one row that `where` drops**, so the test proves the check works. Use `"{{daysAgo:N}}"` for dates so the fixture never goes stale.
- Missing values: a `where` check can't decide a row whose field is empty or absent (a guest who never signed in has no `signInActivity`). Such a row is left out of the email and shows as **Can't tell** in `report:test` and the live check; community reports can't keep it the way some built-in reports do. Decide with the user whether that's acceptable. Say in the `.md` under "What it finds" which rows the report can't see; if they matter most, it may need a built-in report (a Report idea issue). Put one such row in the fixture, so the test shows what happens to it.

### 5. Write the .md

```markdown
# <Title, same as the YAML>

## What it finds
One or two sentences.

## Why it matters
The risk in plain words: what goes wrong if nobody acts.

## How to fix
1. Admin-portal steps only (Microsoft Entra admin center → …). No scripts that change the tenant.
```

An optional `## Notes` section can name the permission and licence.

### 6. Test until green

```bash
bun run report:test <id>
```

Fix every error it prints and run it again. A passing run shows the Graph call, every fixture row as Included, Left out or Can't tell with the reason, the test counts for the pull request and the email subject, and writes `.report-test/<id>.html`. Check that:

- every row lands where it should (any row `where` should drop is Left out, with the reason you expect),
- no row is Can't tell, unless the fixture shows on purpose that a missing value is handled,
- the Graph URL looks right (paste it into Graph Explorer on a test tenant if one is available).

Then run the CI checks:

```bash
bun run plugin:validate
bun test tests/community-reports.test.ts
```

Both must pass. Show the user the `report:test` output.

### 6b. Check it on the user's own tenant (optional)

If the user runs Argus with Microsoft 365 connected and you scaffolded with `--drafts`, the draft is already there. Otherwise copy the two files into its drafts folder, `data/community-drafts/` (with Docker, the host's `./data/community-drafts/`). Tell the user to open **Catalog → My drafts**, open the draft and choose **Check on live data**. Argus shows every row as Included, Left out or Can't tell (left out only because a value is missing), with the reason, and sends nothing. Many "Can't tell" rows usually mean a field is missing from `graph.select`. Fix the files where they are (if you copied them, fix the originals and copy again). `bun run report:test --drafts <id>` checks the file in the drafts folder. Never put real tenant data from the check into the fixture.

### 6c. Review it like a maintainer would

Before you offer to submit, go through the review standard at the end of `.github/PULL_REQUEST_TEMPLATE.md` point by point, critically, as the maintainer reviewing it would. A report that reaches review with an obvious miss costs the contributor a round trip, so be the stricter reader now. For each point say pass or fail in one line, with the reason. Fix what you can (narrow `graph.select`, a vague `nextAction`, fix steps that change the tenant through a script, a real-looking domain in the fixture). Tell the user plainly when the idea itself fails a point, e.g. an existing report already covers it, instead of submitting anyway.

### 7. Submit

Only when the user asks to submit. Never push to `dev` or `main` yourself, and never push a branch to the Argus repository: every report comes from a fork.

1. If the draft is in the drafts folder, copy it into the repo: `cp data/community-drafts/<id>.yaml data/community-drafts/<id>.md community-reports/`. Don't move or delete the draft: Argus keeps showing it as Submitted, jobs scheduled from it keep running, and once the report is in an Argus release the user installs, Argus offers **Move to catalog**. When review changes the report, make the same change to the draft. A change to a report already in the catalog must bump `version` (in both copies), or Argus can't tell the draft from the old report. Then run `bun run report:test <id>` and `bun run plugin:validate`. Both must pass; keep the test counts `report:test` printed.
2. Reuse the five answers from step 1, in the user's words. Ask for any that are still missing; don't make them up, because maintainers read them as the contributor's own case for the report. Answer 2 must agree with `recipient`, and answer 3 with `nextAction`. Check answer 5 against the catalog again: the user may have compared with one report and missed another. If a report already covers the idea, stop and say so; "submit" was asked before anyone knew.
3. If the user ran **Check on live data**, ask for its three counts and use them with "Data: live tenant". Counts only: never names, addresses, IDs or domains from their tenant. Otherwise use the `report:test` counts with "Data: fictional fixture".
4. Always submit from a fork, even if the user can push to the Argus repository: a report never gets a branch there. If `origin` is not already the user's fork (`git remote -v`), run `gh repo fork --remote`: the fork becomes `origin` and the Argus repository `upstream`. Then branch from the Argus `dev`: `git fetch upstream dev && git switch -c report/<id> upstream/dev`.
5. Run `bun run docs:catalog` so the catalog lists the report, then commit the two files and the regenerated catalog, signed off: `git add community-reports/<id>.yaml community-reports/<id>.md docs/04-Guides/report-catalog.md && git commit -s -m "feat(reports): add <id> community report"`. Nothing else: the contribution check fails a report pull request that changes any other file. `.report-test/` is ignored; don't commit it.
6. Write the pull request body from `.github/PULL_REQUEST_TEMPLATE.md`: tick "Feature / bugfix targeting `dev`", fill in the five answers and the test counts, and tick only the review standard points that are true. Show the user the body and wait for their yes.
7. Push to the fork and open the pull request on the Argus repository: `git push -u origin report/<id>`, then `gh pr create --repo griffin31-public/argus --base dev --head <user's GitHub login>:report/<id> --title "feat(reports): add <id> community report" --body-file <body file>`. Then write the link, alone on one line, to `<id>.pr` next to the draft (`echo <link> > data/community-drafts/<id>.pr`), so Argus shows it on the draft. Give the user the link.

## Common errors

| `report:test` says | Fix |
|---|---|
| `file name must be <id>.yaml (matches id)` | Name the copy `<id>.yaml`, the same as its `id`; `report:test` finds the `.md` next to it by that name. |
| `permission "X" is not in the Reporting app's read list` | Pick a scope a built-in report uses, or stop and suggest a Report idea issue. |
| `graph.path "…" is not in the list of supported Graph paths yet` | Use a supported path, or suggest a Report idea issue. Don't edit `PATH_PERMISSIONS` yourself unless a maintainer asked. |
| `graph.path "/x…" needs one of these permissions` | Add one of the listed scopes (the least-privileged one). |
| `"action" is not allowed …` | Remove the key. Community reports never act on a tenant. |
| `rule: Unrecognized key: "…"` (or under any other block) | The key isn't part of the format. Remove it; check the field reference for the right name. |
| `file name must be <id>.yaml` | Make `id` and the file name match. |
| `author: set your own GitHub handle` | Replace `@your-github-handle`. |
| Contribution guard: `author ... must be your own GitHub handle` or `@argus-maintainers is for reports by the Argus maintainers` | Set `author` to the handle of the account that opens the pull request. |
| `<id>.md: missing heading …` / `still contains TODO` | Add the heading exactly as written, remove leftover TODOs. |
| `rowKey` errors | `rowKey` must be one of the column fields; it's required with `rule.when: new_items`. |

## Not for contributors

Built-in reports and automations (YAML scaffolded with `bun run plugin:new`) and templates are built by the maintainers only. Pull requests from outside contributors that add automations, write actions, new Graph write scopes or TypeScript code won't be accepted. If a contributor's idea needs any of that, suggest a **Report idea** issue describing it.
