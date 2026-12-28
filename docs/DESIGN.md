# Argus UI rules

Read this before building or changing a screen. It is short on purpose: every rule here was
decided with the owner, and a screen that breaks one looks out of place next to the others.

## Sidebar

Two groups, nothing else:

- **Menu** (the work): Dashboard, Jobs, Alerts, Catalog, Investigations (only once AI is on).
- **Tenant** (setup and history): Integrations, Users, Backups, Settings, Activity (always last).

A new area gets a sidebar entry only if people visit it on its own. Everything else is a row
on Settings.

## Kinds of page

| Kind | Used for | Looks like |
|---|---|---|
| **Pulse page** | Dashboard | Morning check: what needs a look (or the `AllClear` card), tenant trend, and what runs next. Links into Jobs and Activity; clicking an item opens the side panel. |
| **List page** | Many things of one kind: Jobs, Alerts, Users, Activity | One line saying what the page is for, `New …` / `+ Add …` button top right (when items are created there), one full-width table. Clicking a row opens the side panel (or `/runs/:id` for a run row on Activity). |
| **Detail page** | One investigation | A card with what it is and its actions (main action `solid`, last on the right), then the latest result, then a full-width table of runs. A run opens in the side panel. |
| **Settings page** | One-off settings: Settings, Backups, Integrations | Titled groups of **rows**. Each row: name on the left, its current value in grey (a status is a `BarStatus`), `›` on the right. Clicking a row opens the side panel, Integrations too. A row that leads to another site is a link and ends with `↗`. |
| **Catalog** | Everything Argus can run | `TabBar` for the kind (Everything / Reports / Automations / Drift packs), with `My drafts` (dashed, amber) at its right end only when `data/community-drafts/` has report drafts, then the search field on its own full-width line, one line of filter dropdowns, then the count, `Solution packs`, sort and view. Cards two to a row (the one exception to one column). A card shows one sentence and opens the side panel, which holds only what's needed to decide: that sentence, what it requires, permissions in one line (named only when missing), where it's in use, and a link to the item's website page, where everything else is. Only Community and Custom items carry a tag; Solution packs open in the side panel too, stacked. No filter sidebar. `My drafts` swaps all of that for one line about the drafts folder and the draft cards (dashed border, `Draft` tag); a draft's panel lists what to fix, or has one action, `Check on live data`. |

Pages are full width. No tabs inside a page; split into rows or sidebar entries instead.

