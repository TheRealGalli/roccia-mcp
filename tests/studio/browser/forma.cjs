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
  await page.setContent('<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/macros.css"><link rel="stylesheet" href="/forma.css"><link rel="stylesheet" href="/catena-v9.css">');
  await page.evaluate(async()=>{
    const {showChain}=await import('/js/catena-suono.js');
    const {brushSettings}=await import('/js/forma.js');
    const {assertLocks}=await import('/js/protezioni.js');
    const rows=[{id:'pad',track:{bus:'music',sound:'pad'}}];
    const state={version:'v2',model:{arr:{tracks:[{id:'pad',...rows[0].track}]}}};
    const settings=brushSettings();
    const sample=new AudioBuffer({numberOfChannels:1,length:16000,sampleRate:16000});
    const pcm=sample.getChannelData(0);
    for(let i=0;i<pcm.length;i++) pcm[i]=.25*Math.sin(.22*i);
    state.model.byId=new Map([['pad',{ref:'fixture.wav'}]]);
    const audio={engine:'anteprima',sampleCached:()=>sample,stripAt:()=>({eq:[],vol:1,gdb:0,pa:[1,1],enabled:true}),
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
  await page.getByText('Precisione e stereo',{exact:true}).click();
  for (const [label,v] of [['Centro · ms','150'],['Intensità · %','70'],['Sfumatura · %','35'],['Frequenza · Hz','6000']]) {
    const input=page.getByLabel(label,{exact:true});
    await input.fill(v);
    await input.blur();
  }
  await page.getByLabel('Canale').selectOption('mid');
  assert.deepEqual(await page.evaluate(()=>[settings.centerMs,settings.mixPct,settings.fadePct,settings.channel,settings.values.light]),
    [150,70,35,'mid',6000]);
  assert.match(await page.locator('.forma-zone').textContent(),/110–190 ms/);
  assert.ok(await fit());
  await click('Ripristina precisione');
  assert.equal(await page.evaluate(()=>settings.centerMs),undefined);
  await page.getByLabel('Pennello').selectOption('auto');
  await page.getByLabel('Adatta al suono').uncheck();
  assert.equal(await page.evaluate(()=>settings.adaptive),false);
  await rack();
  await click('+ Compressore');
  await page.getByLabel('Soglia dB').fill('-21');
  await page.evaluate(()=>{window.first=trial;});
  await page.getByLabel('Soglia dB').fill('-24');
  assert.deepEqual(await page.evaluate(()=>[first.sculpt[0].params.threshold_db,trial.sculpt[0].params.threshold_db]),[-21,-24]);
  assert.ok(await fit());
  await click('Pareggia ascolto');
  await page.getByRole('button',{name:'Togli pareggio'}).waitFor();
  assert.match(await page.locator('.forma-meter').textContent(),/RMS B−A/);
  assert.equal(await page.evaluate(()=>trial.sculpt.at(-1).effect),'gain');
  await click('+ Saturazione');
  assert.equal(await page.evaluate(()=>trial.sculpt.at(-1).effect),'saturate');
  await click('Annulla modifica');
  assert.deepEqual(await page.evaluate(()=>trial.sculpt.map(s=>s.effect)),['compressor']);
  await click('Blocca');
  await click('A · Salvata');
  assert.deepEqual(await page.evaluate(()=>trial.sculpt),[]);
  await click('B · Modifica');
  await click('Pareggia ascolto');
  await page.getByRole('button',{name:'Togli pareggio'}).waitFor();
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
  await page.evaluate(async()=>{
    const {showChain}=await import('/js/catena-suono.js');
    const {brushSettings,localEdit}=await import('/js/forma.js');
    const ctx=new AudioContext(), masterIn=ctx.createGain();
    masterIn.gain.value=0;
    masterIn.connect(ctx.destination);
    const rows=['lead','bass'].map(id=>({id,track:{bus:'music',sound:id}}));
    const state={version:'v2',playing:true,model:{arr:{tracks:rows.map(r=>({id:r.id,...r.track}))}}};
    const parts=new Map(rows.map(({id},index)=>{
      const source=ctx.createBuffer(1,index?8000:16000,16000);
      const data=source.getChannelData(0);
      for(let i=0;i<data.length;i++) data[i]=.25*Math.sin(.22*i);
      const params={tool:'volume',at:.25,radius:.05,tone:0,db:5,channel:'stereo',fadePct:60,mixPct:100};
      const buffer=localEdit(source,ctx.createBuffer(1,source.length,source.sampleRate),params);
      return [id,{params,buffer,history:[{key:1},params],origin:{buffer:source}}];
    }));
    const point={...parts.get('lead'),parts};
    const audio={engine:'anteprima',ctx,masterIn,unlock:()=>ctx.resume(),
      stripAt:()=>({eq:[],vol:1,gdb:0,pa:[1,1],enabled:true}),
      stop:()=>{state.playing=false;},play:()=>{state.playing=true;}};
    const store={state,services:{audio}};
    const stroke={store,audio,id:'lead',point,replace:(next,expected)=>{
      if(expected!==point) return false;
      window.zoneState.updated=next;
      return true;
    }};
    const options={wave:true,stroke,change:()=>{},sourceBuffer:id=>parts.get(id).origin.buffer};
    window.zoneState={state,point,ctx};
    window.openRegion=()=>showChain(rows,audio,0,state.model.arr,true,point,{store,settings:brushSettings(),options});
    openRegion();
  });
  const modify=()=>page.getByText('Modifica ultimo gesto',{exact:true}).click();
  const number=async(label,v)=>{
    const el=page.getByLabel(label,{exact:true});
    await el.fill(String(v));
    await el.blur();
  };
  await click('Loop zona');
  assert.equal(await page.evaluate(()=>zoneState.state.playing),false);
  assert.match(await page.locator('.forma-zone-info').textContent(),/Correzione B −?-/);
  await click('A · Prima');
  assert.equal(await page.getByRole('button',{name:'A · Prima'}).getAttribute('aria-pressed'),'true');
  await click('B · Dopo');
  await page.getByLabel('Pareggia volume').uncheck();
  assert.match(await page.locator('.forma-zone-info').textContent(),/Livelli reali/);
  await modify();
  await number('Centro attuale · ms',700);
  assert.match(await page.locator('.forma-zone-info').textContent(),/durata/);
  await number('Centro attuale · ms',300);
  await number('Raggio attuale · ms',35);
  await page.getByRole('button',{name:'Riga successiva'}).click();
  assert.match(await page.locator('.forma-zone-editor > strong').textContent(),/bass.*265–335/);
  assert.ok(await fit());
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[zoneState.state.playing,!!zoneState.updated]),[true,false]);
  await page.evaluate(()=>{openRegion();});
  await modify();
  await number('Livello al centro · dB',-6);
  await click('Aggiorna gesto');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[zoneState.point.params.db,...[...zoneState.updated.parts.values()].map(p=>[p.params.db,p.history.length])]),
    [5,[-6,2],[-6,2]]);
  await page.evaluate(()=>zoneState.ctx.close());
  assert.deepEqual(issues,[]);
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']});
  try {
    for(const width of [1280,360]) {
      await exercise(await browser.newPage({locale:'it-IT',viewport:{width,height:700}}));
      console.log('Forma OK',width);
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
