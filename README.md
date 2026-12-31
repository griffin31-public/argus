# Argus website

Static, product-facing pages for Microsoft 365 administrators. The product source is an evidence reference, not a release channel to advertise. All setup instructions, guides, permissions, backup notes, licence text and the searchable reference live on this site. The source URL is used only in the copyable installation command. All guide links stay on the site.

Six main pages, plus three linked from the footer:

- `/` — centered hero (open-source label, problem-first headline, one line, install tabs: AI prompt selected by default, Docker, Bun) above a real screenshot of the Argus catalog, then the setup wizard’s three steps, three change-control promises and the app’s sign-in brand panel. The page body links to install only through the tabs; the header button and footer column cover the guide. The screenshot uses a made-up company, and the caption says so; no other sample data.
- `/reporting` (including run comparisons), `/automations`, `/security`, `/install` (Install & operate: setup, troubleshooting, backups, recovery, API) — practical pages with on-page navigation.
- `/catalog` — secondary reference. Titles link to `/catalog/reports/<id>` or `/catalog/automations/<id>`. Expand a row to see licence requirements and permissions. The contributor guide is at `/reporting#community`. Direct links take the form `/catalog#item-<id>`; legacy home fragments still resolve with JavaScript.
- `404.html` — the app’s closed-eye 404 (“Even Argus can’t see this one.”), served by Vercel and the local preview for unknown paths. Not indexed, no canonical URL.
- Footer: “Brought to you by Griffin31” (32 px wordmark) under the brand and tagline; the bottom row is only “Powered by ☕ caffeine and questionable life choices.”, so “Powered by” appears once. Links to `/changelog` (the three most recent releases), `/why-argus` (one paragraph), `/disclaimer` (data responsibilities and MIT text).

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

Open http://localhost:8090 (override with `PORT`). In a second terminal, `bun run qa http://localhost:8090` tests the running preview. Without a URL, QA routes requests directly to the local response handler in Chromium without starting a server. The preview binds to IPv4 loopback, serves only known routes and assets in `dist/`, and answers unknown paths with `404.html`. It applies the security headers from `staticwebapp.config.json`, except that local HTTP does not apply HSTS or force TLS.

## Hosting

The site is hosted on Azure Static Web Apps at https://argus.griffin31.com. `staticwebapp.config.json` holds the security headers, clean URLs (`trailingSlash: never`) and the 404 rewrite. `.github/workflows/website-checks.yml` runs `tools/check-site.py` (required status check “Website checks”), and `.github/workflows/website-deploy.yml` publishes the committed root HTML and assets, with a preview environment per pull request. The generated HTML is committed, so the deploy needs no build step: run `bun run generate` before committing.

## Source and editorial policy

Edit `tools/home.js`, `tools/guides.js`, `tools/catalog.js`, `tools/shell.js` and the corresponding body/template sources under `tools/`. Run `bun run generate` to regenerate the public HTML. The pinned metadata and history are build inputs, not public pages. Keep the `tools/site.js` route/asset allowlist in sync with `tools/pages.js`. The build checks internal links, local imports and byte parity with generated pages.

Current factual reference: `0d1df7da10f0149c63a2d34eda2c5ffd2438ab6c`. Check the default release checkout has `container/Dockerfile`, `install.sh` and the account and group setup described in the guides before publication. Do not copy a branch name into public installation commands. Verify release history against `CHANGELOG.md`; `tools/changelog.js` uses dated headings and curated highlights rather than reproducing retired instructions. Label undated changes separately until the release. Keep deferred capabilities out of all public content and metadata.

