# Argus website

Static, product-facing pages for Microsoft 365 administrators. The product source is an evidence reference, not a release channel to advertise. All setup instructions, guides, permissions, backup notes, licence text and the searchable reference live on this site. The source URL is used only in the copyable installation command. All guide links stay on the site.

Six main pages, plus three linked from the footer:

- `/` — problem-first headline, a labelled sample report email (HTML, sample data), two starter scenarios and three change-control promises. Coffee appears once under the headline and in the footer catchphrase only.
- `/reporting` (including email templates), `/automations`, `/security`, `/install` (Install & operate: setup, troubleshooting, backups, recovery, API) — practical pages with on-page navigation.
- `/catalog` — secondary reference. Closed rows show a name and one line; licence requirements and permissions appear when opened. Direct links take the form `/catalog#item-<id>`; legacy home fragments still resolve with JavaScript.
- Footer: `/changelog` (the three most recent releases), `/why-argus` (one paragraph), `/disclaimer` (data responsibilities and MIT text).

## Local workflow

Use Bun 1.4+, with Chromium in PATH or set `CHROMIUM` to the executable. The tooling and fonts are dev dependencies, not client libraries. No application checkout, tenant credentials, Docker service or network calls are needed to build or test after installing dependencies.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run generate
bun run og
bun run lint
bun run typecheck
bun run build
bun run qa
bun run preview
```

Open http://localhost:8090 (override with `PORT`). In a second terminal, `bun run qa http://localhost:8090` tests the running preview. Without a URL, QA routes requests directly to the local response handler in Chromium without starting a server. The preview binds to IPv4 loopback, serves only known routes and assets in `dist/`, and omits the existing Vercel-only analytics script. The production HTML keeps the existing provider integration. Local HTTP does not apply HSTS or force TLS. `vercel.json` remains the deployment header and clean URL configuration.

## Source and editorial policy

Edit `tools/home.js`, `tools/guides.js`, `tools/catalog.js`, `tools/shell.js` and the corresponding body/template sources under `tools/`. Run `bun run generate` to regenerate the public HTML. The pinned metadata and history are build inputs, not public pages. Keep the `tools/site.js` route/asset allowlist in sync with `tools/pages.js`. The build checks internal links, local imports and byte parity with generated pages.

Current factual reference: `ee43860b2938ac1a62b606a11ef9a742ddb91897`. Check the default release checkout has `container/Dockerfile`, `install.sh` and the account and group setup described in the guides before publication. Do not copy a branch name into public installation commands. Verify release history against `CHANGELOG.md`; `tools/changelog.js` uses dated headings and curated highlights rather than reproducing retired instructions. Label undated changes separately until the release. Keep deferred capabilities out of all public content and metadata.

- Setup and onboarding: `INSTALL.md`, `install.sh`, `docker-compose.yml`, `src/components/setup-card/`, `src/lib/starter-pack.ts` and `src/app/api/onboarding/starter-pack/route.ts`.
- Reporting: `src/services/executor.ts`, `src/services/report-engine/conditions.ts`, `src/services/dispatch/`, `src/services/graph/groups.ts`, `src/services/bounce/`, `docs/04-Guides/email-templates.md`. Homepage schedules (daily and Monday 8:00 AM) come from `src/lib/schedule.ts`; the sample email columns follow `reports/app-secrets-expiry.yaml`.
- Changes and consent: `src/services/automations/engine.ts`, `src/services/automations/registry.ts`, `src/services/graph/capabilities.ts`, `src/services/graph/automation-client.ts` and `src/lib/auth/roles.ts`.
- Operations: `src/db/dao/activity-feed.ts`, `src/services/retention.ts`, `src/lib/openapi/operations.ts`, `docs/04-Guides/BACKUPS.md` and `docs/04-Guides/ADVANCED.md`.
- Catalog: filter the built-in report YAML as `listCatalogReports()` does. The 28 official definitions include four hidden legacy reports, leaving 24 selectable built-ins including Manual Graph Query. Add two bundled community reports and 19 automation policies. Keep the scope union separate from the new-job count. Refresh `tools/catalog.json` and tests together when the evidence changes.
- Design: use the app’s `src/app/layout.tsx`, `src/app/globals.css`, `src/components/icons.tsx` and `public/brand/griffin31-wordmark-{dark,light}.png`. The two Griffin31 wordmarks are copied byte-for-byte. IBM Plex Sans and Mono Latin WOFF2 files come from the locked Fontsource packages. Ship their SIL OFL notices with them.

## Manual capture checklist

The old captures from `5a35a11` are historical. They are intentionally excluded from all public pages, the preview and the production asset set. Do not restore these images as current UI. Use a matching local dev build with synthetic data and no private names, secrets, tenant IDs or login details. Record the revision, dimensions and theme, use versioned filenames (immutable caching), and provide meaningful alt text. Do not present mockups as product screens.

- [ ] `assets/shot-catalog.webp`: recapture the current catalog, origins and filters.
- [ ] `assets/shot-automations.webp`: recapture the automation overview and Audit state.
- [ ] `assets/shot-automation-detail.webp`: recapture the matching detail and permission view.
- [ ] `assets/shot-templates.webp`: recapture Markdown Write, HTML and Preview using a sample report.

`assets/shot-login.webp` is unused and obsolete; leave it out. `assets/hero.webp` and the old Inter files are not part of the current presentation. There is no product recording in this branch.
