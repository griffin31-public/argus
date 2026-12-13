export const routes = new Map([
  ['/reporting', 'reporting.html'],
  ['/automations', 'automations.html'],
  ['/security', 'security.html'],
  ['/install', 'install.html'],
  ['/catalog', 'catalog.html'],
  ['/', 'index.html'], ['/changelog', 'changelog.html'],
  ['/disclaimer', 'disclaimer.html'], ['/why-argus', 'why-argus.html'],
]);
export const assets = [
  'favicon.svg', 'og.png', 'assets/argus-catalog-light.webp', 'assets/argus-catalog-dark.webp', 'assets/griffin31-light.png', 'assets/griffin31-dark.png', 'css/site.css', 'js/site.js',
  'fonts/plex-sans-400.woff2', 'fonts/plex-sans-500.woff2', 'fonts/plex-sans-600.woff2',
  'fonts/plex-mono-400.woff2', 'fonts/plex-mono-500.woff2',
  'fonts/plex-sans-OFL.txt', 'fonts/plex-mono-OFL.txt',
];
const paths = new Map([...routes, ...assets.map(path => /** @type {[string,string]} */ ([`/${path}`, path]))]);
/** @type {{headers:{headers:{key:string,value:string}[]}[]}} */
const config = await Bun.file('vercel.json').json();
const headers = Object.fromEntries(config.headers[0].headers.map(({key,value}) => [key,value]));
// Keep the deployment policy intact. HTTP loopback must not upgrade to TLS.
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
    const body = await page.exists() ? (await page.text()).replace('  <script src="/_vercel/insights/script.js" defer></script>\n', '') : 'Not found';
    return new Response(request.method === 'HEAD' ? null : body, {status: 404, headers: {...headers, 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store'}});
  }
  const file = Bun.file(`${base}/${name}`);
  if (!await file.exists()) return new Response('Missing build output', {status: 500});
  const body = routes.has(pathname)
    ? (await file.text()).replace('  <script src="/_vercel/insights/script.js" defer></script>\n', '')
    : file;
  return new Response(request.method === 'HEAD' ? null : body, {
    headers: {...headers, 'Content-Type': file.type, 'Cache-Control': 'no-store'},
  });
}
