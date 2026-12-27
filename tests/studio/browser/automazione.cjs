// Run with Playwright and local Chrome. All requests go to the source tree.
// A deterministic transport drives the real modal through wrap, A/B and Esc.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function run(browser, width) {
  const page = await browser.newPage({viewport:{width,height:700}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const root = path.resolve(__dirname, '../../../src/roccia_music/studio/web');
  await page.route('**/*', route => {
    const file = new URL(route.request().url()).pathname;
    if (file === '/') return route.fulfill({ contentType:'text/html', body:`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/automazione.css">
      <div class="sc-scena"></div>` });
    if (/^\/(js\/[\w-]+\.js|[\w-]+\.css)$/.test(file))
      return route.fulfill({path:path.join(root,file)});
    return route.abort();
  });
  await page.goto('http://127.0.0.1/');
  await page.evaluate(async () => {
    const { initScene } = await import('/js/scena.js');
    const { store } = await import('/js/store.js');
    const { buildModel } = await import('/js/model.js');
    const model = buildModel({bars:8,bpm:120,tracks:['pad','bass'].map(id =>
      ({id,stem:'local.wav',parts:[{from:0,to:8}],pan:.2,gain_db:-3}))});
    store.set({model,loop:[5,6],selection:{scope:'zona',tracks:['pad','bass'],bars:[1,3]}});
    let pass = 1, seconds = 12;
    const live = new Map(), commits = [];
    store.services.audio = {
      position:() => seconds, loopPass:() => pass,
      seek(t) { seconds=t; },
      setLive(id,data) { if (data) live.set(id,data); else live.delete(id); },
      setLoop(loop) { store.set({loop}); },
      update(m) { window.preview=m; },
      async play(t) { pass=1; seconds=t; store.set({playing:true}); },
      stop() { store.set({playing:false}); },
    };
    store.services.actions = { apply(label,f) { commits.push(f(model.arr)); } };
    window.testState = {store,commits,live,seconds:() => seconds,advance(t,p) { seconds=t; pass=p; }};
    const scene = initScene(document,store);
    scene.refresh('pad');
  });
  const click = k => page.locator('dialog.automazione .' + k).click();
  const open = () => page.locator('.sc-scena select').last().selectOption('disegna');
  await open();
  assert.ok(await page.locator('dialog').evaluate(e => e.scrollWidth <= e.clientWidth+1));
  assert.match(await page.locator('.scope').innerText(),/1–3.*pad.*bass/);
  await page.locator('dialog select').selectOption('pan');
  const box = await page.locator('dialog canvas').boundingBox();
  await page.mouse.move(box.x+box.width*.5, box.y+box.height*.55);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.3,box.y+box.height*.3);
  await page.mouse.up();
  assert.equal(await page.locator('.index').innerText(),'2/3');
  await click('play');
  assert.equal(await page.evaluate(() => preview.tracks[0].automation.length),1);
  await click('compare');
  assert.equal(await page.evaluate(() => preview.tracks[0].automation.length),0);
  await click('undo');
  assert.ok(await page.locator('.commit').isDisabled());
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => [testState.commits.length,testState.store.state.loop,testState.seconds()]),[0,[5,6],12]);

  await open();
  await click('learn');
  await page.evaluate(() => testState.store.emit('midiCC',{channel:1,controller:74,value:10,input:'A'}));
  await click('record');
  await page.evaluate(() => {
    const {store,advance} = testState;
    store.emit('midiCC',{channel:1,controller:74,value:127,input:'A'});
    advance(4,1);
  });
  await page.waitForFunction(() => testState.live.get('bass')?.gain_db === 9);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {testState.advance(2,2);resolve();})));
  await page.waitForFunction(() => !document.querySelector('.commit').disabled);
  await click('commit');
  const result = await page.evaluate(() => ({live:testState.live.size,commits:testState.commits,loop:testState.store.state.loop}));
  assert.deepEqual(result.loop,[5,6]);
  assert.equal(result.live,0);
  assert.equal(result.commits.length,1);
  for (const t of result.commits[0].tracks) {
    const pts = t.automation[0].points;
    assert.deepEqual(pts[0],[1,0]);
    assert.deepEqual(pts.at(-1),[3,0]);
    assert.ok(pts.some(([bar,v]) => bar===2 && v===12));
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Movimento OK ' + width);
}

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try { for (const width of [320,1024]) await run(browser,width); }
  finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
