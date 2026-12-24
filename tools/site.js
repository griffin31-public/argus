import {topics} from './topics.js';
export const routes = new Map([
  ['/reporting', 'reporting.html'],
  ['/automations', 'automations.html'],
  ['/drift', 'drift.html'],
  ['/security', 'security.html'],
  ['/install', 'install.html'],
  ['/catalog', 'catalog.html'],
  ['/', 'index.html'], ['/changelog', 'changelog.html'],
  ['/disclaimer', 'disclaimer.html'], ['/why-argus', 'why-argus.html'],
]);
for (const {path} of topics) routes.set(path,path.slice(1)+'.html');
export const assets = [
  'assets/argus-community.webp',
  'robots.txt', 'sitemap.xml',
  'favicon.svg', 'og.png', 'assets/argus-catalog-v0-9-3-light.webp', 'assets/argus-catalog-v0-9-3-dark.webp', 'assets/griffin31-light.png', 'assets/griffin31-dark.png', 'css/site.css', 'css/catalog.css', 'js/site.js', 'llms.txt',
  'fonts/plex-sans-400.woff2', 'fonts/plex-sans-500.woff2', 'fonts/plex-sans-600.woff2',
  'fonts/plex-mono-400.woff2', 'fonts/plex-mono-500.woff2',
  'fonts/plex-sans-OFL.txt', 'fonts/plex-mono-OFL.txt',
];
const paths = new Map([...routes, ...assets.map(path => /** @type {[string,string]} */ ([`/${path}`, path]))]);
/** @type {{globalHeaders: Record<string, string>}} */
const config = await Bun.file('staticwebapp.config.json').json();
const headers = {...config.globalHeaders};
// Keep the Azure Static Web Apps policy intact. HTTP loopback must not upgrade to TLS.
headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace('upgrade-insecure-requests;', '').trim();
delete headers['Strict-Transport-Security'];
/** @param {Request} request */
export async function respond(request, base = 'dist') {
  const {pathname} = new URL(request.url);
  if (!['GET','HEAD'].includes(request.method)) return new Response('Method not allowed', {status: 405});
  if (pathname.endsWith('.html')) {
    const clean = pathname === '/index.html' ? '/' : pathname.slice(0, -5);
    if (routes.has(clean)) return new Response(null, {status: 308, headers: {Location: clean}});
  }
  const name = paths.get(pathname);
  if (!name) {
    const page = Bun.file(`${base}/404.html`);
    const body = await page.exists() ? page : 'Not found';
    return new Response(request.method === 'HEAD' ? null : body, {status: 404, headers: {...headers, 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store'}});
  }
  const file = Bun.file(`${base}/${name}`);
  if (!await file.exists()) return new Response('Missing build output', {status: 500});
  return new Response(request.method === 'HEAD' ? null : file, {
    headers: {...headers, 'Content-Type': file.type, 'Cache-Control': 'no-store'},
  });
}
