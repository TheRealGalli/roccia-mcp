// Exercise the same entry point, CSP and project controls as a desktop visitor.
// DEMO_URL can point to the self-contained HTML or the published site.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(process.env.SHOWCASE_ROOT || path.join(__dirname,'../../../src/roccia_music/studio/web'));
const testSite = 'https://studio.test/';
const url = process.env.DEMO_URL || testSite;

async function test(page) {
  const issues=[];
  page.on('pageerror',err=>issues.push(err.message));
  page.on('console',msg=>{
    if(msg.type()==='error') issues.push(msg.text().slice(0,200));
  });
  if(url===testSite) await page.route('**/*',route=>{
    const loc=new URL(route.request().url());
    const file=path.resolve(root,'.'+(loc.pathname==='/'?'/index.html':loc.pathname));
    if(loc.origin+'/'!==testSite || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{ window.copied=text; }}});
    window.AudioContext=class extends window.AudioContext {
      constructor(options) {super({...options,sinkId:{type:'none'}});}
    };
  });
  page.setDefaultTimeout(7500);
  await page.goto(url);
  const language = await page.locator('html').getAttribute('lang');
  assert(['en','it'].includes(language));
  const demo = page.locator('#avvio [data-az=demo]');
  const frame = page.frameLocator('.studio-demo-frame');
  const panel = frame.locator('.dt-panel');
  const action = name=>frame.locator('[data-tour='+name+']');
  const history=await page.evaluate(()=>window.history.length);
  async function check(n) {
    await panel.locator('.dt-index').getByText(String(n).padStart(2,'0')+' / 26').waitFor();
    assert.equal(await frame.locator('[data-tour=auto], [data-tour=pause]').count(),0);
    assert.deepEqual(await panel.locator('button,select,textarea').evaluateAll(nodes=>nodes.map(el=>el.dataset.tour)),['exit','back','next']);
    const rect=await panel.boundingBox();
    assert(rect && rect.x>=-1 && rect.y>=-1 && rect.x+rect.width<=page.viewportSize().width+1 &&
      rect.y+rect.height<=page.viewportSize().height+1,'guide outside viewport on step '+n);
    if(n===1) {
      await frame.locator('#avvio .av-brano').first().waitFor();
      assert.equal(await frame.locator('html').getAttribute('lang'),language);
      assert.equal(await frame.locator('#dt-title').textContent(),language==='it'?'Prova Supercastle':'Try Supercastle');
      assert.equal(await action('next').textContent(),language==='it'?'Avanti →':'Next →');
    }
    if(n>=3 && n<=9) {
      await frame.locator('#avvio').waitFor({state:'hidden'});
      await frame.locator('#tela').waitFor();
      await frame.locator('#alto .hud-versione').waitFor();
    }
    if(n===16 || n===17) {
      const selector=n===16?'.voice-row:not(.doppie)':'.voice-row.doppie';
      const takes=frame.locator(selector+' select[data-take-id]');
      await takes.waitFor();
      const original=await takes.evaluate(el=>el.selectedIndex);
      await takes.selectOption({index:1-original});
      await page.waitForTimeout(150);
      assert.equal(await takes.evaluate(el=>el.selectedIndex),1-original);
    }
    if(n===23) await frame.locator('dialog.vinile[open]').waitFor();
    if(n===8 || n===19) {
      const spot=frame.locator('.dt-spot');
      await spot.waitFor();
      await page.waitForTimeout(360);
      const b=await spot.boundingBox();
      await page.mouse.click(b.x+b.width/2,b.y+b.height/2,{button:'right'});
      const copied=await spot.evaluate(()=>window.copied);
      if(!copied) console.error(await spot.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return [r.toJSON(),document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,160)];
      }));
      assert.match(copied||'',language==='it'?/temporaneo/:/Temporary demo project/);
      assert.match(copied||'',n===8?/#04 .*ID "bass"/:/#08 .*ID "voce-2".*take [12]\/2/);
    }
    if(process.env.DEMO_CAPTURE) {
      await page.waitForTimeout(450);
      await page.screenshot({path:path.join(process.env.DEMO_CAPTURE,'step-'+n+'.jpg'),quality:80});
    }
  }
  try {
    await demo.click();
    await check(1);
    for(let n=2;n<=26;n++){
      await action('next').click();
      await check(n);
      if(n===4 || n===17 || n===23) {
        await action('back').click();
        await check(n-1);
        await action('next').click();
        await check(n);
      }
    }
    await action('next').click();
    await page.locator('.studio-demo-frame').waitFor({state:'detached'});
    assert.equal(await demo.evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.evaluate(()=>window.history.length),history);
    await demo.click();
    await check(1);
    await action('next').click();
    await check(2);
    await action('next').click();
    await check(3);
    await action('exit').click();
    await page.locator('.studio-demo-frame').waitFor({state:'detached'});
    assert(await demo.isVisible());
    assert.equal(await page.locator('.studio-demo-host').count(),0);
    assert.equal(await demo.evaluate(el=>el===document.activeElement),true);
    await demo.click();
    await check(1);
    await page.keyboard.press('Escape');
    await page.locator('.studio-demo-frame').waitFor({state:'detached'});
    assert.deepEqual(issues,[]);
  } catch(e) {
    console.error(issues,await panel.textContent({timeout:500}).catch(()=>null));
    throw e;
  }
}
(async()=>{
  const launch=process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'};
  const browser=await chromium.launch({...launch,args:['--mute-audio']});
  try {
    await test(await browser.newPage({locale:process.env.DEMO_LOCALE||'en-US',viewport:{width:Number(process.env.DEMO_WIDTH)||1366,height:Number(process.env.DEMO_HEIGHT)||810}}));
    console.log('Studio tour OK',url);
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
