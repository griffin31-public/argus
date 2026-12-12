import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { routes, respond } from './site.js';
const live = process.argv[2];
const origin = live || 'http://127.0.0.1:8090';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) throw Error('Loopback only');
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || Bun.which('chromium') || undefined});
/** @type {string[]} */
const errors = [];
const checks = [];
const sizes = [[320,660],[390,844],[768,1024],[844,390],[861,768],[920,768],[1024,768],[1440,960]];
const focusMenu = '.nav-toggle';
/** @param {'dark'|'light'} scheme */
async function contextFor(scheme, js = true) {
  const context = await browser.newContext({colorScheme:scheme, javaScriptEnabled:js, reducedMotion:'reduce'});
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
      const heading = await page.locator('h1').innerText();
      const pattern = ({'/':/Microsoft 365/, '/why-argus':/Why Argus/, '/disclaimer':/Disclaimer/, '/changelog':/Changelog/})[path];
      assert(pattern);
      assert.match(heading, pattern);
      assert.equal(await page.locator('#mode').getAttribute('aria-pressed'),String(scheme==='dark'), 'theme sync');
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        const bad = await page.evaluate(async ()=>{
          await document.fonts.ready;
          const issues=[];
          if(document.documentElement.scrollWidth>innerWidth) issues.push('overflow');
          if(![...document.fonts].some(f=>f.family.includes('IBM Plex Sans')&&f.status==='loaded')) issues.push('font');
          if([...document.images].some(i=>!i.complete||!i.naturalWidth)) issues.push('image');
          if([...document.querySelectorAll('.nav-links a')].some(a=>a.getBoundingClientRect().height>48)) issues.push('navigation wrap');
          return issues;
        });
        assert.deepEqual(bad,[],`${path} ${scheme} ${width}: ${bad.join(',')}`);
        if(width<=1000){
          const header = await page.locator('.nav').boundingBox();
          assert(header && header.height <= 66, `wrapped header ${width}`);
          if (path==='/') {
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
      const count=()=>page.locator('.item:visible').count();
      for(const [kind,total] of [['report',26],['action',19],['ai',6],['all',51]]) {
        await page.locator(`[data-type="${kind}"]`).click();
        const more=page.locator('#more');
        for(let i=0;i<10&&await more.isVisible();i++) await more.click();
        assert.equal(await count(),total);
      }
      await page.fill('#query','phone-mfa-reliance');
      assert.equal(await count(),1);
      await page.locator('.item:visible summary').first().click();
      assert(await page.locator('.item:visible .item-info').first().isVisible());
      await page.fill('#query','no-such-argus-entry');
      assert.equal(await count(),0);
      await page.locator('#reset').click();
      assert(await count()>0);
      await page.locator('.example .text-link:visible').first().click();
      await page.locator('#item-app-secrets-expiry[open] .item-info').waitFor({state:'visible'});
      await page.locator('[data-copy]').click();
      await page.waitForFunction(()=>Boolean(document.querySelector('#copy-live')?.textContent));
      await page.goto(origin+'/changelog#v0-5-0');
      await page.locator('#v0-5-0[open] .cl-body').waitFor({state:'visible'});
      await page.goto(origin+'/disclaimer#ai');
      await page.waitForFunction(()=>{const ai=document.getElementById('ai');const header=document.querySelector('header');return ai && header && ai.getBoundingClientRect().top>=header.offsetHeight && ai.getBoundingClientRect().top<innerHeight;});
    }
    await context.close();
  }
  const {page,context}=await contextFor('light',false);
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/');
  assert(await page.locator('#nav-links').isVisible());
  assert.equal(await page.locator('.item:visible').count(),51);
  assert(await page.locator('#qs1').isVisible());
  await context.close();
  assert.deepEqual(errors,[]);
  console.log(`PASS: ${checks.length} route/theme/viewport checks; keyboard, menu, theme persistence, catalog, copy, release links, no-JS; zero console or request errors.`);
} finally { await browser.close(); }