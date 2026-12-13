import {assets, routes} from './site.js';
import {origin} from './shell.js';

/** @param {Record<string, string>} output */
export function validate(output) {
  let internal = 0;
  const external = new Set();
  const ids = new Map();
  for (const [path,file] of routes) {
    const html = output[file];
    if (!html || !html.includes(`rel="canonical" href="${origin}${path}"`)) throw Error(`Bad canonical: ${path}`);
    if (/\b(?:TODO|FIXME)\b|lorem ipsum|\{\{(?:ENTRIES|HIGHLIGHTS|SOURCE)\}\}|<img [^>]*shot-/i.test(html)) throw Error(`Stale markup in ${file}`);
    const names = [...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
    if (names.length !== new Set(names).size) throw Error(`Duplicate ID: ${file}`);
    ids.set(path,new Set(names));
  }
  const missing = output['404.html'];
  if (!missing) throw Error('Missing page: 404.html');
  ids.set('/404', new Set([...missing.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1])));
  // The 404 page has no canonical URL and nothing links into it, but its own links must resolve.
  for (const [path,file] of [...routes, ['/404','404.html']]) {
    const html=output[file];
    if (!html) throw Error(`Missing page: ${file}`);
    for (const [,kind,value] of html.matchAll(/\s(href|src|data-copy|aria-controls|aria-labelledby)="([^"]*)"/g)) {
      if (!value || value==='#') throw Error(`Empty target: ${file}`);
      const url = new URL(['href','src'].includes(kind) ? value : `#${value}`, origin+path);
      if (url.origin !== origin) {
        if (url.protocol !== 'https:' || kind !== 'href') throw Error(`Unexpected remote dependency: ${value}`);
        if (url.hostname==='github.com') {
          throw Error(`Keep guidance on the site: ${path} → ${value}`);
        }
        external.add(value);
        continue;
      }
      if (url.pathname === '/_vercel/insights/script.js' && kind==='src') continue;
      if (assets.includes(url.pathname.slice(1)) && !url.hash) continue;
      if (!ids.has(url.pathname) || (url.hash && !ids.get(url.pathname).has(url.hash.slice(1)))) {
        throw Error(`Missing target ${value} in ${file}`);
      }
      if (kind==='href' && !value.startsWith(origin)) internal++;
    }
  }
  return {internal, external:external.size};
}
