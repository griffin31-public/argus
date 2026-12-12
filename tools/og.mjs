import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || Bun.which('chromium') || undefined});
try {
  const page = await browser.newPage({viewport:{width:1200,height:630}, offline:true});
  await page.goto(new URL('./og.html',import.meta.url).href);
  const ready = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.images].every(i=>i.complete && i.naturalWidth>0) &&
      [...document.fonts].every(f=>f.status==='loaded') &&
      document.documentElement.scrollWidth<=1200 && document.documentElement.scrollHeight<=630;
  });
  assert(ready,'Check OG fonts, image, or dimensions');
  await page.screenshot({path:'og.png'});
  console.log('og.png · 1200 × 630');
} finally { await browser.close(); }
