// Exercise the real dock, keyboard, dialogs and clipboard against a local,
// silent project. Run with Node and Playwright's Chromium.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {readFileSync} = require('node:fs');
const root = path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin = 'https://studio.test';
const styles = readFileSync(path.join(root,'index.html'),'utf8').match(/<link rel="stylesheet"[^>]+>/g).join('');

async function exercise(page) {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(15000);
  await page.route('**/*',route=>{
    const loc = new URL(route.request().url());
    if (loc.href===origin+'/') return route.fulfill({
      contentType:'text/html; charset=utf-8',
      body:'<!doctype html><meta charset="utf-8">'+styles+'<aside id="pannello"></aside>',
    });
    const file = path.resolve(root,'.'+loc.pathname);
    if (loc.origin !== origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/');
  await page.evaluate(async () => {
    const {store} = await import('/js/store.js');
    const {buildModel} = await import('/js/model.js');
    window.__ROCCIA_NO_BOOT__ = true;
    const {actions:review} = await import('/js/app.js');
    const {createMidi} = await import('/js/midi.js');
    const {initDock} = await import('/js/dock.js');
    const {selRows} = await import('/js/vista-geo.js');
    const {default:tela} = await import('/js/tela.js');
    const model = buildModel({bars:2,bpm:120,tracks:[
      {id:'kit',bus:'drums',sound:'kit',parts:[{hits:[[0,4,.9]]}]},
      {id:'voce',bus:'voce',stem:'rec.wav',parts:[{from:0,to:1,length_bars:1}]}
    ]});
    window.projectStore = store;
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
    const actions = {toast(){},diagnose:review.diagnose,masterTrials:review.masterTrials,select(selection){store.set({selection});},apply(label,fn){store.set({model:buildModel(fn(model.arr)),dirty:true});}};
    Object.assign(store.services,{actions,views:{tela},audio:{stop(){},sample:async()=>null,update(m){window.heard=m.tracks[0].events[0].vel;}},
      api:{reviewMix:async()=>null,soundMap:async()=>[],saveProcessed(){},masterAuditions:async()=>null,masterAudio(){}}});
    createMidi(store);
    store.set({model,selection:selRows(['kit']),project:{p:'progetti/test'},version:'v2'});
    const G = new Proxy({w:innerWidth,h:innerHeight},{get:(obj,key)=>obj[key] ?? (()=>0)});
    tela.mount({store,G});
    tela.frame(null,0);
    window.addEventListener('keydown',e=>{ if (!document.querySelector('dialog[open]')) tela.key(e); });
    initDock({store,actions,panel:document.querySelector('#pannello')});
  });
  const click = label => page.getByRole('button',{name:label,exact:true}).click();
  const dialog = page.locator('dialog.azioni');
  await click('Intensità');
  assert.equal(await dialog.locator('select').inputValue(),'velocity');
  await page.keyboard.press('Escape');
  await click('Azioni');
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  const expand = name=>dialog.locator('summary').filter({hasText:name}).click();
  assert.equal(await dialog.locator('.az-prime button').count(),2);
  assert.equal(await dialog.locator('input').isVisible(),false);
  await click('Cambia selezione');
  await page.locator('dialog.t9-picker').waitFor();
  await page.keyboard.press('Escape');
  await click('Azioni');
  assert.equal(await dialog.getByText('Diagnosi del mix').count(),1);
  await click('Diagnosi del mix');
  await page.locator('dialog.diagnosi .dg-copy').click();
  assert.match(await page.evaluate(()=>window.copied),/studio_diagnose.*publish=true/);
  assert.doesNotMatch(await page.evaluate(()=>window.copied),/kit|#01/);
  await page.keyboard.press('Escape');
  await click('Azioni');
  await expand('Altri strumenti');
  await dialog.getByRole('button',{name:'Intensità',exact:true}).click();
  await dialog.locator('input').fill('50');
  await click('Prova');
  assert.equal(await page.evaluate(()=>window.heard),.45);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>window.heard),.9);
  await page.keyboard.press('Shift+A');
  await expand('Copia per l’AI');
  assert.equal(await dialog.locator('.az-ai h3').count(),2);
  assert.equal(await dialog.evaluate(el=>{
    el.scrollTop=el.scrollHeight;
    return el.scrollWidth<=el.clientWidth && el.querySelector('.az-chiudi').getBoundingClientRect().top>=el.getBoundingClientRect().top;
  }),true);
  assert.equal(await dialog.locator('.az-ai').getByText('Diagnosi del mix').count(),0);
  await click('Tre alternative di timbro');
  assert.match(await page.evaluate(()=>window.copied),/studio_variations/);
  await click('Azioni');
  await click('Alternative e blocchi');
  await page.locator('dialog.alternative').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>projectStore.set({selection:{scope:'riga',tracks:['voce']}}));
  await click('Azioni');
  assert.equal(await dialog.getByText('Intona voce').count(),1);
  await click('Intona voce');
  await page.locator('dialog.voice-tune').waitFor();
  await page.keyboard.press('Escape');
  await click('Azioni');
  await click('Allinea voce');
  await page.locator('dialog.take-alignment').waitFor();
  await page.keyboard.press('Escape');
  await click('Azioni');
  await click('Spazio voce');
  await page.locator('dialog.spazio-voce').waitFor();
  await page.keyboard.press('Escape');
  await click('Azioni');
  await expand('Copia per l’AI');
  const effect = dialog.getByLabel('Effetto voce',{exact:true});
  assert.equal(await effect.inputValue(),'intimate_lead');
  await effect.selectOption('synth_vocoder');
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await click('Copia prova voce A/B');
  const prompt = await page.evaluate(()=>window.copied);
  assert.match(prompt,/vocal_plugins\(recipe="synth_vocoder"\)/);
  assert.match(prompt,/studio_audition.*publish=true/);
  assert.doesNotMatch(prompt,/rec\.wav/);
  await click('Azioni');
  await expand('Copia per l’AI');
  await click('Spazio per la voce');
  assert.match(await page.evaluate(()=>window.copied),/vocal_finish/);
  await page.evaluate(()=>projectStore.set({selection:null}));
  await page.keyboard.press('Shift+A');
  assert.deepEqual(await dialog.locator('.az-prime button').evaluateAll(bs=>bs.map(b=>b.getAttribute('aria-label'))),['Diagnosi del mix','Confronta master']);
  await click('MIDI');
  await page.locator('dialog.midi-panel').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
  await page.keyboard.press('Shift+A');
  await click('Confronta master');
  await page.locator('dialog.master-prove').waitFor();
  assert.equal(await page.locator('dialog.master-prove .mp-choice').count(),3);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+A');
  await expand('Copia per l’AI');
  await click('Intera v2 · Stem, MIDI e REAPER');
  assert.match(await dialog.locator('textarea').inputValue(),/individual_tracks=true/);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>projectStore.set({selection:{scope:'riga',tracks:['kit']}}));
  await click('Azioni');
  await click('Varia batteria');
  await click('Prova');
  await click('‹ Tutte le azioni');
  assert.equal(await page.evaluate(()=>window.heard),.9);
  await click('Varia batteria');
  await dialog.locator('select').selectOption('copy');
  await click('Applica');
  assert.equal(await page.evaluate(()=>projectStore.state.model.tracks[0].events.length),2);
  assert.deepEqual(errors,[]);
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined});
  try {
    for (const [width,height] of [[1280,800],[390,680]]) {
      const page = await browser.newPage({locale:'it-IT',viewport:{width,height}});
      await exercise(page);
      await page.close();
      console.log('Azioni ok',width,height);
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err); process.exitCode=1;});
