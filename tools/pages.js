import {home} from './home.js';
import {guides, guidePage} from './guides.js';
import {inventory} from './catalog.js';
import {page, origin} from './shell.js';
import {routes} from './site.js';

export function discovery() {
  const entries = [...routes.keys()].sort().map(path => `  <url><loc>${origin}${path}</loc></url>`);
  return {
    'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`,
  };
}
import {changelog} from './changelog.js';
import {notFound} from './not-found.js';

export async function pages() {
  /** @param {string} name */
  const read = name => Bun.file(`tools/${name}-body.html`).text();
  return {
    ...Object.fromEntries(guides.map((g,i)=>[`${g.slug}.html`,page('/'+g.slug, `${g.title} · Argus`, g.description, guidePage(g,i))])),
    'catalog.html': page('/catalog','Microsoft 365 report and automation catalog · Argus','Browse Microsoft 365 checks and automation policies. See permissions, prerequisites and risk before you start.',inventory),
    'index.html': page('/', 'Argus: self-hosted Microsoft 365 reporting and automation',
      'Scheduled Microsoft 365 checks that email your team only when something needs attention, plus audit-first automations. Self-hosted and open source.', home,
      {schema: {
        '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Argus', url: 'https://argus.griffin31.com/',
        description: 'Self-hosted reporting and automation for Microsoft 365.', applicationCategory: 'BusinessApplication',
        license: 'https://opensource.org/licenses/MIT', isAccessibleForFree: true,
        publisher: {'@type': 'Organization', name: 'Griffin31', url: 'https://www.griffin31.com/'},
      }}),
    'why-argus.html': page('/why-argus', 'Why Argus? The name and the team behind the project',
      'Learn how Argus got its name and how Griffin31 maintains the open-source Microsoft 365 reporting and automation project.', await read('why-argus')),
    'disclaimer.html': page('/disclaimer', 'Disclaimer, MIT license and data handling · Argus',
      'Argus is provided as is, without warranty. Read the licence, tenant responsibilities and data-handling considerations.', await read('disclaimer')),
    'changelog.html': page('/changelog', 'Argus release notes and upcoming changes',
      'What changed in the latest Argus releases, and what’s coming next.', await changelog()),
    // Azure Static Web Apps serves 404.html for unknown paths (staticwebapp.config.json); so does the local preview.
    '404.html': page('/404', 'Page not found · Argus', 'This page doesn’t exist, or it was moved or deleted.', notFound, {notFound: true}),
  };
}

if (import.meta.main) {
  const output = await pages();
  for (const [path, html] of Object.entries({...output,...discovery()})) await Bun.write(path, html);
  console.log(`Rendered ${Object.keys(output).length} HTML files.`);
}
