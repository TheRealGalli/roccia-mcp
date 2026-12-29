// Real Tela, dock and canvas. Use only a synthetic arrangement and local assets.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin = 'https://studio.test';

async function exercise(page, width) {
  const errors = [];
  const snapshot = name => process.env.TELA_SCREENSHOTS
    ? page.screenshot({path:'build/tela9-'+width+'-'+name+'.png'}) : null;
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(10000);
  await page.route('**/*',route=>{
    const loc = new URL(route.request().url());
    const file = path.resolve(root,'.'+loc.pathname);
    if (loc.origin !== origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/style.css');
  await page.setContent(['style','mixer','azioni','manopole','tela9']
    .map(name => '<link rel="stylesheet" href="/'+name+'.css">').join('') +
    '<canvas id="tela"></canvas><aside id="pannello"></aside><footer id="basso"></footer>');
  await page.evaluate(async () => {
    const {store} = await import('/js/store.js');
    const {buildModel} = await import('/js/model.js');
    const {createGlyphs} = await import('/js/glyph.js');
    const {initDock} = await import('/js/dock.js');
    const {default:tela} = await import('/js/tela.js');
    const model = buildModel({bars:8,bpm:120,sections:{Intro:[0,1],Strofa:[1,3]},tracks:[
      {id:'Basso',bus:'bass',sound:'bass',parts:[{hits:[[1,2,.8]]}]},
      {id:'Cassa',bus:'drums',sound:'kick',parts:[{hits:[[0,1,.8],[1,1,.9],[1,8,.95],[2,1,.9]]}]},
      {id:'Rullante',bus:'drums',sound:'snare',parts:[{hits:[[0,8,.8],[1,8,.8],[2,8,.9]]}]},
    ]});
    window.projectStore = store;
    const actions = {
      select(selection){store.set({selection});},
      addVoice(){window.added = true;},
      openView(view){window.destination = view;},
    };
    Object.assign(store.services,{actions,views:{tela},audio:{stub:true}});
    store.set({model,project:{p:'progetti/test'},version:'v2'});
    const canvas = document.querySelector('#tela');
    const panel = document.querySelector('#pannello');
    const G = createGlyphs(canvas);
    G.resize();
    tela.mount({store,G,canvas,panel});
    initDock({store,actions,panel});
    window.render = () => tela.frame(null,0);
    window.addEventListener('keydown',e => {
      if (!document.querySelector('dialog[open]')) tela.key(e);
    });
    window.lock = () => {
      store.set({model:buildModel({...model.arr,meta:{roccia_locks:{Cassa:['notes']}}})});
      render();
    };
    window.empty = () => {
      store.set({model:buildModel({bars:8,bpm:120,tracks:[]}),selection:null});
      render();
    };
    render();
  });
  const click = label => page.getByRole('button',{name:label,exact:true}).click();
  const picker = page.locator('.t9-picker');
  await page.evaluate(()=>document.fonts.ready);
  await snapshot('start');
  assert.equal(await page.locator('.t9-rows').count(),0);
  assert.equal(await page.locator('.t9-guide').getAttribute('aria-keyshortcuts'),'Shift+T');
  await page.keyboard.press('Shift+T');
  assert.equal(await picker.locator('.t9-list label').first().textContent(),'01Cassadrums');
  assert.equal(await picker.locator('[type=submit]').isDisabled(),true);
  await picker.locator('[type=search]').fill('drums');
  await click('Tutte');
  await picker.locator('select').selectOption({label:'Strofa'});
  assert.equal(await picker.getByLabel('Inizio').inputValue(),'1');
  assert.equal(await picker.getByLabel('Fine esclusa').inputValue(),'3');
  assert(await picker.getByLabel('Solo alcune battute').isChecked());
  await picker.getByLabel('Inizio').fill('2');
  await picker.getByLabel('Fine esclusa').fill('2');
  assert.equal(await picker.locator('[type=submit]').isDisabled(),true);
  await picker.getByLabel('Inizio').fill('1');
  await snapshot('range');
  assert(await picker.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await picker.locator('[type=submit]').click();
  const sel = await page.evaluate(()=>{render(); return projectStore.state.selection;});
  assert.equal(sel.scope,'zona');
  assert.deepEqual(sel.tracks,['Cassa','Rullante']);
  assert.deepEqual(sel.bars,[1,2]);
  assert.deepEqual(sel.hits.map(h => h.bar),[1,1,1]);
  assert(await page.locator('.t9-help').isHidden());
  assert.equal(await page.locator('.dock-cosa').textContent(),'BATTUTA 1 · 3 COLPI');
  assert(await page.locator('[data-az=intensita]').isVisible());
  assert(await page.locator('.dock').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await snapshot('dock');
  await page.locator('[data-az=seleziona]').click();
  await click('Nessuna');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(()=>projectStore.state.selection),sel);
  await page.locator('[data-az=seleziona]').click();
  await picker.getByLabel('Solo alcune battute').uncheck();
  await picker.locator('[type=submit]').click();
  assert.equal(await page.evaluate(()=>projectStore.state.selection.scope),'riga');
  await page.evaluate(()=>lock());
  assert(await page.locator('[data-az=intensita]').isHidden());
  await page.keyboard.press('Shift+T');
  assert(await picker.isVisible());
  await page.evaluate(()=>projectStore.set({project:{p:'altro'}}));
  assert.equal(await picker.count(),0);
  await page.evaluate(()=>empty());
  await snapshot('empty');
  assert.equal(await page.locator('.t9-guide').getAttribute('aria-keyshortcuts'),null);
  await page.keyboard.press('Shift+T');
  assert.equal(await picker.count(),0);
  await click('Libreria suoni');
  await click('+ Voce');
  assert.deepEqual(await page.evaluate(()=>[window.added,window.destination]),[true,'costellazione']);
  await page.evaluate(()=>projectStore.set({model:null}));
  assert(await page.locator('.t9-guide').isHidden());
  await page.evaluate(()=>projectStore.services.views.tela.unmount());
  assert.equal(await page.locator('.t9-guide').count(),0);
  assert.deepEqual(errors,[]);
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--mute-audio']});
  try {
    for (const [width,height] of [[1280,800],[390,844],[320,568],[667,375]]) {
      const page = await browser.newPage({locale:'it-IT',viewport:{width,height}});
      await exercise(page,width);
      await page.close();
      console.log('Tela OK',width,height);
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err); process.exitCode = 1;});
