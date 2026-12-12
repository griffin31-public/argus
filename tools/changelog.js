import {doc, esc, origin} from './shell.js';

/** @param {string} markdown */
export function releases(markdown) {
  const history = markdown.split(/^## /m).slice(1).map((section, index) => {
    const [heading, ...lines] = section.split('\n');
    const match = /^\[(Unreleased|\d+\.\d+\.\d+)\](?: — (\d{4}-\d{2}-\d{2}))?$/.exec(heading.trim());
    if (!match || !lines.join('').trim()) throw Error(`Invalid release section: ${heading}`);
    const [, version, date] = match;
    const label = version === 'Unreleased' ? 'Unreleased' : `v${version}`;
    const id = label.toLowerCase().replaceAll('.', '-');
    const body = Bun.markdown.html(lines.join('\n').trim(), {tables: true})
      .replaceAll(`href="${origin}/disclaimer#ai"`, 'href="/disclaimer#ai"');
    // Release text is never treated as an arbitrary HTML template.
    for (const [tag] of body.matchAll(/<[^>]+>/g)) {
      if (!/^<\/?(?:p|ul|li|ol|h3|h4|strong|code|em|pre|blockquote|table|thead|tr|th|td|tbody)>$/.test(tag) &&
          tag !== '<a href="/disclaimer#ai">' && tag !== '</a>') throw Error(`Unexpected markup: ${tag}`);
    }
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
  return template.replace('{{HIGHLIGHTS}}', highlights).replace('{{SOURCE}}', doc('CHANGELOG.md'))
    .replace('{{ENTRIES}}', () => releases(notes));
}