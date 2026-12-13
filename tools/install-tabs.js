import {esc, icon} from './shell.js';

// Sources at ee43860b: README.md (Quick start), INSTALL.md and docs/04-Guides/ADVANCED.md
// ("Local (from source with Bun)"; the .env line follows CONTRIBUTING.md). The prompt tab is one line
// that points at /llms.txt, which carries the README's "Let an AI coding agent do it" steps.
const clone = 'git clone https://github.com/griffin31-public/argus.git && cd argus';
export const prompt = (await Bun.file('tools/install-prompt.txt').text()).trimEnd();

const options = [
  {key: 'docker', label: 'Docker', code: `${clone}\n./install.sh`,
    note: 'Needs Docker with Compose v2, git, openssl and about 2 GB of free memory for the build. Prints the admin password and opens on https://localhost:8100.'},
  {key: 'bun', label: 'Bun', code: [
    clone,
    String.raw`printf 'ARGUS_MASTER_KEY=%s\n' "$(openssl rand -hex 32)" > .env`,
    'bun install',
    'bun run db:migrate && bun run db:seed',
    'bun run build && bun run start',
  ].join('\n'),
  note: 'Runs from source with Bun 1.3+ and openssl, on plain HTTP at http://localhost:8100. The admin password appears in the server output. .env holds the master key: keep a copy off the server.'},
  {key: 'prompt', label: 'AI prompt', code: prompt,
    note: 'Paste into a coding assistant that can run commands on this host. It installs with Docker, checks health and reports back; the admin password and master key stay with you.',
    link: {href: '/llms.txt', label: 'Read the steps it follows'}},
];

/** Install options as tabs. Without JavaScript every option is shown in turn. @param {string} prefix */
export function installTabs(prefix) {
  const id = /** @param {string} key */ key => `${prefix}-${key}`;
  return `<div class="install-tabs">
        <div class="tablist js-only" role="tablist" aria-label="Install with">${options.map((o, i) =>
    `<button type="button" role="tab" id="${id(o.key)}-tab" aria-controls="${id(o.key)}-panel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${o.label}</button>`).join('')}</div>
        ${options.map(o => `<div class="tab-panel panel-${o.key}" role="tabpanel" id="${id(o.key)}-panel" aria-labelledby="${id(o.key)}-tab">
          <p class="panel-label">${o.label}</p>
          <div class="panel-code"><pre id="${id(o.key)}" tabindex="0" aria-label="${o.label} install"><code>${esc(o.code)}</code></pre>
          <button class="js-only copy-btn" type="button" data-copy="${id(o.key)}">${icon('copy')}<span>Copy</span></button></div>
          <p class="panel-note">${esc(o.note)}${o.link ? ` <a href="${o.link.href}">${o.link.label}</a>` : ''}</p>
          <p class="copy-live" id="${id(o.key)}-live" role="status"></p>
        </div>`).join('\n        ')}
      </div>`;
}
