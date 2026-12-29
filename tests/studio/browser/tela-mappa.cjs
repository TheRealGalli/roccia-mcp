// Playwright, synthetic local arrangement, no speakers, network or file access by the page.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname,'../../../src/roccia_music/studio/web');
const origin = 'https://studio.test';

async function exercise(page) {
  const errors = [];
  const snapshot = name => process.env.TELA_SCREENSHOTS
    ? page.screenshot({path:'build/tela10-'+page.viewportSize().width+'-'+name+'.png'}) : null;
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(15000);
  await page.route('**/*',route=>{
    const loc = new URL(route.request().url());
    const file = path.resolve(root,'.'+loc.pathname);
    if (loc.origin !== origin || !file.startsWith(root+path.sep)) return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(origin+'/style.css');
  await page.setContent('<meta charset="utf-8">'+['style','mixer','azioni','manopole','tela9']
    .map(name => '<link rel="stylesheet" href="/'+name+'.css">').join('') +
    '<canvas id="tela"></canvas><aside id="pannello"></aside><header id="alto"></header><footer id="basso"></footer>');
  await page.evaluate(async () => {
    const {store} = await import('/js/store.js');
    const {buildModel} = await import('/js/model.js');
    const {createGlyphs} = await import('/js/glyph.js');
    const {initDock} = await import('/js/dock.js');
    const {default:tela} = await import('/js/tela.js');
    const tracks = Array.from({length:18},(_,i)=>({
      id:'Suono '+i,bus:['drums','bass','music','fx'][Math.floor(i/5)],sound:'sample',
      parts:[{hits:Array.from({length:128},(_,bar)=>[bar,(bar+i)%16,.94-i*.03]).filter(([bar])=>bar%6<=i%8)}],
    }));
    const model = buildModel({bars:128,bpm:120,tracks,
      sections:{Intro:[0,8],Strofa:[8,32],Hook1:[32,48],Ponte:[48,64],Hook2:[64,96],Finale:[96,128]},
      meta:{roccia_scene:{Hook1:{title:'Ritornello',color:'#ff6a1a'},Hook2:{title:'Ritornello',color:'#ff6a1a'}}}});
    window.projectStore = store;
    window.seeks = [];
    let cursor = 0;
    store.clock = () => cursor*model.barS;
    const actions = {
      select(selection){store.set({selection});},
      toast(message){window.notice = message;},
      placingSound(){return window.placement;},
    };
    Object.assign(store.services,{actions,views:{tela},api:{demo:false},audio:{
      stub:true,seekBar(bar){cursor=bar; seeks.push(bar);},
    }});
    store.set({model,project:{p:'progetti/test'},version:'v2'});
    const canvas = document.querySelector('#tela');
    const panel = document.querySelector('#pannello');
    const G = createGlyphs(canvas);
    G.resize();
    tela.mount({store,G,canvas,panel});
    initDock({store,actions,panel});
    window.render = () => { G.resize(); tela.frame(store.clock(),0); };
    window.addEventListener('keydown',e => {
      if (!document.querySelector('dialog[open]') && tela.key(e)) e.preventDefault();
    });
    render();
  });
  const render = () => page.evaluate(()=>render());
  const slider = page.getByRole('slider',{name:'Battuta nel brano'});
  const dialog = page.locator('.t10-jump');
  const current = () => page.evaluate(()=>seeks.at(-1));
  await page.evaluate(()=>document.fonts.ready);
  await render();
  await snapshot('start');
  assert(await slider.isVisible());
  assert.equal(await page.locator('.t10-map button').count(),0);
  assert.match(await slider.getAttribute('aria-keyshortcuts'),/Shift\+G/);
  await page.keyboard.press('Shift+G');
  assert.equal(await dialog.locator('.t10-parts button').count(),6);
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await snapshot('jump');
  await dialog.getByText('Ritornello',{exact:true}).nth(1).click();
  await render();
  assert.equal(await current(),64);
  assert(await page.locator('.t10-window').isVisible());
  await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await current(),48);
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal(await current(),64);
  await page.keyboard.press('Shift+G');
  await dialog.getByRole('spinbutton').fill('128');
  await dialog.getByRole('button',{name:'Vai',exact:true}).click();
  assert(await dialog.isVisible());
  await dialog.getByRole('spinbutton').fill('103');
  await dialog.getByRole('button',{name:'Vai',exact:true}).click();
  assert.equal(await current(),103);
  await render();
  assert.equal(await page.locator('.t9-rows').count(),0);
  assert.equal(await page.locator('.t9-guide').getAttribute('aria-keyshortcuts'),'Shift+T');
  await page.keyboard.press('Shift+T');
  const picker = page.locator('.t9-picker');
  await picker.locator('.t9-list input').first().check();
  await picker.locator('select').selectOption({label:'Ponte'});
  await picker.locator('[type=submit]').click();
  await render();
  await page.locator('[data-az=inquadra]').click();
  await render();
  await snapshot('dock');
  const selection = await page.evaluate(()=>projectStore.state.selection);
  assert.deepEqual(selection.bars,[48,64]);
  const {x,y,width,height} = await slider.boundingBox();
  assert(width>100);
  await page.mouse.move(x+6,y+height/2);
  await page.mouse.down();
  await page.mouse.move(x+width*(96.5/128),y+height/2,{steps:4});
  assert.equal(await current(),103);
  await page.mouse.up();
  assert.equal(await current(),96);
  await render();
  assert.deepEqual(await page.evaluate(()=>projectStore.state.selection),selection);
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  assert.deepEqual(await page.evaluate(()=>seeks.slice(-3)),[0,1,127]);
  await page.mouse.move(x+2,y+height/2);
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await current(),127);
  assert.deepEqual(await page.evaluate(()=>projectStore.state.selection),selection);
  await page.evaluate(()=>projectStore.set({loop:[96,128]}));
  await page.keyboard.press('Home');
  assert.equal(await current(),127);
  assert.match(await page.evaluate(()=>notice),/loop/);
  await page.evaluate(()=>projectStore.set({loop:null}));
  await page.keyboard.press('Shift+G');
  await dialog.getByText('Mostra tutto il brano').click();
  await render();
  assert(await page.locator('.t10-window').isHidden());
  assert.equal(await current(),127);
  for (const [w,h] of [[390,844],[320,568],[667,375],[1280,800]]) {
    await page.setViewportSize({width:w,height:h});
    await render();
    const [bar,dock] = await Promise.all([slider,page.locator('.dock')].map(el=>el.boundingBox()));
    assert(bar && bar.y>=54 && bar.x>=0 && bar.x+bar.width<=w);
    assert(bar.x+bar.width<=dock.x || bar.y+bar.height<=dock.y);
    if (w <= 390) assert(dock.height <= Math.min(224,h*.36)+1);
    if (w === 390) assert(await page.locator('.dock').evaluate(el=>el.scrollHeight<=el.clientHeight+1));
    await snapshot('sheet');
    await page.keyboard.press('Shift+G');
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    if (w === 320) await snapshot('jump');
    await page.keyboard.press('Escape');
    assert(await slider.evaluate(el=>document.activeElement===el));
  }
  await page.evaluate(()=>{ projectStore.services.api.demo = true; render(); });
  assert(await slider.isHidden());
  await page.evaluate(()=>{ projectStore.services.api.demo = false; projectStore.set({version:'live'}); render(); });
  assert(await slider.isHidden());
  await page.evaluate(()=>{ projectStore.set({version:'v2'}); render(); });
  await page.keyboard.press('Shift+G');
  assert(await dialog.isVisible());
  await page.evaluate(()=>projectStore.set({model:null}));
  assert(await dialog.isHidden());
  await page.evaluate(()=>projectStore.services.views.tela.unmount());
  assert.equal(await page.locator('.t10-map').count(),0);
  assert.deepEqual(errors,[]);
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || undefined,args:['--mute-audio']});
  try {
    const page = await browser.newPage({locale:'it-IT',viewport:{width:1280,height:800}});
    await exercise(page);
    console.log('Tela · mappa OK');
  } finally { await browser.close(); }
})().catch(err=>{console.error(err); process.exitCode = 1;});
