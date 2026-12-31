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
  const credit = scope.locator(mobile ? '.sc-heading .sc-label' : '.king-credit').first();
  assert.equal(await credit.textContent({timeout:6000}),lang==='it' ? 'Il nuovo King presenta' : 'The new King presents');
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
      assert(await scope.locator('#master .sc-star').evaluate(el=>{
        const art=el.getBoundingClientRect(), title=el.previousElementSibling.getBoundingClientRect();
        const cta=document.querySelector('#master .sc-cta').getBoundingClientRect();
        return art.width>80 && art.right<=innerWidth && title.right<=art.left+1 &&
          (art.bottom<=cta.top || art.right<=cta.left) && el.getAttribute('aria-hidden')==='true';
      }),[lang,width,height].join(' '));
      for(const i of [0,1,2,3]) {
        await move(i+.5);
        await page.locator('.sc-stage[data-index="'+i+'"][data-inside]').waitFor({timeout:3000});
        const copy=page.locator('.sc-chapter[aria-hidden="false"]');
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
    const opacity=()=>scope.locator('.sc-chapter[aria-hidden=false] .sc-verse').evaluate(el=>Number(getComputedStyle(el).opacity));
    assert(await opacity()<1);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await opacity(),1);

    // Reproduce inline wrappers inserted by a translator before any further scroll.
    assert.equal(await page.locator('.sc-story[translate=yes] .sc-chapter').count(),4);
    await page.setViewportSize({width:320,height:568});
    await page.waitForTimeout(140);
    await page.evaluate(()=>{
      document.documentElement.lang='de';
      document.querySelectorAll('.sc-chapter').forEach((el,i)=>{
        const title=el.querySelector('.sc-accent'), copy=el.querySelector('.sc-sentence');
        const wrap=(text)=>{const font=document.createElement('font');font.textContent=text;return font;};
        title.replaceChildren(wrap('deiner eigenen Stimme.'));
        copy.replaceChildren(wrap('Kapitel '+i+' – Nimm mit deiner Stimme einen Rhythmus auf. Bitte deine KI, daraus mit Roccia Audio einen Beat zu machen.'));
      });
    });
    for(const i of [0,2,1,3,0]) {
      await move(i+.5);
      const active=page.locator('.sc-stage[data-index="'+i+'"] .sc-chapter[aria-hidden=false]');
      await active.waitFor({timeout:3000});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert((await active.innerText()).includes('Kapitel '+i));
      assert(await active.evaluate(el=>[...el.querySelectorAll('.sc-ink,.sc-sentence')].every(node=>{
        const r=node.getBoundingClientRect();
        return r.left>=0 && r.right<=innerWidth && r.top>=innerHeight*.09 && r.bottom<=innerHeight*.9;
      })));
    }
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
