import {test, expect} from 'bun:test';
/** @param {string} path */
const read = path => Bun.file(path).text();
import {routes, respond} from './site.js';
import catalog from './catalog.json' with {type: 'json'};
import published from './published-paths.json' with {type: 'json'};
import {pages as render, markdown} from './pages.js';
import {validate} from './validate.js';
import {prompt, docker} from './install-tabs.js';
import {latestTag} from './changelog.js';
// Allow only the approved install and community guide wording.
/** @param {string} html */
const allowGuideTerms = html => html.replaceAll('>AI prompt <small>Recommended</small>', '>')
  // Addresses the installer needs, not links or development builds.
  .replaceAll('<code>ghcr.io</code>','').replaceAll('<code>tuf-repo-cdn.sigstore.dev</code>','')
  .replaceAll('git clone --branch ' + latestTag + ' https://github.com/griffin31-public/argus.git','')
  .replaceAll('Create your own report with AI','').replace(/<div class="tab-panel panel-prompt"[\s\S]*?<\/p>\s*<\/div>/g,'').replaceAll('>AI prompt<','><')
  .replace(/<section id="community">[\s\S]*?<\/section>/g, section =>
    section.replace('git clone -b dev https://github.com/griffin31-public/argus.git','').replace('ask your agent to submit','').replaceAll('AI coding agent','').replaceAll('<code>dev</code>',''));
import {topics} from './topics.js';
const paths = [...topics.map(t=>t.path),'/','/reporting','/automations','/drift','/security','/install','/catalog','/disclaimer','/why-argus','/changelog'];

test('community prose preserves emphasis and links without active content', () => {
  expect(markdown('**Check** *guest* [permissions](/security)')).toContain('<strong>Check</strong> <em>guest</em> <a href="/security">permissions</a>');
  expect(markdown('<script>')).not.toContain('<script>');
  expect(()=>markdown('[unsafe](javascript:run)')).toThrow();
});

test('search discovery lists canonical pages only; section shortcuts resolve', async () => {
  /** @type {Record<string,string>} */
  const html = await render();
  const base = 'https://argus.griffin31.com';
  const titles = new Set();
  for (const file of routes.values()) {
    const page = html[file];
    const title = page.split('<title>')[1].split('</title>')[0];
    expect(title.length).toBeGreaterThan(20);
    titles.add(title);
    expect(page).toContain('href="/security#automation"');
    expect(page).toContain('href="/install#connect"');
    for (const [,id] of page.matchAll(/<section id="([^"]+)"><h2>/g)) {
      if (page.includes('class="guide-text"')) expect(page).toContain(`<section id="${id}"><h2><a class="permalink" href="#${id}"`);
    }
  }
  expect(titles.size).toBe(routes.size);
  expect(html['security.html']).toContain('Review high-privilege permissions');
  expect(html['security.html']).not.toContain('Tier-0');
  // Every catalog card is one link to its guide page.
  expect(html['catalog.html'].match(/class="row-title" href="\/catalog\//g)?.length).toBe(html['catalog.html'].match(/class="item"/g)?.length);
  expect(await read('robots.txt')).toContain(`Sitemap: ${base}/sitemap.xml`);
  const urls = [...(await read('sitemap.xml')).matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]);
  expect(urls.sort()).toEqual(paths.map(p=>base+p).sort());
});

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
    for (const token of ['id="mode"', 'aria-controls="nav-links"','href="/install"','href="/catalog"','/fonts/plex-sans-400.woff2','alt="Griffin31"']) {
      expect(html.includes(token), `${path}: ${token}`).toBe(true);
    }
    expect(html.replace(/<[^>]+>/g,'').replaceAll('&nbsp;',' ').includes('caffeine and questionable life choices.'), path).toBe(true);
    // Griffin31 once, under the footer brand; the catchphrase once, on the bottom row; no other credits.
    const footer = html.split('<footer')[1];
    expect(html.match(/alt="Griffin31"/g), path).toHaveLength(1);
    expect(footer.split('<nav')[0].includes('class="partner">Brought to you by <img alt="Griffin31"'), path).toBe(true);
    const credits = footer.split('<div class="credits">')[1].split('</div>')[0];
    expect(credits.replace(/<[^>]+>/g,'').replaceAll('&nbsp;',' ').replace(/\s+/g,' ').trim(), path).toBe('Powered by caffeine and questionable life choices.');
    expect(html.match(/Powered by/g), path).toHaveLength(1);
    expect(html.includes('Built by'), path).toBe(false);
    expect(html.match(/href="https:\/\/github.com\//g)?.length || 0,path).toBe(0);
    expect(/\b(?:AI|agents?|investigations?|dev|development|unreleased build)\b|ghcr\.io|--branch|shot-|RohiRIK\/argus|one-time setup code|argus\.rohi-lab\.org/i.test(allowGuideTerms(html)),path).toBe(false);
    // The trademark notice lives on /disclaimer, not in every footer.
    expect(html.split('<footer')[1].includes('Not affiliated'),path).toBe(false);
  }
});

