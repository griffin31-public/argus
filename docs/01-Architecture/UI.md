# UI

> **Location:** `src/app/` (pages), `src/components/` (client components), `src/components/ui/` (primitives)
> **Stack:** Next.js App Router, React 19, Tailwind CSS, in-house SVG icons (`src/components/icons.tsx`)

---

## Navigation

The sidebar (`src/components/app-shell.tsx`) is organised by what the operator is doing:

| Item | Page | Also highlighted on |
|---|---|---|
| Dashboard | `/dashboard`: report jobs and automation policies | `/jobs/*`, `/automations` |
| Activity | `/activity`: every report run, automation run, log line and platform event | `/executions/*`, `/automations/runs/*` |
| Investigations | `/agents`: AI investigations | `/agents/*` |
| Catalog | `/catalog`: reports, automations and AI investigations to add | |
| Templates | `/templates`: email templates | |
| Users (admins) | `/users` | |
| Settings | `/settings` | `/settings/*` |

The highlighted item is the most specific match across each item's path and aliases. Automation
policies live under Dashboard on purpose; their runs live under Activity.

Also: a command palette (⌘K / Ctrl+K), a mobile drawer, the account menu (My account, Users,
Sign out) and the light/dark toggle in the sidebar footer.

## Pages

| Path | What it is |
|---|---|
| `/login`, `/change-password` | sign-in (password, Microsoft, forgot password, first-run setup) and the forced change of a one-time password |
| `/dashboard` | the morning check: Needs a look (or All clear), Tenant trend, Coming up next; the setup card on a new install |
| `/jobs` | every report and automation: tabs, search, Status / Last run filters, tags; a row opens the edit side panel |
| `/executions/[id]`, `/executions/compare` | one report run (report preview, rows, logs, downloads) and a row-level diff of two runs |
| `/activity` | Runs and Logs & events tabs, filterable; `/logs` redirects here |
| `/automations` | automation policies: settings, Audit/Enforce, schedule, runs with per-action before/after, **Roll back** and the **Irreversible** badge |
| `/automations/runs`, `/automations/runs/[runId]` | automation run list and run detail |
| `/agents`, `/agents/new`, `/agents/[id]`, `/agents/[id]/edit` | AI investigations: list, editor, runs with findings and tool trace |
| `/agents/proposals` | automations suggested by investigations, for an admin to approve or reject |
| `/catalog` | one catalog for reports, automations (`?type=automation`) and investigations, with a detail drawer |
| `/templates` | template studio: visual composer, HTML/text editor, live preview, versions, test send |
| `/users` | accounts, roles, invitations, self-service reset opt-in, sign out everywhere (admin) |
| `/account` | My account: email, password, sign out other sessions |
| `/settings` | General · Recipients · Integrations · AI · Backups · API tabs |
| `/settings/integrations/reporting`, `/automation`, `/ai-agents` | setup and health of each Microsoft 365 app |

Old URLs redirect: `/settings/users` → `/users`, `/settings/account` → `/account`,
`/automations/catalog` → `/catalog?type=automation`, `/logs` → `/activity?tab=logs`,
`/jobs/new?report=<id>` → `/jobs?new=report:<id>`, `/jobs/new?clone=<id>` → `/jobs?new=clone:<id>`,
`/jobs/new` → `/catalog`, `/jobs/<id>/edit` → `/jobs?edit=job:<id>`.

## Components

- `src/components/ui/`: primitives (`primitives.tsx`: Button, Card, Badge, Input, …),
  `status-pill`, `trend-chart`, `relative-time`, `toast`.
- Feature clients next to them: `dashboard-client`, `activity-*`, `automations-client`,
  `catalog-client`, `job-form`, `template-*`, `users-admin`, `api-tokens-admin`, `agents/`.
- Pages are server components that load data and render one client component; client
  components fetch `/api/*` for actions.

## Look and feel

- Light and dark mode (`argus-theme` in `localStorage`; the OS preference by default). Colours
  are CSS variables in two layers (base and brand), described in `docs/DESIGN.md` → Look.
- Color themes: CSS files in `public/themes` (four ship with Argus), picked per browser under My
  account → Appearance (`argus-palette` in `localStorage`) and loaded before paint by `layout.tsx`.
- IBM Plex Sans and Mono (bundled from `@fontsource`, so builds stay offline), 7px controls,
  10px cards, flat 1px borders, one accent colour (Argus blue), separate status colours.
- No icon library, no stack traces in the UI, and no emoji or images in catalog tiles.
- Visual-regression baselines cover desktop and mobile widths (`e2e/vr.spec.ts`).

---

**See also:** [Architecture](./ARCHITECTURE.md) · [API](./API.md) · [Testing](./TESTING.md)
