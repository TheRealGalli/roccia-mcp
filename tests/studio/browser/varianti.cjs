// Exercise the real Studio HUD and picker against a disposable, origin-private library.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

async function run(page) {
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(url.origin!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.addInitScript(()=>{ window.showDirectoryPicker=()=>navigator.storage.getDirectory(); });
  await page.goto(origin);
  await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const projects=await root.getDirectoryHandle('progetti',{create:true});
    const p=await projects.getDirectoryHandle('prova',{create:true});
    const arr=await p.getDirectoryHandle('arrangements',{create:true});
    async function put(dir,name,data) {
      const w=await (await dir.getFileHandle(name,{create:true})).createWritable();
      await w.write(JSON.stringify(data));
      await w.close();
    }
    await put(p,'project.json',{schema:'roccia.project/1',title:'Prova',created:'2026-03-01T10:00:00Z'});
    for (const [file,id,revision] of [[1,1,1],[2,2,1],[3,2,2],[4,2,3]]) {
      const variant=id===1?undefined:{id,revision,title:'Variante <blu>'};
      await put(arr,'v'+file+'.json',{schema:'roccia.arrangement/1',title:'Revisione '+file,bpm:100,bars:4,
        tracks:[],sounds:{},sections:{parte:[0,4]},meta:{roccia_variant:variant}});
    }
  });
  await page.locator('#avvio [data-az=usa]').click();
  await page.locator('.av-brano[data-p="progetti/prova"]').click();
  const rows=page.locator('.av-riga-versione');
  await rows.first().waitFor();
  assert.equal(await rows.count(),2);
  assert.equal(await rows.first().locator('strong').textContent(),'Variante <blu>');
  assert.equal(await rows.first().locator('.av-revision').innerText(),'V3');
  // The project heading edits project.json alone. Keep the trash action and all version labels.
  const heading=page.locator('.av-nome-progetto button.av-project-name');
  const field=page.getByRole('textbox',{name:'Titolo del progetto'});
  const trash=page.locator('.av-nome-progetto [data-trash-project]');
  assert.equal(await trash.count(),1);
  await heading.click();
  await field.fill('Da annullare');
  await field.press('Escape');
  assert.equal(await heading.textContent(),'Prova');
  await heading.click();
  await field.fill('Titolo <nuovo>');
  await page.evaluate(async()=>{
    const {store}=await import('/js/store.js');
    store.set({projects:[...store.state.projects]});
  });
  await field.press('Enter');
  await page.waitForFunction(()=>document.querySelector('.av-nome-progetto button.av-project-name')?.textContent==='Titolo <nuovo>');
  const saved=await page.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    const p=await (await root.getDirectoryHandle('progetti')).getDirectoryHandle('prova');
    const arr=await p.getDirectoryHandle('arrangements');
    async function read(dir,name) {
      return JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
    }
    const project=await read(p,'project.json'), version=await read(arr,'v4.json');
    return [project.title,version.title,version.meta.roccia_variant.title];
  });
  assert.deepEqual(saved,['Titolo <nuovo>','Revisione 4','Variante <blu>']);
  assert.equal(await trash.count(),1);
  assert.equal(await rows.first().locator('.av-revision').innerText(),'V3');
  const dialog=page.locator('.rv-pop[open]');
  await rows.first().locator('.av-revision').click();
  assert.equal(await dialog.locator('.rv-open').count(),3);
  assert.equal(await dialog.locator('.rv-open').first().locator('span').first().innerText(),'V3');
  await dialog.locator('.rv-open').last().click();
  const orange=page.locator('#alto .hud-numero'),blue=page.locator('#alto .hud-revision');
  async function check(revision) {
    await page.waitForFunction(r=>document.querySelector('#alto .hud-revision')?.textContent===r,revision);
    assert.equal(await orange.textContent(),'V2');
    assert.notEqual(await orange.evaluate(el=>getComputedStyle(el).color),await blue.evaluate(el=>getComputedStyle(el).color));
  }
  await check('V1');
  for (const [width,height] of [[320,568],[1280,800]]) {
    await page.setViewportSize({width,height});
    await blue.click();
    assert.equal(await dialog.locator('[aria-current=true]').count(),1);
    const rect=await dialog.boundingBox();
    assert(rect.x>=0 && rect.x+rect.width<=width && rect.y>=0 && rect.y+rect.height<=height);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  }
  await blue.click();
  await dialog.locator('.rv-open').nth(1).click();
  await check('V2');
  await blue.click();
  page.once('dialog',d=>d.dismiss());
  await dialog.locator('[aria-current=true] + .av-trash').click();
  assert.equal(await dialog.locator('.rv-open').count(),3);
  page.once('dialog',d=>d.accept());
  await dialog.locator('[aria-current=true] + .av-trash').click();
  await check('V3');
  await page.waitForFunction(async()=>{
    const {store}=await import('/js/store.js');
    return store.state.project.cestino.includes('v3');
  });
  await blue.click();
  assert.equal(await dialog.locator('.rv-open').count(),2);
  await dialog.locator('summary').click();
  await dialog.locator('[data-recover]').click();
  await page.waitForFunction(async()=>{
    const {store}=await import('/js/store.js');
    return store.state.project.cestino.length===0 && store.state.project.versioni.length===4;
  });
  await orange.click();
  await rows.first().waitFor();
  assert.equal(await rows.count(),2);
  assert.equal(await rows.first().locator('.av-revision').innerText(),'V3');
  await rows.first().locator('.av-revision').click();
  await dialog.locator('.rv-open').last().click();
  await check('V1');
  await page.locator('button.hud-titolo').click();
  await page.locator('input.hud-titolo').fill('Revisione da una base storica');
  await page.locator('input.hud-titolo').press('Enter');
  await page.locator('.hud-salva').click();
  await check('V4');
  await blue.click();
  assert.equal(await dialog.locator('.rv-open').count(),4);
  assert.match(await dialog.locator('.rv-open').first().textContent(),/Revisione da una base storica/);
  assert.equal(await page.locator('#alto .hud-titolo').textContent(),'Variante <blu>');
  assert.deepEqual(errors,[]);
  console.log('Variants OK · grouped revisions, historical selection, mobile, cancellation, recoverable delete and restore');
}
(async()=>{
  const executablePath=process.env.CHROMIUM || process.env.CHROME_PATH;
  const browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),args:['--mute-audio']});
  try { await run(await browser.newPage({locale:'it-IT',viewport:{width:1280,height:800},reducedMotion:'reduce'})); }
  finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