test('the homepage asks for one install action and ends on the app’s brand panel', async () => {
  const html=await read('index.html');
  const main=html.split('<main')[1].split('</main>')[0];
  for (const text of ['Open source <span aria-hidden="true">·</span> MIT <span aria-hidden="true">·</span> Self-hosted',
    'Microsoft 365 problems in your inbox — <em>before they become incidents.</em>',
    'role="tablist"','data-copy="hero-docker"','data-copy="hero-bun"','data-copy="hero-prompt"','./install.sh','bun run db:migrate\nbun run db:seed','/assets/argus-catalog-v0-9-3-light.webp','/assets/argus-catalog-v0-9-3-dark.webp',
    'Connect Microsoft 365','Send a test email','Turn on reports','About 5 minutes. You can stop at any step and pick up later.',
    'Nothing needs a look? Go get coffee.','Keep an eye on Microsoft 365. Not on another cloud vendor.','Less clicking, more coffee',
    'Fix it in bulk: dry run first, undo after.','Email only when something actually changed.','Your tenant data stays on your server.',
    'href="/catalog#item-app-secrets-expiry"','href="/catalog#item-risky-users"']) expect(main.includes(text),text).toBe(true);
  expect(main).toMatch(/id="trust"[\s\S]*id="community"[\s\S]*href="\/catalog#community"[\s\S]*href="\/reporting#community"[\s\S]*id="closing"/);
  expect(main.match(/coffee|kettle|caffeine/gi)).toHaveLength(2);
  // Install appears once on the page body: the tabs. The header button and footer column link to the guide.
  expect(main.match(/href="\/install/g)).toBeNull();
  expect(main.match(/class="install-tabs"/g)).toHaveLength(1);
  expect(main.includes(Bun.escapeHTML(prompt)),'one-line prompt').toBe(true);
  expect(main).toContain('<a href="/llms.txt">Read the steps it follows</a>');
  expect(main).not.toMatch(/sample data|Example email|class="mail/);
  expect(html.split('<footer')[1]).toMatch(/<p class="powered">Powered by <span class="cup"><svg[^>]*class="icon i-cup"[\s\S]*?<\/svg>&nbsp;caffeine<\/span> and questionable life choices\.<\/p>/);
  expect(main).not.toContain('class="item"');
  for (const name of ['argus-catalog-v0-9-3-light','argus-catalog-v0-9-3-dark']) {
    expect((await Bun.file(`assets/${name}.webp`).slice(8, 12).text())).toBe('WEBP');
  }
});

test('self-contained onboarding, operations, automation and rights', async () => {
  for (const [file,strings] of Object.entries({
    install: [Bun.escapeHTML(docker),'Global Administrator','./install.sh','secrets/argus_master_key','https://localhost:8100','id="qs-docker"','id="qs-bun"','id="qs-prompt"','db:backup','/api/v1/openapi.json','separate worker','auth:reset-password'],
    reporting: ['Choose recipients','Compare runs','Risky Users · daily','New items', 'Create your own report with AI', 'Prefer to build it manually?', 'Use the argus-community-report skill to create a report that finds users without a manager.', 'git clone -b dev https://github.com/griffin31-public/argus.git', 'Manual submission only', 'Push the branch to your fork'],
    automations:['Four solution packs','Ownerless M365 Group &amp; Team Custodian Assignment','Audit','Enforce','Roll back'],
    security:['29 catalog permissions','Mail.Send','Group.ReadWrite.All','Device.ReadWrite.All','AES-256-GCM'],
    disclaimer:['id="privacy"','MIT License','Copyright (c) 2026 Rohi Rikman'],
  })) {
    const html=await read(`${file}.html`);
    for (const text of strings) expect(html.includes(text),`${file}: ${text}`).toBe(true);
  }
});

test('reporting omits the email editor section and navigation link', async () => {
  expect(await read('reporting.html')).not.toMatch(/Write the email|#templates|id="templates"|template-md|detailsTable/);
});

test('both install panels use the latest stable release in one block', async () => {
  for (const [file, prefix] of [['index.html','hero'],['install.html','qs']]) {
    const html = await read(file);
    const code = (/** @type {string} */ key) => html.split('id="'+prefix+'-'+key+'"')[1].split('<code>')[1].split('</code>')[0];
    expect(code('docker')).toBe(Bun.escapeHTML('git clone --branch '+latestTag+' https://github.com/griffin31-public/argus.git && cd argus && ./install.sh --version '+latestTag));
    expect(code('bun')).toStartWith('git clone --branch '+latestTag+' https://github.com/griffin31-public/argus.git\ncd argus\n');
    expect(code('bun')).not.toContain('&amp;&amp;');
    expect(code('bun')).toEndWith('bun run build\nbun run start');
    expect(html).not.toMatch(/\b(TAG|SHA)\b|merge-base|resolve\.ts/);
  }
});

test('install requirements describe the signed image, not a server build', async () => {
  const hosts = ['github.com','release-assets.githubusercontent.com','ghcr.io','pkg-containers.githubusercontent.com','tuf-repo-cdn.sigstore.dev'];
  for (const file of ['install.html','llms.txt']) {
    const text = await read(file);
    for (const host of hosts) expect(text.includes(host),`${file}: ${host}`).toBe(true);
    for (const tool of ['jq','Bun','curl']) expect(text.includes(tool),`${file}: ${tool}`).toBe(true);
    expect(text,file).toMatch(/signature/);
    expect(text,file).not.toMatch(/image build needs|memory for the build|Build Argus on your server/);
  }
});

test('the new Policy.Read.All permission is shown wherever an admin meets it', async () => {
  for (const id of ['conditional-access-not-enforced','conditional-access-failures']) {
    const item = catalog.reports.find(r=>r.id===id);
    expect(item?.permissions,id).toContain('Policy.Read.All');
    expect(item?.permissions,id).not.toContain('Policy.Read.ConditionalAccess');
  }
  expect((await read('install.html')).split('id="updates"')[1].split('</section>')[0]).toContain('Policy.Read.All');
  expect(await read('changelog.html')).toContain('Policy.Read.All');
  expect(await read('security.html')).toContain('id="signed"');
});

test('update steps say which versions can use Update now', async () => {
  for (const file of ['install.html','llms.txt','changelog.html']) {
    const text = (await read(file)).replace(/<[^>]+>/g,'');
    expect(text,file).toMatch(/nstallations on v0\.9\.0, v0\.9\.1, v0\.9\.2, v0\.9\.3 or v0\.9\.4 can use Update now\./);
  }
});

test('changelog shows current highlights and only the three most recent releases', async () => {
  const html = await read('changelog.html');
  const latestId = latestTag.replaceAll('.', '-');
  expect(await read('index.html')).toContain('/changelog#'+latestId);
  expect(html).toContain('<details id="'+latestId+'" open>');
  expect(html).not.toContain('Coming next');
  for (const id of ['highlights',latestId,'v0-9-4','v0-9-3']) expect(html.includes(`id="${id}"`), id).toBe(true);
  expect(html.match(/<details id="v/g)).toHaveLength(3);
});

test('generated files match their sources', async () => {
  for (const [path, html] of Object.entries(await render())) expect(await read(path) === html,path).toBe(true);
});
test('every report explains a decision and gives practical steps', async () => {
  const reasons = new Set();
  for (const {id} of catalog.reports) {
    const body = await read(`catalog/reports/${id}.html`);
    const reason = body.match(/<h2>Why it matters<\/h2>([\s\S]*?)<\/section>/)?.[1];
    expect(reason,id).toBeTruthy();
    reasons.add(reason);
    expect(body,id).toMatch(/What to do<\/h2>\s*<ol>[\s\S]*?<li>[\s\S]*?<li>[\s\S]*?<\/ol>[\s\S]*?What it finds/);
    expect(body,id).toContain('Schedule this report');
  }
  expect(reasons.size).toBe(catalog.reports.length);
});

test('all shipped IDs are present once; retired reports do not enter the explorer', async () => {
  const html = await read('catalog.html');
  const ids = [...html.matchAll(/<article class="item" id="item-([^"]+)"/g)].map(m => m[1]);
  const expected = [...catalog.reports,...catalog.automations].map(i=>i.id);
  expect(ids.sort()).toEqual(expected.sort());
  expect(new Set(ids).size).toBe(49);
  expect(html.match(/<small class="line">/g)).toHaveLength(49);
  expect(catalog.reports.filter(i=>i.path.startsWith('community-reports/'))).toHaveLength(11);
  expect(topics.map(t=>t.id).sort()).toEqual(expected.sort());
  expect(html).toContain('data-type="community"');
  const index = await read('llms.txt');
  for (const t of topics) expect(index).toContain(t.path+')');
  for (const id of ['users-without-manager','guests-invited-last-7-days']) {
    const body = await read(`catalog/reports/${id}.html`);
    expect(body).toMatch(/Why it matters[\s\S]*What to do[\s\S]*<ol>[\s\S]*<strong>Users<\/strong>[\s\S]*What it finds[\s\S]*User.Read.All[\s\S]*Schedule this report[\s\S]*Notes/);
  }
  expect(await read('reporting.html')).toContain('Tenant drift');
  expect(new Set(catalog.automations.flatMap(i=>i.permissions)).size).toBe(29);
});

test('a guide holds every fact the app shows about its catalog entry', async () => {
  for (const {item,path} of topics) {
    const body = (await read(path.slice(1)+'.html')).split('<main')[1].split('</main>')[0];
    /** @param {string | undefined} text */
    const has = text => { if (text) expect(body.includes(Bun.escapeHTML(text)),`${path}: ${text}`).toBe(true); };
    for (const text of [item.title,item.version,item.id,item.service,item.schedule,...item.permissions,...(item.prerequisites || [])]) has(text);
    has(item.summary);
    expect(body,path).toContain('<dt>Data source</dt><dd>Microsoft');
    if ('params' in item) {
      expect(body,path).toContain('<dt>Recommended mode</dt><dd>Audit</dd>');
      expect(body.includes('Settings → Protected accounts'),path).toBe(item.protects.length>0);
      expect(body.includes('High-privilege permission.'),path).toBe(['privileged-role-drift-guard','risky-workload-identity-containment'].includes(item.id));
      for (const param of /** @type {import('./pages.js').Param[]} */ (item.params)) {
        has(param.label); has(param.description);
        for (const value of [param.defaultValue].flat()) if (typeof value==='string' && !param.options) has(value);
        for (const option of param.options || []) has(option.label);
      }
      if (item.pairedReport) {
        expect(body,path).toContain(`href="/catalog/reports/${item.pairedReport}"`);
        expect(await read(`catalog/reports/${item.pairedReport}.html`),path).toContain(`href="${path}"`);
      }
    } else {
      expect(body,path).toContain('<dt>Compares with last run</dt>');
      for (const metric of ('metrics' in item && item.metrics) || []) has(metric);
      expect(body.includes('If names look scrambled'),path).toBe(['mailbox-quota','groups-and-sites-activity','onedrive-usage'].includes(item.id));
    }
  }
});

test('published guide addresses keep working: the app and its emails link to them', async () => {
  for (const {path} of topics) expect(published,'add new guides to tools/published-paths.json').toContain(path);
  // A retired guide needs a redirect in staticwebapp.config.json before its page goes away.
  const {routes: rules} = await Bun.file('staticwebapp.config.json').json();
  for (const path of published) expect(routes.has(path) || rules.some((/** @type {{route: string, redirect?: string}} */ rule)=>rule.route===path && rule.redirect),path).toBe(true);
});

test('loopback preview refuses non-public paths, no analytics requests', async () => {
  for (const route of ['/guides','/templates','/operations','/assets/coffee.svg','/tools/site.js','/node_modules/','/assets/shot-login.webp','/.git','/../README.md','/%2e%2e%2ftools/qa.js','/unknown']) {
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

test('unknown paths get the closed-eye 404 page, which is not indexed', async () => {
  const html = (await render())['404.html'];
  expect(html).toBe(await read('404.html'));
  for (const text of ['Page not found','Even Argus can’t see this one.','class="closed-eye"','<meta name="robots" content="noindex">','href="/"']) expect(html.includes(text), text).toBe(true);
  expect(html.includes('rel="canonical"')).toBe(false);
  for (const path of ['/no-such-page','/guides','/a/b/c']) {
    const r = await respond(new Request(`http://localhost${path}`), '.');
    expect(r.status, path).toBe(404);
    const body = await r.text();
    expect(body.includes('Even Argus can’t see this one.'), path).toBe(true);
    expect(body.includes('/_vercel/'), path).toBe(false);
  }
});

test('Azure Static Web Apps serves the 404 page and the shipped pages carry no Vercel scripts', async () => {
  const config = await Bun.file('staticwebapp.config.json').json();
  expect(config.responseOverrides['404']).toEqual({rewrite: '/404.html', statusCode: 404});
  expect(config.trailingSlash).toBe('never');
  for (const [file, html] of Object.entries(await render())) expect(html.includes('_vercel'), file).toBe(false);
  expect(await Bun.file('vercel.json').exists()).toBe(false);
});

test('the AI guide shares the one-line Docker install', async () => {
  const text = await read('llms.txt');
  // llmstxt.org shape: H1, summary quote, then sections; ASCII so any server charset reads it.
  expect(text).toMatch(/^# Argus\n\n> \S/);
  expect(/^[\x09\x0a\x20-\x7e]*$/.test(text)).toBe(true);
  for (const heading of ['## Install with Docker','### Leave these to the user','## After installing','## Docs','## Optional']) expect(text).toContain(`\n${heading}\n`);
  expect(text).not.toMatch(/\b(TAG|SHA)\b|merge-base|resolve\.ts/);
  for (const fact of ['docker info','docker compose version',docker,
    './install.sh update','OneDrive, Dropbox and iCloud',
    'secrets/argus_master_key','uid 1000','curl -fsk https://localhost:8100/api/health','"status":"healthy"','docker compose logs --tail 100 argus',
    'docker compose logs argus 2>&1 | grep "Admin password"','self-signed certificate','never generate a second one','ARGUS_BIND=0.0.0.0',
    'ARGUS_TLS_HOSTNAMES','auth:reset-password']) expect(text, fact).toContain(fact);
  // Steps 1 to 6, in order.
  expect([...text.matchAll(/^(\d)\. /gm)].map(([, n]) => n).join('')).toBe('123456');
  // Links stay on the site and resolve to real pages; the clone URL is command text only.
  const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map(([, href]) => href);
  expect(links.length).toBeGreaterThan(4);
  for (const href of links) {
    const url = new URL(href);
    expect(url.origin, href).toBe('https://argus.griffin31.com');
    expect(routes.has(url.pathname), href).toBe(true);
  }
  expect(text.match(/https:\/\/github\.com\//g)).toHaveLength(1);
  expect(text).not.toContain('git checkout main');
  // Keep the prompt short and point to the shared install instructions.
  expect(prompt.split(/\s+/).length).toBeLessThanOrEqual(40);
  expect(prompt.includes('\n')).toBe(false);
  expect(prompt).toContain('https://argus.griffin31.com/llms.txt');
  expect(prompt).toContain('"Install with Docker"');
  const response = await respond(new Request('http://127.0.0.1:8090/llms.txt'), '.');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toStartWith('text/plain');
});

test('motion reuses the app keyframes, animates only transform and opacity, and stays off under reduced motion', async () => {
  const css = await Bun.file('css/site.css').text();
  const js = await Bun.file('js/site.js').text();
  const frames = [...css.matchAll(/^@keyframes ([\w-]+) (\{.*\})$/gm)];
  expect(frames.map(([, name]) => name)).toContain('fade-in');
  for (const [, name, body] of frames) {
    const props = new Set([...body.matchAll(/([a-z-]+)\s*:/g)].map(([, prop]) => prop));
    expect([...props].filter(prop => prop !== 'opacity' && prop !== 'transform'), name).toEqual([]);
  }
  expect(css).toContain('--ease: cubic-bezier(.16, 1, .3, 1)');
  expect(css).toContain('@media (prefers-reduced-motion: reduce) { *, *::after, *::before { transition: none !important; animation: none !important; } }');
  expect(css.match(/@view-transition/g)).toHaveLength(1);
  expect(css).toContain('@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }');
  expect(css).toContain('@media print { .wait { opacity: 1 !important;');
  expect(js).toContain("matchMedia('(prefers-reduced-motion: reduce)')");
  expect(js).toContain("if (!still.matches && 'IntersectionObserver' in window)");
  const html = (await render())['index.html'];
  expect(html.match(/data-reveal/g)).toHaveLength(5);
  expect(html.split('id="how"')[0].includes('data-reveal')).toBe(false);
  // Light: no libraries, and the shared stylesheet and script stay small.
  expect(css.length + js.length).toBeLessThan(40_000);
});

test('Griffin31 is credited on why-argus, in llms.txt and in page metadata, never in the hero', async () => {
  const html = await render();
  for (const [file, page] of Object.entries(html)) expect(page, file).toContain('<meta name="author" content="Griffin31">');
  const why = html['why-argus.html'];
  expect(why).toContain('<h2 id="griffin31-h">Argus and Griffin31</h2>');
  expect(why).toContain('<a href="https://www.griffin31.com/">Visit griffin31.com</a>');
  expect(why.split('id="griffin31"')[1].split('</section>')[0]).not.toMatch(/\bAI\b/);
  const home = html['index.html'];
  const [, json] = home.match(/<script type="application\/ld\+json">(.*?)<\/script>/) || [];
  const schema = JSON.parse(json);
  expect(schema['@type']).toBe('SoftwareApplication');
  expect(schema.publisher).toEqual({'@type': 'Organization', name: 'Griffin31', url: 'https://www.griffin31.com/'});
  expect(Object.values(html).filter(page => page.includes('application/ld+json'))).toHaveLength(1+topics.length);
  for (const t of topics) {
    const article = await read(t.path.slice(1)+'.html');
    expect(article).toContain('TechArticle');
    expect(article).toContain('BreadcrumbList');
    expect(html['catalog.html']).toContain(`href="${t.path}"`);
  }
  // The hero and closing panel stay about Argus.
  expect(home.split('id="how"')[0].split('<main')[1].includes('Griffin31')).toBe(false);
  expect(home.split('id="closing"')[1].split('</section>')[0].includes('Griffin31')).toBe(false);
  expect(await read('llms.txt')).toContain('Maintained by Griffin31 (www.griffin31.com)');
});
