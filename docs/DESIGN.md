# Argus UI rules

Read this before building or changing a screen. It is short on purpose: every rule here was
decided with the owner, and a screen that breaks one looks out of place next to the others.

## Sidebar

Two groups, nothing else:

- **Menu** (the work): Dashboard, Jobs, Catalog, Investigations (only once AI is on).
- **Tenant** (setup and history): Integrations, Users & roles, Groups, Backups, Settings, Activity (always last).

A new area gets a sidebar entry only if people visit it on its own. Everything else is a row
on Settings.

## Kinds of page

| Kind | Used for | Looks like |
|---|---|---|
| **Pulse page** | Dashboard | Morning check: what needs a look (or the `AllClear` card), tenant trend, and what runs next. Links into Jobs and Activity; clicking an item opens the side panel. |
| **List page** | Many things of one kind: Jobs, Users & roles, Groups | One line saying what the page is for, `New …` / `+ Add …` button top right, one full-width table. Clicking a row opens the side panel. |
| **Detail page** | One investigation | A card with what it is and its actions (main action `solid`, last on the right), then the latest result, then a full-width table of runs. A run opens in the side panel. |
| **Settings page** | One-off settings: Settings, Backups | Titled groups of **rows**. Each row: name on the left, its current value in grey, `›` on the right. Clicking a row opens the side panel. |

Pages are full width. No tabs inside a page; split into rows or sidebar entries instead.

## Side panel

Every add and every edit happens in the side panel (`SidePanel` in `src/components/ui/side-panel.tsx`),
never in a form on the page and never on a separate edit page.

- Opens from the right over the page on the panel colour (`bg-surface-2`); Esc, backdrop click
  and ✕ close it.
- Title = the thing's name ("New group" when creating); subtitle = its kind and one fact.
- Fields stacked top to bottom (`PanelSection` for titled blocks). One column only.
- Buttons in the bottom bar (`footer={<PanelActions …>}`): `Cancel` first, then the main
  action (`Save`, `Create …`) last, on the right, as the `solid` button.
- Deleting lives last, in a **Danger zone** section, and asks before it deletes.
- Reports and automations open it from the address (`?edit=job:<id>`, `?edit=automation:<id>`,
  `?new=report:<type>`) through `EditPanelHost`, so any page can link to it. Investigations do the
  same on their own pages (`/agents?new=investigation`, `/agents/<id>?edit=investigation`).
  Old edit pages (`/automations/<id>/edit`, `/agents/new`, `/agents/<id>/edit`) only redirect there.
- The footer's main button submits the form inside the panel: the form gets an `id`
  (`formId`), the button `type="submit" form={formId}`, and the form reports `onBusyChange` so
  the footer can show "Saving…". Actions that happen at once (Run, Pause, mode) stay in the body
  as `outline` buttons.
- An automation's panel shows its `ModeTag` at the top and keeps the Enforce safety steps:
  Enforce can only be picked after an audit of the current settings, and turning it on or
  running it asks first, in a warning box with `Cancel` then the red outline action.
- Normal text size, same as pages.

## Controls

- **No toggles.** No switches, no segmented on/off controls, no "More options" box full of them.
  - A choice → `<Select>` (dropdown).
  - Several of a known set → checkbox list.
  - Several from a long or searchable set → lookup field + tags with ×
    (`GroupLookup`, the people lookup in `GroupPanel`).
  - An on/off state → an action button (`Pause` / `Resume`, `Disable` / `Activate`).
- **One column, never two.** No side-by-side fields or list/detail split panes (see `CLAUDE.md`). One exception: the Catalog shows its cards in a grid of two.
- Tabs are allowed only for switching what a list shows (Jobs: All / Reports / Automations).
  Use `TabBar` (`src/components/ui/tabs.tsx`): one full-width bar, equal tabs, a 2px accent line
  under the active one.
- Row actions in tables are text buttons at the end of the row, quiet until hover.

## Words

- Report, automation, run, group. Not job, policy, execution, recipient group.
- Say what happens in plain words: "Send the email: Only when something is found",
  not "Send condition: count_gt 0".
- Things not in this release say **Coming soon** and are not clickable (AI).

## Text size

- The type scale is one step larger than Tailwind's default (`--text-xs` 13px, `--text-sm` 15px,
  `--text-base` 17px in `src/app/globals.css`). Use those classes; change the scale there, not per screen.
- Small labels are 12px at the least; 11px only for tiny tags and badges. Never below 11px.

## Status and colour

- Green = fine, amber = needs a look, red = broken or destructive, blue = Audit / informational.
- A table status is a straight 2px coloured bar plus a word (`| Active`, `BarStatus`), not a
  filled pill.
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

One light and one dark theme; there are no other palettes.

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

## Before you ship a screen

1. Mock it on a canvas first and agree it with the owner.
2. It follows this file. If it can't, change this file in the same commit and say why.
3. e2e covers the new flow; `bun run e2e:app` is green.
