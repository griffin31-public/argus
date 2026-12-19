export const origin = 'https://argus.griffin31.com';
/** @param {unknown} value */
export const esc = value => Bun.escapeHTML(String(value));
const paths = {
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  arrow: 'M4 12h15m-6-6 6 6-6 6', down: 'M12 4v15m-6-6 6 6 6-6',
  out: 'M5 19 19 5M6 5h13v13', menu: 'M3 6h18M3 12h18M3 18h18',
  moon: 'M20.5 14.2A9 9 0 0 1 9.8 3.5a9 9 0 1 0 10.7 10.7Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  copy: 'M8 8h12v13H8zM4 16V3h11', search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  report: 'M5 3h10l4 4v14H5zM9 16v-3m3 3V9m3 7v-5',
  action: 'M14 2 4 14h7l-1 8 10-13h-7z',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  history: 'M3 5v5h5M4 10a8.5 8.5 0 1 1 1 7m7-10v5l3 2',
  // IconCoffee from src/components/icons.tsx.
  check: 'm4 12 5 5L20 6', lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
};
/** @param {keyof typeof paths} name */
export function icon(name) {
  if (!(name in paths)) throw Error(`Unknown icon: ${name}`);
  return `<svg aria-hidden="true" class="icon i-${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
// Adapted from the static ArgusMark in src/components/icons.tsx, not the app shell.
/** @param {string} className @param {boolean} [mono] @param {string} [attrs] */
export const mark = (className, mono = false, attrs = '') => `<svg class="${className}"${attrs && ` ${attrs}`} viewBox="0 0 32 32" aria-hidden="true" fill="currentColor"><polygon points="9,4 27,4 25,9 7,9"/><polygon points="7,11 25,11 23,16 5,16"/><polygon points="5,18 23,18 21,23 3,23"/><polygon points="13,25 31,25 29,30 11,30"${mono ? '' : ' fill="#5279ef"'}/></svg>`;
const brand = `<a href="/" aria-label="Argus home" class="brand">${mark('mark')}Argus</a>`;
// Griffin31 credit under the footer brand; the catchphrase closes the page (wording from src/components/auth-split.tsx).
const partner = `<a href="https://www.griffin31.com/" class="partner">Brought to you by <img alt="Griffin31" src="/assets/griffin31-light.png" width="117" height="32"></a>`;
// IconCoffee from src/components/icons.tsx, with the steam as its own paths so it can drift.
const cup = '<svg aria-hidden="true" class="icon i-cup" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9ZM17 11h1.5a2.5 2.5 0 0 1 0 5H17"/><path class="steam" d="M8 3.5c-.6.8-.6 1.7 0 2.5"/><path class="steam" d="M11.5 3.5c-.6.8-.6 1.7 0 2.5"/></svg>';
const powered = `<p class="powered">Powered by <span class="cup">${cup}&nbsp;caffeine</span> and questionable life choices.</p>`;
/**
 * @param {string} route @param {string} title @param {string} description @param {string} content
 * @param {{notFound?: boolean, schema?: object}} [options] notFound: no canonical URL, not indexed, served for unknown paths.
 *   schema: schema.org data for search engines, as JSON-LD (a data block, never executed).
 */
export function page(route, title, description, content, {notFound = false, schema} = {}) {
  const address = notFound ? '' : `\n  <link rel="canonical" href="${origin}${route}">`;
  const robots = notFound ? '\n  <meta name="robots" content="noindex">' : '';
  const links = [['/reporting','Reporting'],['/automations','Automations'],['/drift','Drift'],['/security','Security'],['/catalog','Catalog']];
  const nav = links.map(([href, label]) => `<a href="${href}"${href === route ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">${address}${robots}
  <meta name="author" content="Griffin31">${schema ? `\n  <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>` : ''}
  <meta name="theme-color" content="#101c3d">
  <meta name="color-scheme" content="light dark">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Argus">
  <meta property="og:url" content="${origin}${notFound ? '/' : route}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${origin}/og.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Argus — self-hosted reporting and automation for Microsoft 365">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${origin}/og.png">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="/fonts/plex-sans-400.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/plex-sans-600.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/plex-sans-500.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/plex-mono-400.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/plex-mono-500.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/css/site.css">${route.startsWith('/catalog') ? '\n  <link rel="stylesheet" href="/css/catalog.css">' : ''}
  <script src="/js/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav">
  <div class="wrap nav-inner">
    ${brand}
    <nav id="nav-links" class="nav-links" aria-label="Primary">
      ${nav}
      <details class="jump">
        <summary>Jump to</summary>
        <div class="jump-list">
          <div><strong>Set up</strong>
            <a href="/install#quick-start">Docker or Bun install</a>
            <a href="/install#connect">Connect Microsoft 365</a>
            <a href="/security#permissions">Reporting permissions</a>
            <a href="/security#automation">Automation permissions</a>
          </div>
          <div><strong>Run Argus</strong>
            <a href="/reporting#rules">Email delivery rules</a>
            <a href="/automations#enforce">Enforce and roll back</a>
            <a href="/install#backups">Backups</a>
            <a href="/install#recovery">Account recovery</a>
          </div>
        </div>
      </details>
    </nav>
    <div class="nav-actions">
      <button class="square js-only" id="mode" aria-label="Dark mode" aria-pressed="false">${icon('moon')}${icon('sun')}</button>
      <a class="btn primary" href="/install"><span>Install<span class="wide-label"> Argus</span></span> ${icon('arrow')}</a>
      <button class="nav-toggle square" type="button" aria-expanded="false" aria-controls="nav-links" aria-label="Menu">${icon('menu')}</button>
    </div>
  </div>
</header>
${content.trim()}
<footer class="footer">
  <div class="wrap">
    <div class="foot-grid">
      <div>${brand}<p>Self-hosted reporting and automation for Microsoft 365.</p>${partner}</div>
      <nav aria-label="Product"><strong>Product</strong><a href="/reporting">Reporting</a><a href="/automations">Automations</a><a href="/drift">Drift</a><a href="/security">Security</a><a href="/catalog">Catalog</a></nav>
      <nav aria-label="Install and operate"><strong>Run it</strong><a href="/install">Install &amp; operate</a><a href="/install#backups">Backups</a><a href="/install#recovery">Account recovery</a><a href="/install#api">API</a></nav>
      <nav aria-label="Project"><strong>About</strong><a href="/why-argus">Why Argus?</a><a href="/changelog">Changelog</a><a href="/disclaimer">Disclaimer</a><a href="/disclaimer#license">MIT License</a></nav>
    </div>
    <div class="credits">${powered}</div>
  </div>
</footer>
</body>
</html>\n`.replace(/[ \t]+$/gm, '');
}