Every page can carry one plain line under its title that says what it is for
(`AppShell`'s `description`), e.g. "Every report and automation in this tenant. Click a row to edit it."

- **Pulse cards** (`DashboardCard` in `src/components/dashboard/panels.tsx`): the title on the
  left with an optional count badge, at most one quiet link on the right ("Open Activity",
  "All jobs") or the card's own dropdowns, then the table edge to edge inside the card. Cards
  stack, one per row. Times and counts are mono.
- **List toolbar:** the list's table sits in one card; the top row of that card holds the
  search (with the search icon), filter dropdowns that say their value ("Status: Any",
  "Last run: Any"), tag chips, and the result count in mono on the right. When filters hide
  everything, the card shows "Nothing matches these filters" and a `Clear filters` button.

## Side panel

Every add and every edit happens in the side panel (`SidePanel` in `src/components/ui/side-panel.tsx`),
never in a form on the page and never on a separate edit page.

Owner decision, fixed: an integration opens in the side panel from its row on Integrations
(`/settings/integrations?open=<id>`), never on a page of its own. The old
`/settings/integrations/<id>` addresses (and Microsoft's consent returns) only redirect there.

Every integration panel has the same order (`integration-layout.tsx`): one line on what the app is
for; the **Connection** card (status, what to do when something is wrong, then rows for the app, its
certificate and its permissions); any card of its own, such as Email; and last a card with
**Update app** and **Advanced**. A row that ends in `›` opens its details in a panel on top. The
footer's main action is setup when it isn't connected, and otherwise the page the integration feeds.
A role that lets something change a tenant is never offered here: it is given where it is needed,
after a warning, and the panel only reports it.

- Opens from the right over the page on the panel colour (`bg-surface-2`); Esc, backdrop click
  and ✕ close it.
- Title = the thing's name ("New alert" when creating); subtitle = its kind and one fact.
- Fields stacked top to bottom (`PanelSection` for titled blocks). One column only.
- Buttons in the bottom bar (`footer={<PanelActions …>}`): `Cancel` first, then the main
  action (`Save`, `Create …`) last, on the right, as the `solid` button. A second action
  (`Test connection`, `Quick enable`) sits between them as `outline`.
- A panel that saves nothing (details, a script, a list you add to) says `Close` instead of
  `Cancel`; its main action (`Back up now`, `Add quiet time`, `Copy script`) is still last.
- A short result ("Saved.") sits on the left of the bottom bar; errors from the fields stay
  next to the fields.
- A panel that changes things the moment you pick them (a user's role) needs no bottom bar.
- Deleting lives last, in a **Danger zone** section, and asks before it deletes.
- Reports and automations open it from the address (`?edit=job:<id>`, `?edit=automation:<id>`,
  `?new=report:<type>`, `?new=clone:<id>` for Duplicate) through `EditPanelHost`, so any page
  can link to it. Investigations do the same on their own pages (`/agents?new=investigation`,
  `/agents/<id>?edit=investigation`). Old edit pages (`/jobs/new`, `/jobs/<id>/edit`,
  `/automations/<id>/edit`, `/agents/new`, `/agents/<id>/edit`) only redirect there.
- A form inside the panel is a `<form id=…>`; the footer's main button submits it with
  `form={id}` (see `JobForm`'s `formId` / `onBusyChange`). The form shows its error at its top,
  not next to the buttons.
- Buttons that act on the thing right away (Run now, Test-send, Pause, Duplicate) sit in an
  **Actions** section above the Danger zone, as `outline` buttons; only Save is `solid`.
- An automation's panel shows its `ModeTag` at the top and keeps the Enforce safety steps:
  Enforce can only be picked after an audit of the current settings, and turning it on or
  running it asks first, in a warning box with `Cancel` then the red outline action.
- Normal text size, same as pages.

## Controls

- **No toggles.** No switches, no segmented on/off controls, no "More options" box full of them.
  - A choice → `<Select>` (dropdown).
  - Several of a known set → checkbox list.
  - Several from a long or searchable set → lookup/checkbox list with search (`CoversList` in `AlertPanel`, tags with ×).
  - An on/off state → an action button (`Pause` / `Resume`, `Disable` / `Activate`).
- **One column, never two.** No side-by-side fields or list/detail split panes (see `CLAUDE.md`). One exception: the Catalog shows its cards in a grid of two.
- Tabs are allowed only for switching what a list shows (Jobs and Catalog: All / Reports / Automations).
  Use `TabBar` (`src/components/ui/tabs.tsx`): compact labels on the left on one bottom rule, a 2px
  accent line under the active one, counts in mono; `aside` puts one extra control at the rule's right end. Activity has no tabs: one timeline of runs and events, narrowed by the
  area and status dropdowns.
- Row actions in tables are `link` text buttons at the end of the row (`Run`, `Logs`, `Edit`),
  hidden until the row is hovered or focused.
- Filters are a line of dropdowns above the list, each starting at "All …"; a `Reset filters`
  link shows once one is set. No filter sidebars and no collapsible filter groups.
- A list page's `New …` / `Invite …` button is the page's main action: `solid`, top right.

## Words

- Report, automation, alert, run. Not job, policy, execution, recipient group. In the
  Catalog the button that sets a report up is `Add report`, not "Create job".
- Say what happens in plain words: "Counts as found when: New items appear",
  not "Send condition: count_gt 0".
- Things not in this release say **Coming soon** and are not clickable.
- Griffin31 is mentioned in few places: the sign-in page, the sidebar icon, its section in Settings, and
  one line in two places: the details of a drift change, and the warning before a drift pack is turned on.
  A line inside a task can be closed for good. Never put one next to an error or an action button, in the
  drift list, any other setup step or emails, and never tie it to a feature.

## Text size

- The type scale is one step larger than Tailwind's default (`--text-xs` 13px, `--text-sm` 15px,
  `--text-base` 17px in `src/app/globals.css`). Use those classes; change the scale there, not per screen.
- Small labels are 12px at the least; 11px only for tiny tags and badges. Never below 11px.

## Status and colour

- Green = fine, amber = needs a look, red = broken or destructive, blue = Audit / informational.
- A table status is a straight 2px coloured bar plus a word (`| Active`, `BarStatus`), not a
  filled pill. Jobs keeps two apart: **Last run** (how it went: Fine, Needs a look, Failed) and
  **Status** (what it does next: Active, Paused, Snoozed).
- An automation's mode is a `ModeTag` (`src/components/ui/bar-status.tsx`): **Audit** has a
  dashed blue outline (changes nothing), **Enforce** is solid (makes real changes), **Rollback**
  is a quiet outline with a back arrow. The Kind cell reads `Automation [Audit]`.
- When nothing needs a look, show `AllClear` (`src/components/ui/all-clear.tsx`): the Argus mark,
  "Nothing needs a look. Go get coffee." with the coffee icon, and one fact in mono.

## Look

Tokens live in `src/app/globals.css`, in two layers:

- **Base** (neutral, rarely changes): canvas `--bg`, `--surface`, panel `--surface-2`, hover
  `--bg-subtle`, text `--fg` / `--fg-2` (secondary) / `--fg-muted` (hints, headers), borders
  `--border` (controls) / `--border-subtle` (cards, rows) / `--border-strong` (hover), and the four
  status colours.
- **Brand** (what makes it look like Argus): the Argus blue accent (`--primary`,
  `--primary-press` for text on tonal buttons and links, `--primary-solid`), the ink-blue sidebar
  (`--sidebar-*`, the same in light and dark) and the sign-in brand panel (`--brand-panel`).
  A change of look edits this layer only; no component hard-codes a brand colour.

Argus blue is the default, in light and dark. Other color themes are plain CSS files in
`public/themes/<id>.css`: a first-line comment `/* Argus theme: <name> */`, then the same tokens
under `html:not(.dark)[data-theme="<id>"]` and `html.dark[data-theme="<id>"]`. Drop a file there and it
shows up under My account → Appearance; `tests/contrast.test.ts` checks every theme for readable text.

- **Type:** IBM Plex Sans for everything, IBM Plex Mono for counts, times, IDs and code.
  Page title `text-2xl` semibold, card and section titles `text-lg` semibold, normal case (no
  small uppercase headings except the sidebar group labels).
- **Shape:** 7px radius on controls (`rounded-md`), 10px on cards and panels (`rounded-lg`).
  Controls are 32px tall (`h-8`), table rows about 40px. Soft shadow (`shadow-sm`) on cards and
  controls; borders carry the structure.
- **Buttons:** `primary` is tonal (tinted accent, the everyday action). `solid` is filled and is
  kept for the **one** main action of a page or panel. `outline` / `secondary` for the rest,
  `ghost` for quiet ones, `link` for inline actions, `danger` is a red outline (never a red fill).
- **Cards:** white surface, `border-border-subtle`, `rounded-lg`, `shadow-sm`.
- **Tables:** header `text-xs` in `--fg-muted`, rows divided by `--border-subtle`, a light hover
  tint, row actions quiet until hover.
- **Sidebar:** ink blue in both modes, 256px, the Argus mark and the lowercase `argus` wordmark
  on top. The active item has a light accent tint and a 2px accent bar on its left edge.
- **Logo:** `ArgusMark` in `src/components/icons.tsx` (four slanted bars, the last one offset in
  the accent colour) and `src/app/icon.svg`. Don't redraw it per screen.

## Sign-in and passwords

Owner decision, fixed: don't change it without asking.

- Every password someone else hands you works for **one sign-in**: the first admin's (generated
  and printed to the log, or set with `ARGUS_ADMIN_PASSWORD`), the one `bun run
  auth:reset-password` prints, and the one an admin's reset on the Users page shows.
- Signing in with one goes straight to **Choose a password**: New password and Confirm password
  only. It never asks for the current password; you just typed it. Nothing else opens until
  you've chosen one.
- **Change password** under My account is the only form that asks for the current password: it's
  for someone already using their own.

## Report emails and branding

Owner decision, fixed: don't change it without asking.

- There is no Templates page, template editor, or template variables setting. Every report email
  renders from Argus's built-in layout.
- **Organization logo** lives in **Settings → Organization** (in the same side panel as
  Organization name and Time zone). PNG, JPEG or GIF up to 200 KB, optional, with preview,
  replace and remove.
- In report emails, the organization logo **adds to** the Argus logo rather than replacing it:
  the header shows the Argus logo and, when an organization logo is set, the organization logo
  next to it separated by a thin vertical divider. With no organization logo set, only the Argus
  logo is shown.
- The app UI itself (sidebar, sign-in) keeps only the Argus mark and wordmark; the organization
  logo is for report emails only.

## Alerts

Owner decisions (2026-12-13), fixed: don't change them without asking.

- **Alerts decide who gets email, and when.** There are no recipient groups, no per-job
  recipients, no Settings-wide recipients and no admin contacts. No Entra group sync and no
  `Group.ReadWrite.All`: Argus doesn't create or read Entra groups for email.
- **One alert** = a name, what it covers, its people, and when.
  - **Covers:** every job, every job of a kind (reports, automations, investigations), and/or
    picked jobs, automations and investigations. A job can be in several alerts.
  - **People:** Argus users (from Users, by their email) and/or any email address.
  - **When:** *Every run*, *Only when something is found* (a report's send condition passes and
    it isn't empty; an automation made changes; an investigation has findings), or *Only on
    failure* (failed actions or runs, and the failure email after the number of failures in a
    row set in Settings).
- **Sidebar:** Alerts sits under Jobs, above Catalog. It's a list page; adding and editing an
  alert happens in the side panel.
- **Covers is one checklist**, always visible, never a dropdown: "Every job, including new
  ones" on top, then Reports, Automations and Investigations, each with "All …, including new
  ones" and its items underneath, a search field, and one line saying what it covers.
- A job, automation or investigation panel has no recipient fields. Its order is Name, How
  often, **Counts as found when** (the job's own rule for what "found" means; it never decides
  whether to email), then **Email**: a checklist of every alert with its "when". Ticking one
  adds the item to that alert at once; an alert covering every job (or the whole kind) shows
  ticked and locked. "+ New alert" ends the list. The Jobs list says who it emails by alert name, or **No alert**.
- **No alert covering a job is fine:** it still runs and keeps history; it just emails nobody.
- **Fresh install:** setup creates one alert, **Everything** (every job, only when something is
  found, the admin who set it up), so new jobs from the Catalog are covered.
- **Upgrade:** existing recipients, groups (expanded to their members' emails), Settings
  fallback recipients and admin contacts become alerts in one migration, so nobody stops
  getting email; the old columns and the groups table are then dropped. Old backups still
  import: their recipients become alerts too.

## Before you ship a screen

1. Mock it on a canvas first and agree it with the owner.
2. It follows this file. If it can't, change this file in the same commit and say why.
3. e2e covers the new flow; `bun run e2e:app` is green.
