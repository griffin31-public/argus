import {networkInterfaces} from 'node:os';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { routes, respond } from './site.js';
import {topics} from './topics.js';
import {latestTag} from './changelog.js';
const live = process.argv[2];
/** @param {string} html */
const allowGuideTerms = html => html.replaceAll('>AI prompt <small>Recommended</small>', '>')
  // Addresses the installer needs, not links or development builds.
  .replaceAll('<code>ghcr.io</code>','').replaceAll('<code>tuf-repo-cdn.sigstore.dev</code>','')
  .replaceAll('git clone --branch ' + latestTag + ' https://github.com/griffin31-public/argus.git','')
  .replaceAll('Create your own report with AI','').replace(/<div class="tab-panel panel-prompt"[\s\S]*?<\/p>\s*<\/div>/g,'').replaceAll('>AI prompt<','><')
  .replace(/<section id="community">[\s\S]*?<\/section>/g, section =>
    section.replace('git clone -b dev https://github.com/griffin31-public/argus.git','').replace('ask your agent to submit','').replaceAll('AI coding agent','').replaceAll('<code>dev</code>',''));
const origin = live || 'http://127.0.0.1:8090';
const local = new URL(origin);
const ownAddresses = Object.values(networkInterfaces()).flat().map(n=>n?.address);
if (local.protocol!=='http:' || local.origin!==origin || !local.port ||
    !(local.hostname==='localhost' || ownAddresses.includes(local.hostname))) throw Error('Use a local preview address');
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || Bun.which('chromium') || undefined});
/** @type {string[]} */
const errors = [];
const checks = [];
const sizes = [[320,660],[390,844],[768,1024],[844,390],[861,768],[920,768],[1024,768],[1440,960]];
const focusMenu = '.nav-toggle';
/** @param {'dark'|'light'} scheme @param {boolean} [js] @param {'reduce'|'no-preference'} [motion] */
async function contextFor(scheme, js = true, motion = 'reduce') {
  const context = await browser.newContext({colorScheme:scheme, javaScriptEnabled:js, reducedMotion:motion});
  await context.route('**/*',async route => {
    const req = route.request();
    if (new URL(req.url()).origin !== origin) { errors.push(`Unexpected request: ${req.url()}`); return route.abort(); }
    if (live) return route.continue();
    const r = await respond(new Request(req.url()), '.');
    return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(3300);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {if (m.type()==='error') errors.push(m.text());});
  page.on('response', r=>{if(r.status()>=400) errors.push(`${r.status()} ${r.url()}`);});
  return {page,context};
}
try {
  for (const scheme of /** @type {const} */ (['light','dark'])) {
    const {page,context} = await contextFor(scheme);
    for(const path of routes.keys()) {
      const response = await page.goto(origin+path);
      assert(response);
      assert.equal(response.status(),200);
      const source = await response.text();
      assert(!/\b(?:ai|agents?|investigations?|dev|development)\b|--branch|ghcr\.io/i.test(allowGuideTerms(source)),`stale content ${path}`);
      assert.equal(await page.locator('a[href*="github.com"]').count(),0);
      assert(await page.locator('footer .partner').isVisible());
      const heading = await page.locator('h1').innerText();
      const pattern = ({'/':/before they become incidents/, '/why-argus':/Why Argus/, '/disclaimer':/Disclaimer/, '/changelog':/Changelog/,
        '/install':/keep it running/, '/reporting':/right email/,
        '/catalog':/^What needs attention\?$/, '/automations':/See the change/, '/drift':/setting changes/, '/security':/granting/})[path] || topics.find(t=>t.path===path)?.title;
      assert(pattern);
      if (typeof pattern === 'string') assert.equal(heading,pattern);
      else assert.match(heading, pattern);
      assert.equal(await page.locator('#mode').getAttribute('aria-pressed'),String(scheme==='dark'), 'theme sync');
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        const bad = await page.evaluate(async ()=>{
          await document.fonts.ready;
          const issues=[];
          if(document.documentElement.scrollWidth>innerWidth) issues.push('overflow');
          if(![...document.fonts].some(f=>f.family.includes('IBM Plex Sans')&&f.status==='loaded')) issues.push('font');
          const shown=[...document.images].filter(i=>i.getClientRects().length);
          // A lazy image far below the fold never loads, so decode() would wait forever.
          for(const i of shown) i.loading='eager';
          await Promise.all(shown.map(i=>i.decode().catch(()=>{})));
          if(shown.some(i=>!i.complete||!i.naturalWidth)) issues.push('image');
          if(document.querySelectorAll('.hero-shot img').length && shown.filter(i=>i.closest('.hero-shot')).length!==1) issues.push('theme image');
          if([...document.querySelectorAll('.nav-links a')].some(a=>a.getBoundingClientRect().height>48)) issues.push('navigation wrap');
          return issues;
        });
        assert.deepEqual(bad,[],`${path} ${scheme} ${width}: ${bad.join(',')}`);
        if(width<=1000){
          const header = await page.locator('.nav').boundingBox();
          assert(header && header.height <= 66, `wrapped header ${width}`);
          if (path==='/catalog') {
            const box = await page.locator('#query').boundingBox();
            assert(box && box.width>=160, `collapsed search ${width}`);
          }
          await page.locator(focusMenu).click();
          const menu=page.locator('#nav-links');
          assert(await menu.isVisible());
          const rect=await menu.boundingBox();
          assert(rect && rect.y+rect.height<=height+1, `clipped menu ${width}`);
          await menu.locator('a').last().focus();
          await page.keyboard.press('Escape');
          assert(!await menu.isVisible());
          assert(await page.locator(focusMenu).evaluate(e=>e===document.activeElement));
        }
        checks.push([path,scheme,width]);
      }
      await page.locator('#mode').click();
      await page.reload();
      assert.equal(await page.locator('#mode').getAttribute('aria-pressed'),String(scheme!=='dark'));
      await page.locator('#mode').click();
    }
    for(const width of [390,1440]) {
      await page.setViewportSize({width,height:900});
      await page.goto(origin+'/');
      await page.locator('.steps a[href="/catalog#item-app-secrets-expiry"]').click();
      await page.locator('#item-app-secrets-expiry:target').waitFor({state:'visible'});
      await page.goto(origin+'/catalog');
      const count=()=>page.locator('.item:visible').count();
      for(const [kind,total] of [['report',31],['action',18],['community',11],['all',49]]) {
        await page.locator(`[data-type="${kind}"]`).click();
        const more=page.locator('#more');
        for(let i=0;i<10&&await more.isVisible();i++) await more.click();
        assert.equal(await count(),total);
      }
      assert(await page.locator('.filter').evaluateAll(buttons=>buttons.every(b=>b.getBoundingClientRect().height<50)), 'Wrapped filter label');
      await page.locator('[data-term=MFA]').click();
      await page.locator('#item-mfa-registration .row-title').click();
      await page.getByRole('heading',{name:'What to do',exact:true}).waitFor();
      assert.equal(await page.locator('.steps-list li').count(),3);
      await page.goto(origin+'/catalog');
      await page.goto(origin+'/');
      await page.locator('#community a[href="/catalog#community"]').click();
      await page.locator('[data-type=community][aria-pressed=true]').waitFor();
      assert.equal(await count(),11);
      await page.fill('#query','manager');
      await page.locator('.item:visible .row-title').click();
      assert.equal(new URL(page.url()).pathname,'/catalog/reports/users-without-manager');
      await page.locator('.back').click();
      await page.locator('#item-users-without-manager:target').waitFor({state:'visible'});
      await page.fill('#query','phone-mfa-reliance');
      assert.equal(await count(),1);
      // A card has no toggle: the whole card is the link to its guide page.
      assert.equal(await page.locator('.item:visible summary, .item:visible .peek').count(),0);
      assert.match(await page.locator('.item:visible .row-title').getAttribute('href') || '',/\/phone-mfa-reliance$/);
      await page.fill('#query','no-such-argus-entry');
      assert.equal(await count(),0);
      await page.locator('#reset').click();
      assert(await count()>0);
      await page.goto(origin+'/catalog#automations');
      assert.equal(await page.locator('[data-type=action]').getAttribute('aria-pressed'),'true');
      await page.goto(origin+'/#item-phone-mfa-reliance');
      await page.locator('#item-phone-mfa-reliance:target').waitFor({state:'visible'});
      await page.goto(origin+'/');
      assert.deepEqual(await page.locator('.hero [role=tab]').evaluateAll(tabs=>tabs.map(t=>t.id)), ['hero-prompt-tab','hero-docker-tab','hero-bun-tab']);
      assert.equal(await page.locator('#hero-prompt-tab small').innerText(),'Recommended');
      assert(await page.locator('#hero-prompt-panel').isVisible());
      await page.locator('#hero-prompt-tab').focus();
      await page.keyboard.press('ArrowRight');
      assert(await page.locator('#hero-docker-panel').isVisible());
      assert(!await page.locator('#hero-bun-panel').isVisible());
      await page.locator('[data-copy="hero-docker"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#hero-docker-live')?.textContent));
      await page.locator('#hero-bun-tab').click();
      assert(await page.locator('#hero-bun-panel').isVisible());
      assert(!await page.locator('#hero-docker-panel').isVisible());
      await page.locator('[data-copy="hero-bun"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#hero-bun-live')?.textContent));
      await page.locator('#hero-bun-tab').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#hero-prompt-tab').getAttribute('aria-selected'),'true');
      assert(await page.locator('#hero-prompt-tab').evaluate(e=>e===document.activeElement));
      assert(await page.locator('#hero-prompt-panel').isVisible());
      await page.keyboard.press('End');
      assert.equal(await page.locator('#hero-bun-tab').getAttribute('aria-selected'),'true');
      await page.keyboard.press('Home');
      assert.equal(await page.locator('#hero-prompt-tab').getAttribute('aria-selected'),'true');
      const llms = await page.goto(origin+'/llms.txt');
      assert(llms);
      assert.equal(llms.status(),200);
      assert((await llms.text()).startsWith('# Argus\n'));
      await page.goto(origin+'/install');
      await page.locator('[data-copy="qs-docker"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#qs-docker-live')?.textContent));
      await page.locator('[data-copy="backup-cmd"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#backup-cmd-live')?.textContent));
      await page.goto(origin+'/reporting#community');
      assert.equal(await page.locator('#community-clone').textContent(), 'git clone -b dev https://github.com/griffin31-public/argus.git');
      await page.locator('[data-copy="community-clone"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#community-clone-live')?.textContent));
      assert.equal(await page.locator('#community-prompt').textContent(), 'Use the argus-community-report skill to create a report that finds users without a manager.');
      await page.locator('[data-copy="community-prompt"]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#community-prompt-live')?.textContent));
      await page.goto(origin+'/changelog#v0-9-0');
      await page.locator('#v0-9-0[open] .cl-body').waitFor({state:'visible'});
      await page.goto(origin+'/disclaimer#privacy');
      await page.waitForFunction(()=>{const notice=document.getElementById('privacy');const header=document.querySelector('header');return notice && header && notice.getBoundingClientRect().top>=header.offsetHeight && notice.getBoundingClientRect().top<innerHeight;});
    }
    await context.close();
  }
  // Motion: the reveal arms only below the fold and always ends fully visible; reduced motion runs nothing.
  for (const motion of /** @type {const} */ (['no-preference','reduce'])) {
    const {page,context} = await contextFor('light', true, motion);
    for (const width of [390,1440]) {
      await page.setViewportSize({width,height:900});
      await page.goto(origin+'/');
      const start = await page.evaluate(() => {
        const waiting = [...document.querySelectorAll('.wait')];
        const h1 = document.querySelector('.hero h1');
        return {waiting: waiting.length, aboveFold: waiting.some(n => n.getBoundingClientRect().top <= innerHeight), hero: h1 ? getComputedStyle(h1).opacity : ''};
      });
      assert(!start.aboveFold && start.hero === '1', `${motion} ${width}: first screen hidden`);
      assert(motion === 'reduce' ? start.waiting === 0 : start.waiting > 0, `${motion} ${width}: ${start.waiting} waiting`);
      await page.evaluate(async () => {
        for (let y = 0; y <= document.documentElement.scrollHeight; y += 300) {
          scrollTo(0, y);
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        }
        await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished));
      });
      const end = await page.evaluate(() => ({
        hidden: [...document.querySelectorAll('[data-reveal] > *')].filter(n => getComputedStyle(n).opacity !== '1').length,
        running: document.getAnimations().length,
        steam: Boolean(document.querySelector('.powered .cup.live')),
      }));
      assert.equal(end.hidden, 0, `${motion} ${width}: content left hidden`);
      if (motion === 'reduce') assert(end.running === 0 && !end.steam, `reduced motion still animates at ${width}`);
      else assert(end.steam, `cup not steaming at ${width}`);
    }
    await context.close();
  }
  const {page,context}=await contextFor('light',false);
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/');
  assert(await page.locator('#nav-links').isVisible());
  assert(await page.locator('.hero-shot .for-light').isVisible());
  for (const key of ['docker','bun','prompt']) assert(await page.locator(`#hero-${key}`).isVisible(), `no-JS ${key}`);
  await page.goto(origin+'/catalog');
  assert.equal(await page.locator('.item:visible').count(),49);
  await page.goto(origin+'/install');
  assert(await page.locator('#qs-docker').isVisible());
  await context.close();
  assert.deepEqual(errors,[]);
  console.log(`PASS: ${checks.length} route/theme/viewport checks; keyboard, menu, theme persistence, catalog, hero shot per theme, install tabs (click, keys, copy, llms.txt), steps, copy buttons, release links, motion (reveal, steam, reduced motion), no-JS; zero console or request errors.`);
} finally { await browser.close(); }
