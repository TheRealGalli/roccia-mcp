// Local Chromium test with real decoding, folder adapter and Web Audio. All
// project files and clipboard writes stay in memory, and the browser is muted.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

// Check the actual audio, including a change partway through a previous
// crossfade. A hard switch between opposite polarities would jump by 0.4.
async function checkRamps(page) {
  const {jump,levels}=await page.evaluate(async ()=>{
    const {masterPlayer}=await import('/js/master-prove.js');
    const ctx=new OfflineAudioContext(2,48000,48000);
    const buffers=[.2,-.2,.1].map(level=>{
      const buf=ctx.createBuffer(2,48000,48000);
      for(let c=0;c<2;c++) buf.getChannelData(c).fill(level);
      return buf;
    });
    const player=masterPlayer(ctx,buffers);
    const tasks=[[.2,1],[.3,2],[.6,0],[.603,1],[.85,null]].map(([time,index])=>ctx.suspend(time).then(()=>{
      if(index===null) player.pause();
      else player.select(index);
      return ctx.resume();
    }));
    player.play();
    const out=await ctx.startRendering();
    await Promise.all(tasks);
    const samples=out.getChannelData(0);
    let jump=0;
    for(let i=1;i<samples.length;i++) jump=Math.max(jump,Math.abs(samples[i]-samples[i-1]));
    return {jump,levels:[.1,.25,.35,.7,.9].map(time=>+samples[Math.round(time*48000)].toFixed(3))};
  });
  assert.ok(jump<.002);
  assert.deepEqual(levels,[.2,-.2,.1,-.2,0]);
}

