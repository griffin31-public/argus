import {test, expect} from 'bun:test';
/** @param {string} path */
const read = path => Bun.file(path).text();
import {routes, respond} from './site.js';
import catalog from './catalog.json' with {type: 'json'};
import {pages as render} from './pages.js';
import {validate} from './validate.js';
const paths = ['/','/reporting','/automations','/templates','/install','/guides','/operations','/security','/catalog','/disclaimer','/why-argus','/changelog'];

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

test('reader-facing pages stand alone without repository referrals', async () => {
  expect([...routes.keys()].sort()).toEqual([...paths].sort());
  for (const [path,file] of routes) {
    const html = await read(file);
    expect(html.includes(`<link rel="canonical" href="https://argus.griffin31.com${path}">`), path).toBe(true);
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    for (const token of ['Powered by', 'Griffin31', 'id="mode"', 'aria-controls="nav-links"','href="/install"','href="/guides"','/fonts/plex-sans-400.woff2','Powered by caffeine and questionable life choices.']) {
      expect(html.includes(token), `${path}: ${token}`).toBe(true);
    }
    expect(html.match(/href="https:\/\/github.com\//g)?.length || 0,path).toBe(0);
    expect(/\b(?:AI|agents?|investigations?|dev|development|unreleased build)\b|ghcr\.io|--branch|shot-|RohiRIK\/argus|one-time setup code|argus\.rohi-lab\.org/i.test(html),path).toBe(false);
  }
});

test('the homepage shows the workflow and coffee personality, not the inventory', async () => {
  const html=await read('index.html');
  expect(html.includes('More time for coffee.')).toBe(true);
  for(const part of ['rule-example','/reporting','/automations','/security','/templates','/operations','/install']) expect(html.includes(part),part).toBe(true);
  expect(html).not.toContain('class="item"');
  expect(html).not.toContain('class="filters"');
});

test('self-contained onboarding, operations, automation and rights', async () => {
  for (const [file,strings] of Object.entries({
    install: ['git clone https://github.com/griffin31-public/argus.git','Global Administrator','./install.sh','secrets/argus_master_key','https://localhost:8100','id="qs1"'],
    automations:['four solution packs','Ownerless M365 Group &amp; Team Custodian Assignment','Audit','Enforce'],
    operations:['SQLite','separate worker','/api/v1/openapi.json','db:backup'],
    security:['29 catalog permissions','Mail.Send','Group.ReadWrite.All','Device.ReadWrite.All'],
    templates:['{{reportName}}','{{detailsTable}}','Preview'],
    disclaimer:['id="privacy"','MIT License','Copyright (c) 2026 Rohi Rikman'],
  })) {
    const html=await read(`${file}.html`);
    for (const text of strings) expect(html.includes(text),`${file}: ${text}`).toBe(true);
  }
});

test('changelog retains every dated section and distinguishes upcoming changes', async () => {
  const html = await read('changelog.html');
  for (const id of ['unreleased','v0-6-3','v0-6-2','v0-6-1','v0-6-0','v0-5-0','v0-4-0','v0-3-1','v0-3-0','v0-2-0','v0-1-0']) {
    expect(html.includes(`id="${id}"`), id).toBe(true);
  }
});

test('generated files match their sources', async () => {
  for (const [path, html] of Object.entries(await render())) expect(await read(path) === html,path).toBe(true);
});
test('all shipped IDs are present once; retired reports do not enter the explorer', async () => {
  const html = await read('catalog.html');
  const ids = [...html.matchAll(/<details class="item" id="item-([^"]+)"/g)].map(m => m[1]);
  const expected = [...catalog.reports,...catalog.automations].map(i=>i.id);
  expect(ids.sort()).toEqual(expected.sort());
  expect(new Set(ids).size).toBe(45);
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


test('an invalid internal destination, missing asset or dead fragment fails the build', async () => {
  for (const bad of ['/not-found','/assets/missing.svg','/disclaimer#missing']) {
    const output = await render();
    output['index.html'] = output['index.html'].replace('href="/install"',`href="${bad}"`);
    expect(() => validate(output)).toThrow(/Missing target/);
  }
});
