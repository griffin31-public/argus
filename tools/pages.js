import {home} from './home.js';
import {guides, guidePage, hub} from './guides.js';
import {inventory} from './catalog.js';
import {page} from './shell.js';
import {changelog} from './changelog.js';

export async function pages() {
  /** @param {string} name */
  const read = name => Bun.file(`tools/${name}-body.html`).text();
  return {
    ...Object.fromEntries(guides.map((g,i)=>[`${g.slug}.html`,page('/'+g.slug, `${g.name} · Argus`, g.description, guidePage(g,i))])),
    'guides.html': page('/guides', 'Guides · Argus', 'Learn to install Argus, deliver reports, audit changes, review permissions and back up your data.',hub),
    'catalog.html': page('/catalog','Report and automation catalog · Argus','Browse Microsoft 365 checks and automation policies. See permissions, prerequisites and risk before you start.',inventory),
    'index.html': page('/', 'Argus: self-hosted Microsoft 365 reporting',
      'Schedule Microsoft Graph reports, email your team when rules match and preview tenant changes with audit-first automations. Self-hosted and open source.', home),
    'why-argus.html': page('/why-argus', 'Why Argus? The hundred-eyed watchman · Argus',
      'Argus is named after Argus Panoptes, the hundred-eyed watchman of Greek myth. The story, and why it fits a tool that watches a Microsoft 365 tenant.', await read('why-argus')),
    'disclaimer.html': page('/disclaimer', 'Disclaimer · Argus',
      'Argus is provided as is, without warranty. Read the licence, tenant responsibilities and data-handling considerations.', await read('disclaimer')),
    'changelog.html': page('/changelog', 'Changelog · Argus',
      'What changed in Argus, the self-hosted Microsoft 365 reporting and automation app: product updates and release highlights.', await changelog()),
  };
}

if (import.meta.main) {
  const output = await pages();
  for (const [path, html] of Object.entries(output)) await Bun.write(path, html);
  console.log(`Rendered ${Object.keys(output).length} public HTML files.`);
}
