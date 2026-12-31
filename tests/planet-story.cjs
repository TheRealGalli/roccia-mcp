// Run with SHOWCASE_ROOT pointing to the built public portal. No external requests.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.env.SHOWCASE_ROOT);
const site = 'https://studio.test';
const repo = 'https://github.com/TheRealGalli/roccia-mcp';

async function test(browser, lang, mobile) {
  const page = await browser.newPage({isMobile:mobile, hasTouch:mobile, viewport:mobile ?
    {width:390,height:844} : {width:1440,height:900}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (url.origin !== site || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      errors.push(url.pathname);
      return route.abort();
    }
    return route.fulfill({path:file});
  });
  await page.goto(site + '/?lang=' + lang);
  const scope = page.locator(mobile ? '#presentazione' : '#avvio');
  await scope.locator('[data-az=come]').first().click({timeout:6000});
  assert.equal(await scope.locator('dialog.king-guide a.king-listen').first().getAttribute('href'),repo);
  assert.equal(await scope.locator('a[download],a[href*="modules.html"]').count(),0);
  await page.keyboard.press('Escape');
  if (!mobile) {
    await scope.locator('[data-az=usa]').waitFor();
    assert.equal(await scope.locator('.king-actions a.king-mcp').getAttribute('href'), repo);
    assert.equal(await page.locator('.sc-story').count(),0);
  } else {
    assert.equal(await scope.locator('#master .sc-cta').getAttribute('href'),repo);
    await page.evaluate(()=>document.fonts.ready);
    const move = pos => page.evaluate(p => {
      const section=document.querySelector('#supercastle');
      document.querySelector('#presentazione').scrollTop=section.offsetTop +
        p * (section.offsetHeight-section.firstElementChild.offsetHeight)/4;
    },pos);
    for(const [width,height] of [[320,568],[390,844],[768,1024],[844,390]]) {
      await page.setViewportSize({width,height});
      await page.waitForTimeout(100);
      for(const i of [0,1,2,3]) {
        await move(i+.5);
        await page.locator('.sc-stage[data-index="'+i+'"][data-inside]').waitFor({timeout:3000});
        const copy=page.locator('.sc-story');
        assert((await copy.innerText()).includes(['Roccia Audio','Roccia Vision','video','GitHub'][i]));
        assert(await copy.evaluate(el => [...el.children].every(c => {
          const box=c.getBoundingClientRect();
          return getComputedStyle(c).opacity==='1' && box.top>=0 && box.bottom<=innerHeight+1 &&
            c.scrollWidth<=c.clientWidth+1 && document.elementFromPoint(innerWidth/2,innerHeight/2)?.closest('.sc-orbit');
        })),[lang,width,height,i].join(' '));
      }
    }
    await move(3.1);
    await page.waitForTimeout(120);
    const opacity=()=>scope.locator('.sc-verse').evaluate(el=>Number(getComputedStyle(el).opacity));
    assert(await opacity()<1);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await opacity(),1);
  }
  assert.deepEqual(errors,[]);
  await page.close();
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    for(const lang of ['it','en']) for(const mobile of [false,true]) await test(browser,lang,mobile);
    console.log('Portal links, mobile chapters and reduced motion OK');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
