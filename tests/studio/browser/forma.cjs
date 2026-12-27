// Portable UI interaction test. No native file access, server or sound output.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

async function exercise(page) {
  const issues=[];
  page.on('pageerror',e=>issues.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const loc=new URL(route.request().url()), file=path.resolve(root,'.'+loc.pathname);
    if(loc.origin!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/style.css');
  await page.setContent('<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/macros.css">');
  await page.evaluate(async()=>{
    const {showChain}=await import('/js/catena-suono.js');
    const {brushSettings}=await import('/js/forma.js');
    const {assertLocks}=await import('/js/protezioni.js');
    const rows=[{id:'pad',track:{bus:'music',sound:'pad'}}];
    const state={version:'v2',model:{arr:{tracks:[{id:'pad',...rows[0].track}]}}};
    const settings=brushSettings();
    const audio={engine:'anteprima',stripAt:()=>({eq:[],vol:1,gdb:0,pa:[1,1],enabled:true}),
      setLive:(id,params)=>{window.trial=params;}};
    const actions={apply:(_,fn)=>{
      const next=fn(structuredClone(state.model.arr));
      assertLocks(state.model.arr,next);
      state.model={arr:next};
      window.saved=next;
    }};
    const store={state,services:{audio,actions}};
    const options={wave:true,native:true,change:()=>{window.settings=settings;}};
    window.openChain=()=>{showChain(rows,audio,0,state.model.arr,false,null,{store,settings,options});};
    openChain();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const rack=()=>page.getByText('Modifica catena · riga intera',{exact:true}).click();
  const dialog=page.locator('dialog');
  const fit=()=>dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1);
  assert.ok(await fit());
  await page.getByLabel('Timbro').selectOption('explore');
  await page.getByLabel('Pennello').selectOption('light');
  await page.getByLabel('Raggio').fill('40');
  await page.getByLabel('Raggio').blur();
  assert.deepEqual(await page.evaluate(()=>window.settings),{explore:false,radius:40,tool:'light',native:false,align:'relative'});
  await rack();
  await click('+ Compressore');
  await page.getByLabel('Soglia dB').fill('-21');
  await page.evaluate(()=>{window.first=trial;});
  await page.getByLabel('Soglia dB').fill('-24');
  assert.deepEqual(await page.evaluate(()=>[first.sculpt[0].params.threshold_db,trial.sculpt[0].params.threshold_db]),[-21,-24]);
  assert.ok(await fit());
  await click('Blocca');
  await click('A · Salvata');
  assert.deepEqual(await page.evaluate(()=>trial.sculpt),[]);
  await click('B · Modifica');
  await click('Tieni catena');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>saved.meta.roccia_rack.pad.locked),['compressor']);
  await page.evaluate(()=>openChain());
  await rack();
  await click('Sblocca');
  await click('+ Livello');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[saved.tracks[0].inserts.length,trial]),[1,null]);
  assert.deepEqual(issues,[]);
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    for(const width of [1280,360]) {
      await exercise(await browser.newPage({viewport:{width,height:700}}));
      console.log('Forma OK',width);
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
