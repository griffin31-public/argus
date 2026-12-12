import source from './catalog.json' with { type: 'json' };
export const repo = 'https://github.com/griffin31-public/argus';
export const origin = 'https://argus.griffin31.com';
/** @param {string} path */
export const doc = path => `${repo}/blob/${source.ref}/${path}`;
/** @param {unknown} value */
export const esc = value => Bun.escapeHTML(String(value));
const paths = {
  arrow: 'M4 12h15m-6-6 6 6-6 6', down: 'M12 4v15m-6-6 6 6 6-6',
  out: 'M5 19 19 5M6 5h13v13', menu: 'M3 6h18M3 12h18M3 18h18',
  moon: 'M20.5 14.2A9 9 0 0 1 9.8 3.5a9 9 0 1 0 10.7 10.7Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  copy: 'M8 8h12v13H8zM4 16V3h11', search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  report: 'M5 3h10l4 4v14H5zM9 16v-3m3 3V9m3 7v-5',
  action: 'M14 2 4 14h7l-1 8 10-13h-7z',
  ai: 'M10 4c0 6 2 9 8 9-6 0-8 3-8 9 0-6-2-9-8-9 6 0 8-3 8-9ZM19 2v6m-3-3h6',
  check: 'm4 12 5 5L20 6', lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
};
/** @param {keyof typeof paths} name */
export function icon(name) {
  if (!(name in paths)) throw Error(`Unknown icon: ${name}`);
  return `<svg aria-hidden="true" class="icon i-${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
// Adapted from the static ArgusMark in src/components/icons.tsx, not the app shell.
const brand = `<a href="/" aria-label="Argus home" class="brand"><svg class="mark" viewBox="0 0 32 32" aria-hidden="true" fill="currentColor"><polygon points="9,4 27,4 25,9 7,9"/><polygon points="7,11 25,11 23,16 5,16"/><polygon points="5,18 23,18 21,23 3,23"/><polygon points="13,25 31,25 29,30 11,30" fill="#5279ef"/></svg>Argus</a>`;
/** @param {string} route @param {string} title @param {string} description @param {string} content */
export function page(route, title, description, content) {
  const links = [['/#reports','Catalog'],['/#how','How it works'],['/#security','Security'],['/changelog','Changelog'],['/why-argus','Why Argus']];
  const nav = links.map(([href, label]) => `<a href="${href}"${href === route ? ' aria-current="page"' : ''}>${label}</a>`).join('\n      ');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${origin}${route}">
  <meta name="theme-color" content="#101c3d">
  <meta name="color-scheme" content="light dark">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Argus">
  <meta property="og:url" content="${origin}${route}">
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
  <link rel="stylesheet" href="/css/site.css">
  <script src="/js/site.js" defer></script>
  <script src="/_vercel/insights/script.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav">
  <div class="wrap nav-inner">
    ${brand}
    <nav id="nav-links" class="nav-links" aria-label="Primary">
      ${nav}
    </nav>
    <div class="nav-actions">
      <button class="square js-only" id="mode" aria-label="Dark mode" aria-pressed="false">${icon('moon')}${icon('sun')}</button>
      <a class="btn primary" href="/#quick-start"><span>Install<span class="wide-label"> Argus</span></span> ${icon('down')}</a>
      <button class="nav-toggle square" type="button" aria-expanded="false" aria-controls="nav-links" aria-label="Menu">${icon('menu')}</button>
    </div>
  </div>
</header>
${content.trim()}
<footer class="footer">
  <div class="wrap">
    <div class="foot-grid">
      <div>${brand}<p>Self-hosted Microsoft 365 reporting and automation.</p></div>
      <nav aria-label="Product"><strong>Product</strong><a href="/#reports">Catalog</a><a href="/#automations">Automations</a><a href="/#investigations">Investigations</a><a href="/#security">Security</a></nav>
      <nav aria-label="Learn"><strong>Resources</strong><a href="/#quick-start">Quick start</a><a href="/changelog">Changelog</a><a href="/why-argus">Why Argus?</a><a href="/disclaimer">Disclaimer</a></nav>
      <nav aria-label="Community"><strong>Community</strong><a href="${repo}">GitHub</a><a href="${repo}/discussions">Discussions</a><a href="${repo}/issues">Report an issue</a><a href="${repo}/graphs/contributors">Contributors</a></nav>
    </div>
    <p>Built by Rohi Rikman and contributors · Sponsored by <a href="https://www.griffin31.com/">Griffin31</a> · <a href="${doc('LICENSE')}">MIT License</a></p>
    <p>Powered by caffeine and questionable life choices.</p>
    <p>Not affiliated with Microsoft. Microsoft 365, Entra ID and Intune are trademarks of Microsoft.</p>
  </div>
</footer>
</body>
</html>\n`.replace(/[ \t]+$/gm, '');
}