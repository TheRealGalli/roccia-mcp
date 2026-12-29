// Home, manual override and local privacy notice on the published bundle.
// No downloads, real storage permissions or external requests.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(process.env.SHOWCASE_ROOT||path.join(__dirname,'../../../src/roccia_music/studio/web'));
const site='https://studio.test/';
async function run(browser,locale,width,height) {
  const page=await browser.newPage({locale,viewport:{width,height},reducedMotion:'reduce'});
  const mobile=width<1024, lang=locale.startsWith('it')?'it':'en';
  const home=page.locator(mobile?'#presentazione':'#avvio');
  const issues=[];
  page.setDefaultTimeout(7500);
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{ window.copied=text; }}});
  });
  page.on('pageerror',err=>issues.push(err.message));
  await page.route('**/*',route=>{
    const loc=new URL(route.request().url()),file=path.resolve(root,'.'+(loc.pathname==='/'?'/index.html':loc.pathname));
    if(loc.origin+'/'!==site || !file.startsWith(root+path.sep)) {
      issues.push(loc.origin);
      return route.abort();
    }
    return route.fulfill({path:file});
  });
  await page.goto(site);
  const link=home.locator('.king-lang');
  await link.waitFor();
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('html').getAttribute('lang'),lang);
  assert.equal(await link.textContent(),lang==='it'?'EN':'IT');
  assert.match(await home.locator('[data-az=come]').innerText(),lang==='it'?/come funziona/i:/how it works/i);
  assert.ok(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.ok(await home.locator('.king-head').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(!mobile) assert.ok(await home.evaluate(el=>el.scrollHeight<=el.clientHeight+1),'desktop home scrolls');
  if (process.env.LANG_SHOTS) await page.screenshot({path:path.join(process.env.LANG_SHOTS,locale+'-'+width+'.png')});
  const privacy=home.locator('[data-privacy]');
  await privacy.click();
  const dialog=home.locator('dialog.king-privacy-note[open]');
  await dialog.waitFor();
  assert.match(await dialog.innerText(),lang==='it'?/Il titolare/:/data controller/);
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollTop===0));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await privacy.evaluate(el=>document.activeElement===el),true);
  assert.deepEqual(await page.context().cookies(),[]);
  assert.deepEqual(await page.evaluate(()=>[...Object.keys(localStorage),...Object.keys(sessionStorage)]),[]);
  // The actual mobile bundle must use the same search and listening workflow
  // as the desktop examples. Avoid starting playback while scrolling to setup.
  await home.locator(mobile?'.sc-prompt button':'[data-az=esempio]').evaluate(el=>el.click());
  const prompt=await page.evaluate(()=>window.copied);
  assert.match(prompt,/sounds_search.*studio_constellation.*search.*studio_variations.*audition_bars/);
  assert.match(prompt,lang==='it'?/volume pareggiato/:/matched levels/);
  assert.match(prompt,lang==='it'?/percorso personalizzato/:/custom path/);
  if(mobile) assert.match(prompt,/mode="compatibili".*count=3.*preview_id.*audition_bars/);
  else assert.doesNotMatch(prompt,/count=3/);
  if (!mobile) {
    // An origin-private, temporary folder. No access to the user's files.
    const projects=await page.evaluate(async()=>{
      const {folderApi}=await import('/js/api.js');
      const root=await navigator.storage.getDirectory();
      const api=folderApi(root);
      const results=[];
      for (const nome of ['夜空','سماء']) {
        const {p}=await api.newProject({nome,inizio:'vuoto',bpm:136});
        const data=await api.readJSON('project.json',p);
        const first=await api.readJSON('arrangements/v1.json',p);
        results.push([p,data.title,data.language,first.meta.roccia_variant.title]);
      }
      return results;
    });
    assert.deepEqual(projects,[['progetti/project','夜空',lang,'夜空'],['progetti/project-2','سماء',lang,'سماء']]);
  }
  await link.click();
  await page.waitForURL(site+'?lang='+(lang==='it'?'en':'it'));
  await link.waitFor();
  assert.equal(await link.textContent(),lang.toUpperCase());
  await home.locator('[data-az=come]').click();
  assert.match(await home.locator('dialog h2').innerText(),lang==='it'?/FROM BEAT TO MASTER/i:/DAL BEAT AL MASTER/i);
  assert.match(await home.locator('dialog').innerText(),lang==='it'?/press V/:/premi V/);
  assert.deepEqual(issues,[]);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  try {
    for(const args of [['en-US',1366,768],['it-IT',1024,640],['ja-JP',390,844],['it-IT',320,568]]) {
      await run(browser,...args);
      console.log('Language + privacy OK',...args);
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
