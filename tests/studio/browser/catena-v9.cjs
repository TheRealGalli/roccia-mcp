// All DSP runs in a private OfflineAudioContext with diagnostic samples.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.setDefaultTimeout(12000);
    await page.route('https://studio.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/') return route.fulfill({contentType:'text/html',body:
        '<!doctype html><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/macros.css">'+
        '<link rel="stylesheet" href="/forma.css"><link rel="stylesheet" href="/catena-v9.css">'});
      const file=path.resolve(root,'.'+name);
      return file.startsWith(root+path.sep)?route.fulfill({path:file}):route.abort();
    });
    await page.goto('https://studio.test/');
    const results=await page.evaluate(async()=>{
      const {rackLevel}=await import('./js/sculpt-live.js');
      const {showChain}=await import('./js/catena-suono.js');
      const {saveSculpt}=await import('./js/gesto.js');
      const buf=new AudioBuffer({sampleRate:48000,numberOfChannels:1,length:240000});
      buf.getChannelData(0).fill(.1,4800,16800);
      const gain=[{effect:'gain',params:{db:6}}];
      const rack=[{effect:'compressor',params:{}},{effect:'reverb',params:{wet:.08}}];
      const shift=await rackLevel([],gain,buf);
      const same=await rackLevel(rack,rack,buf);
      const unsupported=await rackLevel([], [{...gain[0],bars:[0,1]}],buf);
      // Browser compressor auto-makeup used to add over 24 dB to this
      // quiet signal, long before there was any dynamic gain reduction.
      const low=new AudioBuffer({sampleRate:48000,numberOfChannels:1,length:48000});
      low.getChannelData(0).fill(.001);
      const makeup=await rackLevel([],[{effect:'compressor',params:{threshold_db:-45,ratio:12}}],low);
      const track={id:'pad',sound:'s',bus:'music',eq:[[400,3,1]],
        inserts:[{effect:'plugin',params:{name:'Detector'}}]};
      const arr={tracks:[track],sounds:{s:{file:'pad.wav'}}};
      saveSculpt(arr,'pad',gain);
      const audio={engine:'anteprima',stripAt:()=>({eq:track.eq,vol:1,gdb:0,pa:[1,1],enabled:true,sculpt:gain})};
      window.openChain=()=>showChain([{id:'pad',track,family:'melody'}],audio,1,arr,false);
      const {brushSettings}=await import('./js/forma.js');
      const model={arr,byId:new Map([['pad',{ref:'pad.wav'}]])};
      audio.sampleCached=()=>buf;
      audio.setLive=(id,params)=>{window.preview=params;};
      const actions={apply:(_,fn)=>{window.saved=fn(structuredClone(arr));}};
      const store={state:{model,version:'v2'},services:{actions,audio}};
      window.openEditor=()=>showChain([{id:'pad',track,family:'melody'}],audio,1,arr,false,null,
        {store,settings:brushSettings(),options:{wave:true}});
      window.openGroup=()=>{
        const rows=[track,...Array.from({length:5},(_,i)=>({id:'keys-'+i,sound:'s',bus:'music'}))];
        const multi={...arr,tracks:rows,buses:{music:{hp:30}}};
        const group={...store,state:{...store.state,model:{...model,arr:multi}}};
        const view=showChain(rows.map(t=>({id:t.id,base:t,family:'melody'})),audio,1,multi,false,null,
          {store:group,settings:brushSettings(),options:{wave:true}});
        view.addEventListener('forma-track',event=>{window.detail=event.detail.id;});
      };
      openChain();
      return {shift,same,unsupported,makeup};
    });
    assert.ok(Math.abs(results.shift.trim_db+6)<1e-4);
    assert.ok(Math.abs(results.same.trim_db)<1e-4);
    assert.equal(results.shift.seconds,4);
    assert.equal(results.same.tail_s,2.85);
    assert.equal(results.unsupported,null);
    assert.ok(Math.abs(results.makeup.delta_db)<.3);
    for(const width of [1280,360]) {
      await page.setViewportSize({width,height:700});
      if(width===360) await page.evaluate(()=>openChain());
      await page.locator('.cv-path summary').focus();
      await page.keyboard.press('Enter');
      await page.getByText('Detector',{exact:true}).waitFor();
      assert.equal(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1),true);
      assert.equal(await page.locator('.cv-native').count(),1);
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({state:'detached'});
    }
    await page.evaluate(()=>openEditor());
    await page.locator('.forma-rack summary').click();
    await page.getByLabel('Livello dB').fill('12');
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    await click('Pareggia ascolto');
    await page.getByText('Togli pareggio',{exact:true}).waitFor();
    assert.ok(Math.abs((await page.evaluate(()=>preview.sculpt.at(-1).params.db))+6)<1e-4);
    await click('A · Salvata');
    assert.deepEqual(await page.evaluate(()=>preview.sculpt.map(s=>s.params.db)),[6]);
    await click('B · Modifica');
    assert.equal(await page.evaluate(()=>preview.sculpt.length),2);
    await click('Tieni catena');
    await page.locator('dialog').waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>saved.tracks[0].inserts.map(s=>s.params.db ?? s.params.name)),['Detector',12]);
    // Navigation while auditioning an unsaved rack must be explicit.
    await page.evaluate(()=>openGroup());
    const state=()=>page.locator('.cv-state').textContent();
    assert.match(await page.locator('.cv-local').textContent(),/Detector/);
    await page.locator('.forma-rack summary').click();
    await page.getByLabel('Livello dB').fill('4');
    assert.equal(await state(),'B · Prova');
    await click('A · Salvata');
    assert.equal(await state(),'A · Originale');
    await click('Riga successiva');
    await click('Rimani');
    assert.equal(await page.locator('.cv-nav select').inputValue(),'0');
    await click('Riga successiva');
    await click('Scarta e passa a keys-0');
    await page.waitForFunction(()=>window.preview===null);
    assert.equal(await page.evaluate(()=>window.detail),'keys-0');
    assert.equal(await state(),'Anteprima');
    assert.equal(await page.locator('.cv-local').count(),0);
    await page.locator('.cv-nav select').selectOption('5');
    assert.equal(await page.evaluate(()=>window.detail),'keys-4');
    await page.locator('.cv-buses summary').click();
    await page.getByText('music · passa-alto 30 Hz',{exact:true}).waitFor();
    assert.equal(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1),true);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('Catena · RMS, coda, confronto, gruppi, tastiera e schermo stretto OK');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