- Setup and onboarding: `INSTALL.md`, `install.sh`, `docker-compose.yml`, `src/components/setup-card/`, `src/lib/starter-pack.ts` and `src/app/api/onboarding/starter-pack/route.ts`.
- Reporting: `src/services/executor.ts`, `src/services/report-engine/conditions.ts`, `src/services/dispatch/`, `src/services/graph/groups.ts`, `src/services/bounce/`. Starter-pack schedules (daily and Monday 8:00 AM) come from `src/lib/starter-pack.ts` and `src/lib/schedule.ts`.
- Changes and consent: `src/services/automations/engine.ts`, `src/services/automations/registry.ts`, `src/services/graph/capabilities.ts`, `src/services/graph/automation-client.ts` and `src/lib/auth/roles.ts`.
- Operations: `src/db/dao/activity-feed.ts`, `src/services/retention.ts`, `src/lib/openapi/operations.ts`, `docs/04-Guides/BACKUPS.md` and `docs/04-Guides/ADVANCED.md`.
- Catalog evidence: release `v0.9.5` (`c2f9ceedc47cfc9b9c20809a77a7768174a25d9c`). The selectable YAML contains 20 built-ins, 11 community reports and 18 policies. The retired definitions are gone. Keep the scope union separate from job counts. Refresh `tools/catalog.json` and tests together: fetch the release tags (`git fetch origin --tags`), run `bun run refresh vX.Y.Z` with the released version, review the snapshot, write a question, reason and next steps for each new built-in report in `tools/report-guides.json`, check the six editorial overlays in `tools/topics.js`, update the expected inventory in `tools/site.test.js` and `tools/qa.js`, add new guides to `tools/published-paths.json`, then `bun run generate`. The app’s catalog and emails link to `/catalog/reports/<id>` and `/catalog/automations/<id>`, so never drop an address: redirect a retired one in `staticwebapp.config.json`. Each guide shows every fact the app has about the entry (settings and defaults, data source, version, ID, linked entries). No product checkout or network is needed to generate. For each new community report, include the matching Markdown file in the product branch. Inspect the generated diff for retired static files before staging. `tools/llms-base.txt` is the source for the install instructions; the catalog index is generated. `css/catalog.css` loads only on catalog routes.
- `llms.txt` — the coding assistant prompt points here. The Docker command is shared with the install tabs. The generator takes the latest stable tag from `tools/releases.md`.
- Motion (end of `css/site.css`, reveal in `js/site.js`): the app’s `fade-in` keyframe and `cubic-bezier(.16, 1, .3, 1)` curve from `src/app/globals.css`, slower for a page. The homepage screenshot settles on load; the steps, promises and closing panel fade up as they scroll in (only blocks that start below the fold, so the first screen never waits), and each step’s top line sweeps once. Pages cross-fade on navigation (CSS view transitions) and on the theme switch; the menu and install tabs fade in; the footer cup steams while on screen; the 404 eye dozes. Transform and opacity only, no libraries, about 3 KB in total. Reduced motion turns all of it off, and nothing is hidden without JavaScript or in print. `bun run qa` checks both motion settings.
- Griffin31: “Brought to you by Griffin31” under the footer brand on every page; an “Argus and Griffin31” section on `/why-argus` (Argus keeps watch, Griffin31’s posture platform does the full check-up, facts from griffin31.com); one line in `llms.txt`; `<meta name="author">` on every page and schema.org `SoftwareApplication` JSON-LD with Griffin31 as publisher on the homepage. Kept out of the hero and the closing panel on purpose: the panel says “Not on another cloud vendor.”
- App copy reused verbatim: `src/components/auth-split.tsx` (closing panel and credit line), `src/components/setup-card/setup-card.tsx` (steps), `src/components/ui/all-clear.tsx` (“Nothing needs a look? Go get coffee.”) and `src/app/not-found.tsx` (404). The coffee icon path is `IconCoffee` from `src/components/icons.tsx`.
- Design: use the app’s `src/app/layout.tsx`, `src/app/globals.css`, `src/components/icons.tsx` and `public/brand/griffin31-wordmark-{dark,light}.png`. The two Griffin31 wordmarks are copied byte-for-byte. IBM Plex Sans and Mono Latin WOFF2 files come from the locked Fontsource packages. Ship their SIL OFL notices with them.

## Product screenshots

`assets/argus-catalog-v0-9-3-{light,dark}.webp` are real captures of `/catalog` from `37c7f51` (the code of v0.9.3 before its release), built locally with `bun run build`. The database holds only made-up data: the Contoso company with its three Microsoft 365 connections and a few reports in use, the same data as the README tour. Nothing was hidden or edited in the picture. Captured at 1440 × 828 CSS pixels, 2× scale, signed in as the made-up admin, with `ARGUS_VERSION=v0.9.3` so the sidebar shows the version. Kept for v0.9.4: this part of the catalog looks the same, and only the version in the sidebar differs. The homepage shows the variant that matches the site theme; the social card uses the light one. Recapture both when the catalog UI or its counts change, and give the files a new name: `/assets/` is cached for a year, so a returning visitor keeps the old picture under an old name.

## Manual capture checklist

The old captures from `5a35a11` are historical. They are intentionally excluded from all public pages, the preview and the production asset set. Do not restore these images as current UI. Use a matching local dev build with synthetic data and no private names, secrets, tenant IDs or login details. Record the revision, dimensions and theme, use versioned filenames (immutable caching), and provide meaningful alt text. Do not present mockups as product screens.

- [ ] `assets/shot-catalog.webp`: recapture the current catalog, origins and filters.
- [ ] `assets/shot-automations.webp`: recapture the automation overview and Audit state.
- [ ] `assets/shot-automation-detail.webp`: recapture the matching detail and permission view.

`assets/shot-login.webp` is unused and obsolete; leave it out. `assets/hero.webp` and the old Inter files are not part of the current presentation. There is no product recording in this branch.
