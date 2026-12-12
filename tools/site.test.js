import {test, expect} from 'bun:test';
/** @param {string} path */
const read = path => Bun.file(path).text();
const pages = ['index', 'why-argus', 'disclaimer', 'changelog'];

test('the application wordmark, IBM Plex fonts and both color schemes ship locally', async () => {
  const css = await read('css/site.css');
  for (const value of ['IBM Plex Sans', 'IBM Plex Mono', 'prefers-color-scheme', 'prefers-reduced-motion', '228 12% 8.4%', '220 43% 97.3%']) {
    expect(css.includes(value), value).toBe(true);
  }
  expect((await read('favicon.svg')).includes('9,4 27,4 25,9 7,9')).toBe(true);
  for (const [, path] of css.matchAll(/url\(["']?\/(fonts\/[^"')]+)["']?\)/g)) {
    expect((await Bun.file(path).slice(0, 4).text()), path).toBe('wOF2');
  }
});
for (const page of pages) {
  test(`${page}: one current, accessible site shell`, async () => {
    const body = await read(`${page}.html`);
    for (const text of ['https://argus.griffin31.com/', 'id="mode"', 'aria-controls="nav-links"', '/#quick-start', '/fonts/plex-sans-400.woff2']) {
      expect(body.includes(text), text).toBe(true);
    }
    expect(body.match(/<h1[ >]/g)).toHaveLength(1);
    expect(body.includes('argus.rohi-lab.org')).toBe(false);
  });
}

test('homepage uses current install and catalog distinctions, without archived captures', async () => {
  const body = await read('index.html');
  for (const text of ['24 built-in', '2 community', '19 automations', '6 investigation templates', 'secrets/argus_master_key', './install.sh', '/disclaimer#ai', 'id="investigations"']) {
    expect(body.includes(text), text).toBe(true);
  }
  expect(body.match(/data-copy=/g)).toHaveLength(1);
  expect(/ghcr\.io|install\.sh docker|shot-|RohiRIK\/argus|one-time setup code|Geist|Operator role/i.test(body)).toBe(false);
});

test('changelog keeps historical anchors separate from unreleased work', async () => {
  const html = await read('changelog.html');
  for (const id of ['unreleased','v0-6-3','v0-6-2','v0-6-1','v0-6-0','v0-5-0','v0-4-0','v0-3-1','v0-3-0','v0-2-0','v0-1-0']) {
    expect(html.includes(`id="${id}"`), id).toBe(true);
  }
});

import {routes, respond} from './site.js';
import catalog from './catalog.json' with {type: 'json'};
import {pages as render} from './pages.js';

test('generated files match their sources, including the privacy deep link', async () => {
  const output = await render();
  for (const [path, html] of Object.entries(output)) expect(await read(path) === html,path).toBe(true);
  expect(output['disclaimer.html'].includes('id="ai"')).toBe(true);
});

test('all shipped IDs are present once; retired reports do not enter the explorer', async () => {
  const html = await read('index.html');
  const ids = [...html.matchAll(/<details class="item" id="item-([^"]+)"/g)].map(m => m[1]);
  const expected = [...catalog.reports,...catalog.automations,...catalog.templates].map(i=>i.id);
  expect(ids.sort()).toEqual(expected.sort());
  expect(new Set(ids).size).toBe(51);
  expect(catalog.reports.filter(i=>i.path.startsWith('community-reports/'))).toHaveLength(2);
  expect(catalog.retired.filter(id=>ids.includes(id))).toEqual([]);
  expect(new Set(catalog.automations.flatMap(i=>i.permissions)).size).toBe(29);
});

test('loopback preview refuses non-public paths, no analytics requests', async () => {
  for (const route of ['/tools/site.js','/node_modules/','/assets/shot-login.webp','/.git','/../README.md','/%2e%2e%2ftools/qa.js','/unknown']) {
    expect((await respond(new Request(`http://localhost${route}`), '.')).status).toBe(404);
  }
  for (const path of routes.keys()) {
    const r=await respond(new Request(`http://localhost${path}`), '.');
    expect(r.status).toBe(200);
    expect((await r.text()).includes('/_vercel/')).toBe(false);
  }
});

test('published share artwork does not advertise the old repository', async () => {
  const source = await read('tools/og.html');
  expect(source.includes('RohiRIK/argus')).toBe(false);
  expect(source.includes('argus.griffin31.com')).toBe(true);
});

import {validate} from './validate.js';
test('an invalid internal destination, missing asset or dead fragment fails the build', async () => {
  for (const bad of ['/not-found','/assets/missing.svg','/disclaimer#missing']) {
    const output = await render();
    output['index.html'] = output['index.html'].replace('href="#quick-start"',`href="${bad}"`);
    expect(() => validate(output)).toThrow(/Missing target/);
  }
});
test('the onboarding and capability copy keeps pack scope and admin consent explicit', async () => {
  const html = await read('index.html');
  for(const phrase of ['Global Administrator','four solution packs','Ownerless M365 Group &amp; Team Custodian Assignment','SQLite','29 catalog permissions','separate worker']) {
    expect(html.includes(phrase),phrase).toBe(true);
  }
});
