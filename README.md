# Argus website

Static HTML, CSS and browser JavaScript for the [Argus project](https://github.com/griffin31-public/argus). The site presents the **development branch**. It does not equate the current development snapshot with a tagged release. The four public routes are `/`, `/changelog`, `/why-argus` and `/disclaimer`; keep `/disclaimer#ai` intact.

## Local workflow

Use Bun 1.4+ (including `Bun.markdown`), with Chromium in PATH or set `CHROMIUM` to the executable. The tooling and fonts are dev dependencies, not client libraries. No application checkout, tenant credentials, Docker service or network calls are needed to build or test after installing dependencies.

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

## Sources and updates

- Edit `tools/home.js`, `tools/shell.js`, `tools/why-argus-body.html`, `tools/disclaimer-body.html` and `tools/changelog-*.html` rather than hand-editing the four generated pages. `bun run generate` refreshes those pages. `bun run build` fails on stale output, missing files, unsupported Markdown markup or unresolved internal references. `tools/site.js` is the public file allowlist. `css/site.css` and `js/site.js` ship directly.
- Content reference: [dev at ee43860b](https://github.com/griffin31-public/argus/tree/ee43860b2938ac1a62b606a11ef9a742ddb91897). Check `INSTALL.md`, `install.sh`, `docker-compose.yml`, `container/Dockerfile`, `src/lib/auth/roles.ts`, `src/services/graph/`, `src/app/catalog/page.tsx`, `src/services/reports/registry.ts`, `tests/catalog-hidden.test.ts` and the product guides together at the same revision. Do not use distribution instructions from older release notes for current setup.
- `tools/catalog.json` is a public metadata snapshot: 28 official report definitions minus four hidden legacy IDs, plus two bundled community entries. Manual Graph Query counts as one selectable built-in. Extract names, summaries, prerequisites and permissions from `reports/`, `community-reports/`, `automations/` and investigation templates from `src/services/agents/templates.ts`. Compute read scopes across registered reports, omitting endpoint placeholders. The Automation scope union includes self-inspection scopes already present in the catalog. The site never queries Microsoft Graph.
- When changing the pin, refresh that metadata, the document path allowlist and `tools/releases.md` from the same source. `tools/changelog.js` uses Bun to render historical notes verbatim apart from site-local navigation. Keep retired instructions in dated history only. Reconcile catalog IDs, counts, install steps, branding and visual tokens against the new pin before updating tests.
- `assets/watch.svg` is original decorative artwork, not a screenshot. The mark follows `src/components/icons.tsx`; typography and semantic tokens follow `src/app/layout.tsx` and `src/app/globals.css`. IBM Plex Sans and Mono Latin WOFF2 files come from the pinned Fontsource packages; both SIL OFL notices ship alongside the fonts. `tools/og.html` is rendered locally at 1200 × 630 by `bun run og`.

## Manual capture checklist

The old captures from `5a35a11` are historical. They are intentionally excluded from all public pages, the preview and the production asset set. Do not restore these images as current UI. Use a matching local dev build with synthetic data and no private names, secrets, tenant IDs or login details. Record the revision, dimensions and theme, use versioned filenames (immutable caching), and provide meaningful alt text. Do not present mockups as product screens.

- [ ] `assets/shot-catalog.webp`: recapture the current catalog, origins and filters.
- [ ] `assets/shot-automations.webp`: recapture the automation overview and Audit state.
- [ ] `assets/shot-automation-detail.webp`: recapture the matching detail and permission view.
- [ ] `assets/shot-templates.webp`: recapture Markdown Write, HTML and Preview using a sample report.

`assets/shot-login.webp` is unused and obsolete; leave it out. `assets/hero.webp` and the old Inter files are not part of the current presentation. There is no product recording in this branch.
