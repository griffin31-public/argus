import {home} from './home.js';
import {page} from './shell.js';
import {changelog} from './changelog.js';

export async function pages() {
  /** @param {string} name */
  const read = name => Bun.file(`tools/${name}-body.html`).text();
  return {
    'index.html': page('/', 'Argus: self-hosted Microsoft 365 reporting',
      'Schedule Microsoft Graph reports, email your team when rules match and preview tenant changes with audit-first automations. Self-hosted and open source.', home),
    'why-argus.html': page('/why-argus', 'Why Argus? The hundred-eyed watchman · Argus',
      'Argus is named after Argus Panoptes, the hundred-eyed watchman of Greek myth. The story, and why it fits a tool that watches a Microsoft 365 tenant.', await read('why-argus')),
    'disclaimer.html': page('/disclaimer', 'Disclaimer · Argus',
      'Argus is provided as is, without warranty. What that means for you, and what to know before turning on the experimental AI features.', await read('disclaimer')),
    'changelog.html': page('/changelog', 'Changelog · Argus',
      'What changed in Argus, the self-hosted Microsoft 365 reporting and automation app: release highlights and full notes.', await changelog()),
  };
}

if (import.meta.main) {
  for (const [path, html] of Object.entries(await pages())) await Bun.write(path, html);
  console.log('Rendered 4 public HTML files.');
}