// Local Chromium regression test. The actual Web Audio transport decodes
// silent, in-memory PCM. No server, personal project, render or library.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin='https://studio.test';

async function exercise(page) {
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',route=>{
    const loc=new URL(route.request().url());
    const file=path.resolve(root,'.'+loc.pathname);
    if (loc.origin!==origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/style.css');
  await page.setContent('<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/alternative.css">');
  await page.evaluate(async ()=>{
    const {store}=await import('/js/store.js');
    const {createAudio}=await import('/js/audio.js');
    const {buildModel}=await import('/js/model.js');
    const {openAlternatives}=await import('/js/alternative.js');
    const {soundPreferences}=await import('/js/preferenze-suoni.js');
    const {assertLocks}=await import('/js/protezioni.js');
    const arr={bars:8,bpm:120,sounds:{one:{file:'one.wav',role:'kick'}},
      tracks:[{id:'kick',sound:'one',bus:'drums',parts:[{hits:[[0,1,.9],[1,8,.7],[2,0,1]]}]}]};
    const project={p:'projects/mock',versioni:[{nome:'v1',file:'v1.json'}]};
    const model=buildModel(arr,{project,version:'v2'});
    const api={
      soundWorkspace:'synthetic-fixture',
      async readSound(){
        const data=new ArrayBuffer(9644), view=new DataView(data);
        for (const [k,v] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
          new Uint8Array(data,k,v.length).set(new TextEncoder().encode(v));
        }
        for (const [k,v] of [[4,9636],[16,16],[24,48000],[28,96000],[40,9600]]) view.setUint32(k,v,true);
        for (const [k,v] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(k,v,true);
        return data;
      },
      async soundMap(){return ['one','two','three'].map((name,i)=>({
        ref:name+'.wav',role:'kick',category:'drums',x:[.1,.12,.9][i],
      }));},
      async readJSON(){return {...arr,sounds:{one:{file:'three.wav',role:'kick'}}};},
    };
    store.set({liveOnly:true,project,version:'v2',model,mode:'anteprima',loop:[0,1],
      selection:{scope:'zona',tracks:['kick'],bars:[1.5,2]}});
    Object.assign(store.services,{api,actions:{apply(label,fn){
      const next=fn(structuredClone(store.state.model.arr));
      assertLocks(store.state.model.arr,next);
      store.set({model:buildModel(next,model),dirty:true});
    }}});
    createAudio(store);
    window.session=store;
    window.recent=()=>soundPreferences(store).refs('recent',['two.wav','three.wav']);
    window.ask=()=>openAlternatives(store);
    window.ask();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('dialog.alternative');
  const selected=page.getByLabel('Timbro B · kick');
  const star=page.getByRole('button',{name:'Preferito B · kick'});
  const nextSound=page.getByRole('button',{name:'Ascolta il timbro successivo · kick'});
  assert.equal(await star.isDisabled(),true);
  await click('Simili');
  await click('Proponi');
  assert.equal(await selected.inputValue(),'two.wav');
  await click('Inaspettati');
  assert.equal(await selected.inputValue(),'two.wav');
  await click('Proponi');
  assert.equal(await selected.inputValue(),'three.wav');
  assert.ok((await dialog.locator('.alt-why').textContent()).length);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await click('B · Prova');
  await page.waitForFunction(()=>window.session.state.playing);
  assert.deepEqual(await page.evaluate(()=>window.session.state.loop),[1.5,2]);
  await star.click();
  assert.equal(await star.getAttribute('aria-pressed'),'true');
  await click('Preferiti');
  assert.equal(await selected.inputValue(),'three.wav');
  await page.keyboard.press('a');
  assert.equal(await page.getByRole('button',{name:'A · Originale'}).getAttribute('aria-pressed'),'true');
  await page.keyboard.press('b');
  assert.equal(await page.getByRole('button',{name:'B · Prova'}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.evaluate(()=>window.recent()),[]);
  await click('Suggeriti');
  await click('Compatibili');
  assert.equal(await selected.inputValue(),'three.wav');
  assert.equal(await page.getByRole('button',{name:'Applica B'}).isEnabled(),true);
  await click('A · Originale');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(()=>window.session.state.loop),[0,1]);
  assert.equal(await page.evaluate(()=>window.session.state.playing),false);
  assert.equal(await page.evaluate(()=>window.session.state.dirty),false);
  await page.evaluate(()=>window.ask());
  await click('Preferiti');
  await nextSound.click();
  await page.waitForFunction(()=>window.session.state.playing);
  assert.equal(await selected.inputValue(),'three.wav');
  await click('Suggeriti');
  await nextSound.click();
  assert.equal(await selected.inputValue(),'two.wav');
  assert.equal(await page.evaluate(()=>window.session.state.playing),true);
  await page.getByLabel('Prendi i suoni da una versione').selectOption('v1');
  await page.getByText('Blocchi · 0').click();
  await page.getByRole('checkbox',{name:'Sorgente'}).check();
  await click('B · Prova');
  await click('Applica B');
  assert.deepEqual(await page.evaluate(()=>window.recent()),['three.wav']);
  const next=await page.evaluate(()=>window.session.state.model.arr);
  assert.equal(next.sounds[next.tracks[1].sound].file,'three.wav');
  assert.deepEqual(next.tracks[1].parts[0].hits,[[1,8,.7]]);
  assert.deepEqual(next.meta.roccia_locks,{kick:['source'],'kick-2':['source']});
  await page.evaluate(()=>window.ask());
  assert.equal(await page.getByLabel('Timbro B · kick').isDisabled(),true);
  await page.getByText('Blocchi · 1').click();
  await page.getByRole('checkbox',{name:'Sorgente'}).uncheck();
  await click('Applica blocchi');
  assert.deepEqual(await page.evaluate(()=>window.session.state.model.arr.meta.roccia_locks),{'kick-2':['source']});
  await page.evaluate(()=>window.ask());
  await click('Righe intere');
  await click('Recenti');
  await nextSound.click();
  await page.waitForFunction(()=>window.session.state.playing);
  assert.equal(await selected.inputValue(),'three.wav');
  await page.keyboard.press('Escape');
  assert.deepEqual(errors,[]);
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  try {
    for (const [width,height] of [[1280,800],[390,680]]) {
      const page=await browser.newPage({viewport:{width,height}});
      await exercise(page);
      await page.close();
      console.log('Alternative ok',width,height);
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err); process.exitCode=1;});
