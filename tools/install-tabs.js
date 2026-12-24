import {esc, icon} from './shell.js';

import {latestTag} from './changelog.js';

const clone = (await Bun.file('tools/release-source.txt').text()).trim().replace('{{VERSION}}', latestTag);
// Names the version, so the command keeps working after a newer release. Without it, install.sh accepts only the newest.
export const docker = clone + ' && ./install.sh --version ' + latestTag;
export const prompt = (await Bun.file('tools/install-prompt.txt').text()).trimEnd();

const options = [
  {key: 'docker', label: 'Docker', code: docker, note: 'Run on a Linux server with Docker, Bun and jq. It checks and downloads the signed release image.'},
  {key: 'bun', label: 'Bun', code: [
    ...clone.split(' && '),
    'key=$(openssl rand -hex 32)',
    String.raw`printf 'ARGUS_MASTER_KEY=%s\n' "$key" > .env`,
    'bun install', 'bun run db:migrate', 'bun run db:seed', 'bun run build', 'bun run start',
  ].join('\n'),
  note: 'Requires Bun 1.4.5 and OpenSSL. Back up .env and open http://localhost:8100.'},
  {key: 'prompt', label: 'AI prompt', code: prompt,
    note: 'Paste into a coding assistant on your Linux server.',
    link: {href: '/llms.txt', label: 'Read the steps it follows'}},
];

/** Install options as tabs. Without JavaScript every option is shown in turn. @param {string} prefix */
export function installTabs(prefix) {
  const hero = prefix === 'hero';
  const tabs = hero ? [options[2], options[0], options[1]] : options;
  const id = /** @param {string} key */ key => `${prefix}-${key}`;
  return `<div class="install-tabs">
        <div class="tablist js-only" role="tablist" aria-label="Install with">${tabs.map((o, i) =>
    `<button type="button" role="tab" id="${id(o.key)}-tab" aria-controls="${id(o.key)}-panel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${o.label}${hero && i === 0 ? ' <small>Recommended</small>' : ''}</button>`).join('')}</div>
        ${tabs.map(o => `<div class="tab-panel panel-${o.key}" role="tabpanel" id="${id(o.key)}-panel" aria-labelledby="${id(o.key)}-tab">
          <p class="panel-label">${o.label}</p>
          <div class="panel-code"><pre id="${id(o.key)}" tabindex="0" aria-label="${o.label} install"><code>${esc(o.code)}</code></pre>
          <button class="js-only copy-btn" type="button" data-copy="${id(o.key)}">${icon('copy')}<span>Copy</span></button></div>
          <p class="panel-note">${esc(o.note)}${o.link ? ` <a href="${o.link.href}">${o.link.label}</a>` : ''}</p>
          <p class="copy-live" id="${id(o.key)}-live" role="status"></p>
        </div>`).join('\n        ')}
      </div>`;
}
