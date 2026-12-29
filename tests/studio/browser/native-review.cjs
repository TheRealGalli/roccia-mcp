// Driver for native-review.py. Only real Studio controls issue requests, including playback.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');

async function exercise(page, {url, project, relative}) {
  const local = new URL(url);
  const errors = [], audio = new Map(), effects = new Map(), posts = [];
  async function shot(label) {
    const directory = process.env.NATIVE_REVIEW_SHOTS;
    if (directory) await page.screenshot({path:path.join(directory, 'native-'+label+'.png')});
  }
  const read = file => fs.readFileSync(path.join(project, file));
  const digest = data => createHash('sha256').update(data).digest('hex');
  const source = digest(read('arrangements/v1.json'));
  const checkOriginal = () => {
    assert.equal(digest(read('arrangements/v1.json')), source);
    assert.ok(!fs.existsSync(path.join(project, 'arrangements/v2.json')), 'New version created before save');
  };
  page.setDefaultTimeout(45000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => {
    const {pathname, searchParams} = new URL(r.url());
    if (pathname === '/api/file' && searchParams.get('p')?.includes('/auditions/'))
      effects.set(searchParams.get('p'), r);
    if (r.status() >= 400) errors.push([pathname, r.status()]);
    if (r.request().method() === 'POST') posts.push(pathname);
    if (pathname === '/api/prove-master' && searchParams.has('key')) audio.set(searchParams.get('key'), r);
  });
  const button = (parent, name) => parent.getByRole('button', {name, exact:true});
  async function action(name) {
    await page.locator('.hud-comandi').click();
    const item = page.getByRole('option', {name:new RegExp(name, 'i')});
    await item.scrollIntoViewIfNeeded();
    if (name === 'Diagnosi del mix') await shot('menu');
    await item.click();
  }
  async function submit(endpoint, click) {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === endpoint),
      click()
    ]);
    const request = response.request();
    assert.ok(request.headers()['x-roccia-key'] === local.searchParams.get('k'), 'Studio session missing');
    assert.ok(response.ok(), endpoint + ' returned ' + response.status());
    return {body:request.postDataJSON(), result:await response.json()};
  }
  const master = page.locator('dialog.master-prove');
  const diagnosis = page.locator('dialog.diagnosi');
  const history = version => page.locator('.av-versione[data-v="'+version+'"]');
  const opened = version => page.locator('.hud-numero', {hasText:version}).waitFor();
  try {
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await page.locator('.av-brano[data-p="'+relative+'"]').click();
    await history('v1').click();
    await opened('V1');
    await shot('header');

    const pointer = JSON.parse(read('auditions/latest-v1.json'));
    assert.equal(pointer.source_bytes_sha256, source);
    assert.deepEqual(pointer.clips.map(c => c.id), ['A', 'B1']);
    assert.notEqual(pointer.clips[0].sha256, pointer.clips[1].sha256);
    const mix = page.locator('dialog.mix-finale');
    assert.equal(await page.locator('.hud-finale').count(),0);
    await action('Mix e master');
    const compare = mix.getByRole('button', {name:/Confronta effetti/i});
    await compare.waitFor();
    await shot('effects-entry');
    await compare.click();
    const dialog = page.locator('dialog.confronto-effetti');
    const play = dialog.locator('.ce-play:enabled');
    await play.waitFor();
    await dialog.locator('[data-id="A"][aria-pressed=true]').waitFor();
    assert.match(await dialog.innerText(), /Filtro cassa/i);
    for (const clip of pointer.clips) {
      const file = relative+'/auditions/'+pointer.folder+'/'+clip.id+'.wav';
      assert.equal(digest(await effects.get(file).body()), clip.sha256);
    }
    await play.click();
    await page.waitForFunction(() => document.querySelector('.ce-seek')?.valueAsNumber > .1);
    for (const id of ['B1', 'A']) {
      const choice = dialog.locator('.ce-clip[data-id="'+id+'"]');
      await choice.click();
      await choice.and(dialog.locator('[aria-pressed=true]')).waitFor();
      assert.equal(await play.textContent(), 'Pausa');
      if (id === 'B1') await shot('effects');
    }
    await play.click();
    await button(dialog, 'Ascolta').waitFor();
    await button(dialog, 'Chiudi confronto effetti').click();
    await dialog.waitFor({state:'hidden'});
    checkOriginal();

    const {body, result:report} = await submit('/api/diagnosi', () => action('Diagnosi del mix'));
    assert.deepEqual(body, {p:relative,versione:'v1',sha256:source});
    assert.equal(report.schema, 'roccia.mix-review/1');
    assert.equal(report.version, 'v1');
    assert.ok(!fs.existsSync(path.join(project, '.studio/diagnosi/v1.json')), 'HTTP diagnosis must be read only');
    assert.equal(report.sha256, source);
    assert.equal(report.coverage.measured, 2);
    const finding = report.issues.find(x => x.code === 'kick_bass');
    assert.deepEqual(finding.tracks, ['kick', 'bass']);
    assert.deepEqual(finding.band_hz, [35, 75]);
    const card = diagnosis.locator('.dg-issue', {hasText:'Cassa e basso'});
    await card.locator('.dg-protected').waitFor();
    await shot('diagnosis');
    assert.match(await card.locator('.dg-info').innerText(), /35.*75 Hz/);
    await card.locator('.dg-play').click();
    await page.locator('.hud-play.suona').waitFor();
    await card.locator('.dg-jump').click();
    await diagnosis.waitFor({state:'hidden'});
    await page.locator('.hud-play.suona').waitFor({state:'hidden'});
    checkOriginal();

    await shot('selection');
    await action('Confronta master');
    await button(master, 'Prepara prove').waitFor();
    await shot('ask');
    const endpoint = '/api/prove-master';
    const prep = await submit(endpoint, () => button(master, 'Prepara prove').click());
    assert.equal(prep.body.source_bytes_sha256, source);
    assert.equal(prep.body.version, 'v1');
    assert.equal(prep.body.p, relative);
    assert.ok(!prep.body.save);
    const save = master.locator('.mp-save');
    await save.waitFor({timeout:60000});
    assert.ok(await save.isDisabled(), 'Save must require a listen');
    assert.deepEqual([...audio.keys()].sort(), ['definito','naturale','potente']);
    const preview = new URL(audio.get('definito').url()).searchParams.get('preview');
    assert.match(preview, /^[0-9a-f]{24}$/);
    const manifest = JSON.parse(read('auditions/masters/'+preview+'/manifest.json'));
    assert.equal(manifest.source_bytes_sha256, source);
    for (const candidate of manifest.candidates) {
      const response = audio.get(candidate.id);
      assert.equal(digest(await response.body()), candidate.wav_sha256);
      assert.ok(Math.abs(candidate.metrics.matched_lufs - manifest.target_lufs) < .1);
    }
    for (const name of ['A · Naturale','C · Potente','B · Definito']) {
      const tab = button(master, name);
      await tab.click();
      await master.locator('[aria-pressed=true]').and(tab).waitFor();
    }
    await page.waitForFunction(() => document.querySelector('.mp-timeline input')?.valueAsNumber > .1);
    await shot('listen');
    checkOriginal();

    const saved = await submit(endpoint, () => button(master, 'Salva Definito in una nuova versione').click());
    assert.equal(saved.body.source_bytes_sha256, source);
    assert.equal(saved.body.preview_id, preview);
    assert.equal(saved.body.choice, 'definito');
    assert.equal(saved.body.save, true);
    assert.notEqual(saved.result.id, prep.result.id);
    await master.waitFor({state:'hidden'});
    await page.locator('.hud-revision',{hasText:'V2'}).waitFor();
    await opened('V1');
    await shot('saved');
    const versionDigest = digest(read('arrangements/v2.json'));
    await action('Mix e master');
    await mix.waitFor();
    assert.match(await mix.locator('.mf-eyebrow').textContent(), /v2.*Definito/i);
    await shot('final');
    const render = mix.getByRole('button', {name:/Crea WAV, MP3 e stem/i});
    const rendered = await submit('/api/render', () => render.click());
    assert.deepEqual(rendered.body, {p:relative,versione:'v2',source_bytes_sha256:versionDigest});
    await page.waitForFunction(async()=>{
      const {store}=await import('./js/store.js');
      return store.state.project?.versioni.find(v=>v.nome==='v2')?.render?.report;
    },null,{timeout:90000});
    assert.equal(await page.locator('#alto .hud-vinile').count(),0);
    assert.equal(digest(read('arrangements/v2.json')), versionDigest);
    assert.deepEqual(posts.filter(p => p === '/api/render'), ['/api/render']);
    await shot('rendered');
    await page.locator('.hud-numero').click();
    await history('v2').waitFor();
    assert.equal(await page.locator('.av-riga-versione').count(),1);
    await page.locator('.av-vinile').click();
    await page.locator('dialog.vinile[open] .disc-deck').waitFor();
    await page.locator('dialog.vinile .disc-close').click();
    await page.locator('.av-revision').click();
    assert.equal(await page.locator('.rv-open').count(),2);
    await page.keyboard.press('Escape');
    await shot('versions');
    assert.equal(await history('v2').getAttribute('aria-current'), 'true');
    assert.deepEqual(posts.filter(p => p === endpoint), [endpoint, endpoint]);
    assert.deepEqual(errors, []);
  } catch (error) {
    await shot('failure');
    console.error('Studio errors', errors, 'POST', posts);
    console.error('Visible controls', (await page.locator('body').innerText()).slice(-900));
    throw error;
  }
}

(async () => {
  const info = JSON.parse(fs.readFileSync(0, 'utf8'));
  const launch = process.env.CHROMIUM ? {executablePath:process.env.CHROMIUM} : {channel:'chrome'};
  const browser = await chromium.launch({...launch, args:['--mute-audio','--disable-gpu']});
  try {
    const page = await browser.newPage({locale:'it-IT',viewport:{width:1440, height:900}});
    await exercise(page, info);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
