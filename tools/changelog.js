import {esc} from './shell.js';

// Summarize dated releases for administrators. Do not republish obsolete setup instructions.
const highlightsByVersion = new Map([
  ['0.6.3', 'Updated the application framework, styling and validation dependencies, including a fix for excessive memory use in the validation library.'],
  ['0.6.2', 'The project moved to Griffin31. The sign-in screen gained clearer host commands and the database library was updated.'],
  ['0.6.1', 'Updated the web framework and React, alongside changes to account recovery at the time. For current password resets, use Users & roles or the host command.'],
  ['0.6.0', 'Added daily database snapshots, encrypted off-site backup options and retention controls. Scheduled work gained a durable queue. API tokens and an OpenAPI description made it easier to connect other tools.'],
  ['0.5.0', 'Added username and password sign-in, HTTPS in the container and audit-first automations. Run Now and scheduled work share a delivery check.'],
  ['0.4.0', 'Added color themes, redesigned the dashboard and catalog, and introduced visual and contrast tests.'],
  ['0.3.1', 'Added the option to skip empty reports, shortened email subjects and simplified permission checks in the job form.'],
  ['0.3.0', 'Added guided Microsoft consent, clearer permission checks and dashboard filters.'],
  ['0.2.0', 'Added dedicated job creation and editing, cloning, schedule previews and tags.'],
  ['0.1.0', 'The first release brought scheduled Graph reports, email delivery, editable templates and encrypted credential storage.'],
]);

/** @param {string} markdown */
export function releases(markdown) {
  const history = markdown.split(/^## /m).slice(1).filter(s=>!s.startsWith('[Unreleased]')).map((section, index) => {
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
  const [template, highlights, notes] = await Promise.all([
    read('changelog-template.html'), read('changelog-highlights.html'), read('releases.md'),
  ]);
  return template.replace('{{HIGHLIGHTS}}', highlights)
    .replace('{{ENTRIES}}', () => releases(notes));
}