async function exercise(page,width) {
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const loc=new URL(route.request().url());
    const file=path.resolve(root,'.'+loc.pathname);
    if(loc.origin!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/style.css');
  await page.setContent('<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/master-prove.css">');
  if(width===1280) await checkRamps(page);
  await page.evaluate(async ()=>{
    const {store}=await import('/js/store.js');
    const {createAudio}=await import('/js/audio.js');
    const {buildModel}=await import('/js/model.js');
    const {openMasters}=await import('/js/master-prove.js');
    const {folderMasters}=await import('/js/master-files.js');
    const arr={title:'Opale',bars:20,bpm:120,sections:{Intro:[0,1],Strofa:[1,20]},tracks:[]};
    const project={p:'projects/mock'};
    const version='v2', model=buildModel(arr,{project,version});
    const preview='abcdef012345'.repeat(2);
    const dir=project.p+'/auditions/masters/'+preview+'/';
    const files=new Map();
    const folder={
      list:async ()=>window.ready?[{kind:'directory',name:preview}]:[],
      getFile:async name=>files.get(name),
    };
    const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
      n=>n.toString(16).padStart(2,'0')).join('');
    const score=new TextEncoder().encode(JSON.stringify(arr));
    files.set(project.p+'/arrangements/v2.json',new Blob([score]));
    const bytes=6*96000;
    const data=new ArrayBuffer(44+bytes), v=new DataView(data);
    for(const [k,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
      new Uint8Array(data,k,s.length).set(new TextEncoder().encode(s));
    }
    for(const [k,n] of [[4,36+bytes],[16,16],[24,48000],[28,288000],[40,bytes]]) v.setUint32(k,n,true);
    for(const [k,n] of [[20,1],[22,2],[32,6],[34,24]]) v.setUint16(k,n,true);
    // Diagnostic impulses only.
    for(let i=0;i<96000;i+=480) v.setInt8(44+i*6+2,(i/480*7)%95+8);
    const waveHash=await digest(data);
    const manifest={schema:'roccia.masters/1',version,created_at:new Date().toISOString(),
      preview_id:preview,source_hash:'a'.repeat(64),source_bytes_sha256:await digest(score),
      window:{from_bar:4.5,to_bar:5.5,start_s:9,end_s:11},
      candidates:['naturale','definito','potente'].map((id,i)=>{
        const file=id+'.wav';
        files.set(dir+file,new Blob([data]));
        return {id,file,wav_sha256:waveHash,reasons:['<b>EQ</b> a 310 Hz.'],
          metrics:{lufs:-13+i,true_peak_db:-1,trim_db:-i,warnings:i===1?['tonal_shift']:[],
            blocked:i===2?['above_ceiling']:[]}};
      })};
    files.set(dir+'manifest.json',new Blob([JSON.stringify(manifest)]));
    window.corrupt=()=>files.set(dir+'definito.wav',new Blob([new ArrayBuffer(data.byteLength)]));
    window.copyOK=true;
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
      if(!window.copyOK) throw Error();
      window.copied=text;
    }}});
    window.reads=window.checks=0;
    window.prepared=[];
    window.saved=[];
    const api={
      mode:'cartella',
      async masterAuditions(...args) {
        window.checks++;
        if(window.offline) throw Object.assign(Error('offline'),{status:0});
        const latest=await folderMasters(folder,...args);
        return latest && window.newId?{...latest,preview_id:window.newId}:latest;
      },
      async masterAudio(...args) {
        window.reads++;
        return folderMasters(folder,...args);
      },
      async readFile(){return score.buffer;},
    };
    // Exercise the real version pin + authenticated job adapter. Only the
    // remote service is simulated, with all bytes remaining in memory.
    const {bindReviews}=await import('/js/studio-locale.js');
    const {ApiError}=await import('/js/api.js');
    bindReviews(api,ApiError,{
      async post(path,body) {
        const {p,version,from_bar,to_bar,source_bytes_sha256,save,preview_id,choice}=body;
        if(path!=='/api/prove-master' || source_bytes_sha256!==manifest.source_bytes_sha256) throw Error('Bad request');
        if(save) {
          window.saved.push([p,version,preview_id,choice]);
          if(window.stale) throw new ApiError('Versione modificata su disco',409);
        } else {
          window.prepared.push([p,version,[from_bar,to_bar]]);
          if(window.rejectPrepare) throw new ApiError('Server locale non disponibile',0);
        }
        if(window.delay) await new Promise(resolve=>window.release=resolve);
        window.ready=true;
        const id=window.mismatch?'a'.repeat(24):preview;
        return {id:'test',p,tipo:'prove-master',stato:'fatto',
          risultato:{version:save?'v3':version,preview_id:id,saved:!!save}};
      },
    });
    (await api.readScore(project.p,{nome:version,file:'arrangements/'+version+'.json'})).pin();
    store.set({project,version,model,selection:{bars:[4.5,5.5]},loop:[1,3]});
    Object.assign(store.services,{api,actions:{
      toast(text){window.toast=text;},
      masterSaved(...args){window.opened=args;window.wasClosed=!document.querySelector('dialog.master-prove');},
    }});
    createAudio(store);
    window.session=store;
    window.ask=()=>{openMasters(store);};
    window.ask();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('dialog.master-prove');
  const fit=async()=>assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  const shot=async label=>{
    if(process.env.TRIAL_SHOTS) await dialog.screenshot({path:path.join(process.env.TRIAL_SHOTS,label+width+'.png')});
  };
  const dropdown=page.getByLabel('Tratto da confrontare');
  await dropdown.waitFor();
  assert.equal(await dialog.locator('.mp-monitor').count(),0);
  await fit();
  await shot('ask');
  assert.equal(await dropdown.locator('option').count(),4);
  await dropdown.selectOption('1');
  await click('Copia richiesta');
  assert.match(await page.evaluate(()=>window.copied),/"from_bar":4.5,"to_bar":5.5,"save":false/);
  await page.evaluate(()=>window.ready=true);
  // On desktop the folder handoff should load automatically. On mobile,
  // manually refreshing during the pending check must not load it twice.
  if(width===1280) {
    await page.evaluate(async ()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
      const before=window.checks;
      await new Promise(resolve=>setTimeout(resolve,2200));
      if(window.checks!==before) throw Error('Hidden tab polled a project');
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  } else await click('Aggiorna');
  await page.getByText('Ascolta',{exact:true}).waitFor();
  assert.ok(await dialog.locator('.mp-save').isDisabled());
  assert.deepEqual(await page.evaluate(()=>[window.reads,window.prepared.length]),[3,0]);
  await fit();
  await shot('ready');
  await click('A · Naturale');
  await page.waitForFunction(()=>document.querySelector('.mp-timeline input').valueAsNumber>.1);
  await page.keyboard.press('2');
  await page.getByText('Equilibrio timbrico cambiato').waitFor();
  await page.keyboard.press('Space');
  await page.getByText('Ascolta',{exact:true}).waitFor();
  await page.getByRole('slider').fill('1.2');
  assert.equal(await page.getByRole('slider').inputValue(),'1.2');
  await dialog.locator('.mp-player summary').click();
  await fit();
  assert.equal(await dialog.locator('.mp-reasons b').count(),0);
  assert.match(await dialog.locator('.mp-reasons').textContent(),/Definito.*310 Hz/);
  await shot('details');
  await click('Aggiorna');
  await dialog.getByText('Sono già le prove più recenti.').waitFor();
  assert.equal(await page.getByRole('slider').inputValue(),'1.2');
  assert.equal(await page.evaluate(()=>window.reads),3);
  await click('Copia scelta · Definito');
  const text=await page.evaluate(()=>window.copied);
  assert.match(text,/"choice":"definito","save":true/);
  assert.doesNotMatch(text,/310 Hz|from_bar/);
  await click('C · Potente');
  assert.ok(await dialog.locator('.mp-save').isDisabled());
  assert.match(await dialog.locator('.mp-advice').textContent(),/Picco oltre il limite/);
  await page.evaluate(()=>window.copyOK=false);
  await click('A · Naturale');
  await click('Copia scelta · Naturale');
  assert.match(await dialog.locator('textarea').inputValue(),/"choice":"naturale"/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.session.state.dirty),false);
  assert.equal(await page.evaluate(()=>window.saved.length),0);
  await page.evaluate(()=>{
    window.session.services.api.mode='server';
    window.session.services.monitorState=()=>({solo_ascolto:true,gain_db:{base:-4,voce:0,doppie:0},auto:false});
    window.ready=false;
    window.copyOK=true;
    window.delay=true;
    window.ask();
  });
  await page.getByText('Prepara prove',{exact:true}).waitFor();
  assert.ok(await dialog.locator('.mp-monitor').isVisible());
  await fit();
  await shot('direct');
  await dropdown.selectOption('1');
  await click('Prepara prove');
  assert.ok(await dropdown.isDisabled());
  assert.ok(await dialog.locator('.mp-request button').isDisabled());
  assert.deepEqual(await page.evaluate(()=>window.prepared),[['projects/mock','v2',[4.5,5.5]]]);
  await page.evaluate(()=>window.release());
  await click('B · Definito');
  await fit();
  await shot('direct-ready');
  await click('C · Potente');
  assert.ok(await dialog.locator('.mp-save').isDisabled());
  await click('B · Definito');
  await click('Salva Definito in una nuova versione');
  assert.ok(await dialog.locator('.mp-save').isDisabled());
  assert.ok(await dialog.locator('.mp-choice').first().isDisabled());
  assert.deepEqual(await page.evaluate(()=>window.saved),[['projects/mock','v2','abcdef012345'.repeat(2),'definito']]);
  await page.evaluate(()=>window.release());
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[window.opened,window.wasClosed]),[['projects/mock','v2','v3'],true]);
  if(width===1280) {
    await page.evaluate(()=>{window.delay=false;window.stale=true;window.ask();});
    await click('A · Naturale');
    await click('Salva Naturale in una nuova versione');
    await dialog.getByText('Versione modificata su disco').waitFor();
    assert.equal(await page.evaluate(()=>window.session.state.version),'v2');
    await dialog.locator('.mp-request summary').click();
    await page.evaluate(()=>window.mismatch=true);
    await click('Prepara prove');
    await dialog.getByText(/Restano attive quelle precedenti/).waitFor();
    assert.equal(await dialog.locator('.mp-choice').first().getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>window.rejectPrepare=true);
    await click('Prepara prove');
    await click('Copia richiesta');
    assert.match(await page.evaluate(()=>window.copied),/roccia_monitor.*differisce dalla versione/);
    await page.evaluate(()=>{window.newId='a'.repeat(24);});
    await click('B · Definito');
    const before=await page.evaluate(()=>window.reads);
    await dialog.getByText(/Nuove prove pronte/).waitFor();
    assert.equal(await page.evaluate(()=>window.reads),before);
    assert.ok(await dialog.getByText('Pausa').isVisible());
    await page.keyboard.press('Escape');
    await page.evaluate(()=>{window.newId=null;window.offline=true;window.ask();});
    await click('Copia richiesta');
    await page.keyboard.press('Escape');
    await page.evaluate(()=>{window.offline=false;window.stale=false;window.delay=true;window.opened=null;});
  }
  await page.evaluate(()=>window.ask());
  await click('B · Definito');
  await click('Salva Definito in una nuova versione');
  await page.evaluate(()=>window.session.set({version:'v3'}));
  await dialog.waitFor({state:'detached'});
  await page.evaluate(()=>{window.release();window.session.set({version:'v2'});window.corrupt();window.ask();});
  await page.getByText(/Non riesco ad aprire/).waitFor();
  assert.ok(await dialog.locator('.mp-player').isHidden());
  if(width===1280) assert.equal(await page.evaluate(()=>window.opened),null);
  await page.evaluate(()=>window.session.set({dirty:true}));
  await dialog.waitFor({state:'detached'});
  await page.evaluate(()=>window.ask());
  assert.match(await page.evaluate(()=>window.toast),/Salva/);
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--mute-audio']});
  try {
    for(const [width,height] of [[1280,800],[360,680],[320,568]]) {
      const page=await browser.newPage({locale:'it-IT',viewport:{width,height}});
      await exercise(page,width);
      await page.close();
      console.log('Confronta master ok',width,height);
    }
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
