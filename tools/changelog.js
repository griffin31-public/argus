import {esc} from './shell.js';

const notes = await Bun.file('tools/releases.md').text();
const version = notes.match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
if (!version) throw Error('Missing stable release');
export const latestTag = 'v' + version;

// Summarize the three most recent releases for administrators. Do not republish obsolete setup instructions.
const shown = 3;
const highlightsByVersion = new Map([
  ['0.9.5', 'Installations on v0.9.0, v0.9.1, v0.9.2, v0.9.3 or v0.9.4 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md. If Microsoft 365 isn’t connected yet, connect it before you update from v0.9.4 or older. From this version on, an installation can update and roll back without that connection. Drift packs show their progress, stay active in the Catalog and come up in its search. A downloaded run is named after its job and the day it ran, so update any script that looks for the old name.'],
  ['0.9.4', 'Installations on v0.9.0, v0.9.1, v0.9.2 or v0.9.3 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md. Check your API tokens first: a token stops working if the account that created it is disabled or deleted, and has no more access than that account has now. The commands for finding or resetting the admin password work on a Docker Compose install. Drift says before you turn it on that a setting that is already wrong is saved as normal and isn’t reported. An expired app certificate shows as “Needs attention” in the Integrations list. If you update from v0.9.2 or older, also read the notes of v0.9.3 below.'],
  ['0.9.3', 'Installations on v0.9.0, v0.9.1 or v0.9.2 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md. If the update is refused, wait an hour and try again: older versions share GitHub’s limit of 60 requests an hour, and v0.9.3 no longer depends on it. Two Argus installations in one tenant no longer take over each other’s drift monitors, and a drift pack that Microsoft doesn’t monitor says so. The Catalog and the integration panels show less and say what to do next. If you update from v0.9.0 or v0.9.1, also approve the read-only permission Policy.Read.All: see Install.'],
  ['0.9.2', 'Installations on v0.9.0 or v0.9.1 can use Update now. From v0.8.1, use the manual bridge in INSTALL.md: too many files changed since then for its updater to check, so it refuses the update. Installing now downloads a signed image, less than half the size, instead of building one on your server. The installer checks the signature first, and later updates do too. Alerts and CSV files now cover every row, and report emails are readable on a phone. After updating, approve one new read-only permission: see Install.'],
  ['0.9.1', 'Servers on v0.8.1 and v0.9.0 can now update from the screen with Update now. The update screen explains what to do when an update can’t run.'],
  ['0.9.0', 'Argus now watches for tenant drift against an approved baseline and ships eleven community reports. You can check a community report draft on live data and run it as a job. Sign-out, outbound requests and scheduling are more robust. Existing installations upgrade manually.'],
  ['0.8.1', 'Jobs now explain why a report was removed rather than letting you start a run that will fail. The installer’s doctor command identifies the failed check.'],
  ['0.8.0', 'Reports group repeated findings and suggest fixes. Some older reports and one automation were retired. Review affected jobs after upgrading. Backups are checked before recovery and each installation gets its own Compose project.'],
  ['0.7.1', 'Updates now follow stable releases. Review changes across skipped releases and check security notices before updating.'],
  ['0.7.0', 'Argus now has a redesigned interface, centralized alerts and locally built Docker images. Before upgrading, back up your database and master key. Microsoft-only accounts need local access restored, Operators become Viewers, and custom email templates are removed.'],
  ['0.6.3', 'Updated the application framework, styling and validation dependencies, including a fix for excessive memory use in the validation library.'],
  ['0.6.2', 'The project moved to Griffin31. The sign-in screen gained clearer host commands and the database library was updated.'],
  ['0.6.1', 'Updated the web framework and React, and changed account recovery. For current password resets, use Users & roles or the host command.'],
]);

/** @param {string} markdown */
export function releases(markdown) {
  const history = markdown.split(/^## /m).slice(1).filter(s=>!s.startsWith('[Unreleased]')).slice(0, shown).map((section, index) => {
    const [heading, ...lines] = section.split('\n');
    const match = /^\[(Unreleased|\d+\.\d+\.\d+)\](?: — (\d{4}-\d{2}-\d{2}))?$/.exec(heading.trim());
    if (!match || !lines.join('').trim()) throw Error(`Invalid release section: ${heading}`);
    const [, version, date] = match;
    const label = `v${version}`;
    const id = label.toLowerCase().replaceAll('.', '-');
    const note = highlightsByVersion.get(version);
    if (!note) throw Error(`Review the new release before publication: ${version}`);
    const body = `<p>${esc(note)}</p>`;
    return `<details id="${id}"${index === 0 ? ' open' : ''}><summary>${esc(label)}${date ? `<time datetime="${date}">${date}</time>` : ''}</summary>\n<div class="cl-body">${body}</div></details>`;
  });
  if (!history.length) throw Error('Empty changelog');
  return history.join('\n');
}

export async function changelog() {
  /** @param {string} name */
  const read = name => Bun.file(`tools/${name}`).text();
  const [template, highlights] = await Promise.all([
    read('changelog-template.html'), read('changelog-highlights.html'),
  ]);
  return template.replace('{{VERSION}}', latestTag).replace('{{HIGHLIGHTS}}', highlights)
    .replace('{{ENTRIES}}', () => releases(notes));
}
