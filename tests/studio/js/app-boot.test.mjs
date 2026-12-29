// node --test tests/studio/js/ — app.js boots in a fake browser when the views, audio.js and midi.js are MISSING
// (a temp copy of web/js with only the backbone modules), and the actions answer without a project.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { installDom } from './dom-stub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WEB_JS = join(here, '../../../src/roccia_music/studio/web/js');
const BACKBONE = ['lingua.js', 'cestino-progetti.js', 'progetti-ui.js', 'varianti.js', 'bozza.js', 'store.js', 'glyph.js', 'model.js', 'api.js', 'studio-locale.js', 'app.js', 'palette.js', 'claude.js', 'folder.js', 'intro.js', 'portal.js', 'dock.js', 'nota.js', 'ascolta.js', 'mixer.js', 'linee-voce.js', 'manopole.js', 'mix-auto.js', 'auto-voce.js', 'gesto.js', 'protezioni.js', 'take-edit.js', 'ingressi.js', 'libreria-locale.js', 'cerca-stelle.js', 'nomi-suoni.js', 'termini-suoni.js', 'import-files.js', 'vista-geo.js', 'mini-ruota.js', 'row-refs.js', 'demo-host.js', 'download.js'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('boot without views, audio or midi: folder screen, silent audio stub, quiet notes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'roccia-studio-boot-'));
  for (const f of BACKBONE) copyFileSync(join(WEB_JS, f), join(dir, f));
  const dom = installDom({ url: 'http://127.0.0.1:8798/' });
  const errors = [];
  const onErr = (e) => errors.push(e);
  process.on('uncaughtException', onErr);
  process.on('unhandledRejection', onErr);
  const origError = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a.map(String).join(' '));
  console.info = () => {};
  try {
    globalThis.__ROCCIA_NO_BOOT__ = true;
    const app = await import(pathToFileURL(join(dir, 'app.js')).href);
    const { store } = await import(pathToFileURL(join(dir, 'store.js')).href);
    await app.boot();
    await wait(120);

    assert.equal(store.state.backend, 'cartella', 'no key → folder backend');
    assert.equal(store.services.audio.stub, true, 'audio.js missing → silent stub');
    assert.deepEqual(Object.keys(store.services.views), [], 'no views loaded');
    assert.equal(store.services.actions, app.actions);
    assert.equal(dom.els.avvio.hidden, false, 'the folder screen is shown');
    assert.match(dom.els.avvio.innerHTML, /VIBE<br>PRODUCER/);
    assert.match(dom.els.avvio.innerHTML, /Apri cartella.*king-mcp.*Roccia%20MCP\.zip.*Scarica MCP/);
    assert.doesNotMatch(dom.els.avvio.innerHTML, /Nuovo progetto|Riprendi|Crea cartella/i);
    assert.match(dom.els.avvio.innerHTML, /Apri cartella/);
    assert.match(dom.els.alto.innerHTML, /hud-titolo/);
    assert.match(dom.els.basso.innerHTML, /hud-trasporto[\s\S]*hud-undo[\s\S]*hud-play/);
    assert.doesNotMatch(dom.els.basso.innerHTML, /hud-hints/, 'no hint line at the bottom (§10.1)');
    assert.match(dom.els.basso.innerHTML, /hud-tasti/, 'the ? button');
    const destinations = ['tela','scolpisci','costellazione'];
    assert.deepEqual(Object.keys(app.VIEW_FILES), destinations);
    assert.deepEqual(Object.keys(app.VIEW_INFO), destinations);
    for (const [i,name] of ['TELA','SUONO','LIBRERIA'].entries()) {
      assert.match(dom.els.basso.innerHTML, new RegExp(`title="${name} · tasto ${i+1}">${name}<`));
    }
    assert.doesNotMatch(dom.els.basso.innerHTML, /ruota/i);
    assert.doesNotMatch(dom.els.basso.innerHTML, /hud-crea|>CREA</);
    assert.match(dom.els.alto.innerHTML, /hud-luce/);
    assert.equal(dom.els.alto.innerHTML.match(/<circle /g)?.length, 44);
    assert.match(dom.els.basso.innerHTML, /hud-voce/);
    assert.match(dom.els.basso.innerHTML, /hud-comandi/);
    assert.doesNotMatch(dom.els.alto.innerHTML, /hud-viste/);
    assert.match(dom.els.alto.innerHTML, /hud-pos[\s\S]*hud-tempo[\s\S]*barra-L[\s\S]*barra-R/);
    assert.ok(dom.frames() > 2, 'the frame loop runs');

    // actions with no project must not throw
    app.actions.togglePlay();
    app.actions.toggleLoop();
    app.actions.toggleMute();
    app.actions.moveBar(1);
    app.actions.undo();
    assert.equal(await app.actions.openView('scolpisci'), false, 'a missing view is a quiet note');
    assert.equal(app.actions.apply('niente', (a) => a), null);
    assert.equal(await app.actions.save(), null);
    app.actions.palette('suona');
    assert.equal(dom.els.palette.hidden, false, '⌘K palette opens');
    dom.els.palette.dispatch('click', {target:{closest:()=>null}});
    assert.equal(dom.els.palette.hidden, false);
    dom.els.palette.dispatch('click');
    assert.equal(dom.els.palette.hidden, true);
    app.actions.palette();
    dom.els.palette.dispatch('click', {target:{closest:s=>s==='.pal-close'}});
    assert.equal(dom.els.palette.hidden, true);
    app.actions.toast('prova', 'claude');
    dom.keydown(' ');
    dom.keydown('Delete');
    dom.keydown('?');
    assert.equal(dom.els.tasti.hidden, true, 'the folder screen owns the keys while it is shown');
    app.actions.toggleKeys(true);
    assert.equal(dom.els.tasti.hidden, false, 'the keys overlay opens');
    assert.match(dom.els.tasti.innerHTML, /TASTI/);
    assert.match(dom.els.tasti.innerHTML, /1 2 3<\/b><span>tela · suono · libreria/);
    assert.doesNotMatch(dom.els.tasti.innerHTML, /ruota|1 2 3 4/i);
    dom.keydown('Escape');
    assert.equal(dom.els.tasti.hidden, true, 'ESC closes it');
    dom.els.avvio.hidden = true;
    const opened = [];
    const openView = app.actions.openView;
    app.actions.openView = id => opened.push(id);
    for (const k of ['1','2','3','4']) dom.keydown(k);
    assert.deepEqual(opened,destinations);
    app.actions.openView = openView;
    dom.els.avvio.hidden = false;
    dom.keydown('Escape');
    app.actions.select({ tracks: ['kick'], hits: [{ track: 'kick', bar: 1, step: 2 }, { bar: 3 }], scope: 'colpi', extra: 1 });
    assert.deepEqual(store.state.selection, {
      tracks: ['kick'], bars: null, cell: null, hits: [{ track: 'kick', bar: 1, step: 2 }], scope: 'colpi',
    }, 'the §10.4 selection shape');
    assert.equal(app.actions.removeSelectedHits(), false, 'no model: nothing removed');
    await wait(60);
    assert.ok(dom.toasts.some((t) => /non è disponibile/.test(t.testo)), 'the missing view says so');
    assert.ok(dom.toasts.some((t) => t.tipo.includes('claude')), 'toasts get their type as a class');
    // A previous selection may contain all 46 lines during a canvas trial.
    dom.els.avvio.hidden = true;
    let pending = true;
    store.services.views.tela = { movingHit: () => pending };
    await openView('tela');
    const ids = Array.from({length:46}, (_,i) => 't' + i);
    app.actions.select({ tracks:ids, scope:'riga' });
    const commands = [];
    const originals = {};
    for (const name of ['toggleMute','toggleSolo','listenSelection','togglePlay','toggleLoop','moveBar']) {
      originals[name] = app.actions[name];
      app.actions[name] = () => commands.push(name);
    }
    for (const k of ['m','M','s','l']) dom.keydown(k);
    dom.keydown(' ', {shiftKey:true});
    dom.keydown(' ');
    dom.keydown('ArrowLeft');
    assert.deepEqual(commands,['togglePlay','moveBar']);
    pending = false;
    dom.keydown('m');
    assert.equal(commands.at(-1),'toggleMute');
    Object.assign(app.actions,originals);
    assert.deepEqual(errors, [], 'no uncaught errors');
    assert.deepEqual(logged.filter((l) => !/vista|audio/.test(l)), [], 'no console errors');
  } finally {
    try {
      const app = await import(pathToFileURL(join(dir, 'app.js')).href);
      app.shutdown();
    } catch { /* boot failed earlier */ }
    dom.stop();
    console.error = origError;
    process.off('uncaughtException', onErr);
    process.off('unhandledRejection', onErr);
    await wait(40);
    rmSync(dir, { recursive: true, force: true });
  }
});
