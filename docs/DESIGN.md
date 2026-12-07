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
| **Pulse page** | Dashboard | Morning check: what needs a look (or an all-clear bar), tenant trend, and what runs next. Links into Jobs and Activity; clicking an item opens the side panel. |
| **List page** | Many things of one kind: Jobs, Users & roles, Groups | One line saying what the page is for, `New …` / `+ Add …` button top right, one full-width table. Clicking a row opens the side panel. |
| **Settings page** | One-off settings: Settings, Backups | Titled groups of **rows**. Each row: name on the left, its current value in grey, `›` on the right. Clicking a row opens the side panel. |

Pages are full width. No tabs inside a page; split into rows or sidebar entries instead.

## Side panel

Every add and every edit happens in the side panel (`SidePanel` in `src/components/ui/side-panel.tsx`),
never in a form on the page and never on a separate edit page.

- Opens from the right over the page; Esc, backdrop click and ✕ close it.
- Title = the thing's name ("New group" when creating); subtitle = its kind and one fact.
- Fields stacked top to bottom (`PanelSection` for titled blocks). One column only.
- Buttons at the bottom: primary (`Save`, `Create …`) then `Cancel`.
- Deleting lives last, in a **Danger zone** section, and asks before it deletes.
- Reports and automations open it from the address (`?edit=job:<id>`, `?edit=automation:<id>`,
  `?new=report:<type>`) through `EditPanelHost`, so any page can link to it.
- Normal text size, same as pages.

## Controls

- **No toggles.** No switches, no segmented on/off controls, no "More options" box full of them.
  - A choice → `<Select>` (dropdown).
  - Several of a known set → checkbox list.
  - Several from a long or searchable set → lookup field + tags with ×
    (`GroupLookup`, the people lookup in `GroupPanel`).
  - An on/off state → an action button (`Pause` / `Resume`, `Disable` / `Activate`).
- **One column, never two.** No side-by-side fields or list/detail split panes (see `CLAUDE.md`). One exception: the Catalog shows its cards in a grid of two.
- Tabs are allowed only for switching what a list shows (Activity: Runs / Logs).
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
- A table status is a short coloured bar plus a word (`| Active`), not a filled pill.

## Before you ship a screen

1. Mock it on a canvas first and agree it with the owner.
2. It follows this file. If it can't, change this file in the same commit and say why.
3. e2e covers the new flow; `bun run e2e:app` is green.
