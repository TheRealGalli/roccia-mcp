import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { createOndaFX } from '../../../src/roccia_music/studio/web/js/onda-fx.js';

class Element {
  children = [];
  constructor(tag) { this.tagName = tag.toUpperCase(); }
  setAttribute(name, val) { this[name] = val; }
  append(node) { this.children.push(node); node.parent = this; }
  replaceChildren(...nodes) { this.children = []; nodes.forEach(n => this.append(n)); }
  remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
  all() { return [this, ...this.children.flatMap(n => n.all())]; }
  querySelector(tag) { return this.all().find(n => n.tagName === tag.toUpperCase()); }
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const done = (durata_s = 4) => ({
  id: 'fx', tipo: 'scolpisci', p: 'brano', stato: 'fatto', risultato: { file: 'parts/out.wav', durata_s },
});
async function mount(t, bars = [1, 3], override = {}) {
  const panel = new Element('aside');
  const arr = { bpm: 120, bars: 16, tracks: [
    { id: 'voce', bus: 'music', stem: 'parts/voce.wav', parts: [{ from: 0, to: 16, length_bars: 4 }] },
  ] };
  store._reset();
  store.set({ model: { arr }, version: 'v1', project: { p: 'brano' }, caps: { scolpisci: true } });
  const calls = { sends: [], changes: [], glyphs: [] };
  store.services.api = {
    mode: 'server',
    async wave(ref, p) {
      assert.equal(ref, 'parts/voce.wav');
      assert.equal(p, 'brano');
      return { durata_s: 8, db: btoa('ò'.repeat(800)), hop_s: 0.01 };
    },
    async sculpt(p, body) { calls.sends.push({ p, body }); return { id: 'fx', stato: 'in coda' }; },
    ...override,
  };
  store.services.audio = { sample: async () => ({
    duration: 8, sampleRate: 100, numberOfChannels: 2,
    getChannelData: ch => new Float32Array(800).fill(ch ? -0.5 : 0.5),
  }) };
  store.services.actions = {
    apply(label, fn) {
      const model = { arr: fn(store.state.model.arr) };
      calls.changes.push(model.arr);
      store.set({ model });
      return model;
    },
    select(selection) { calls.selection = selection; },
    openView(view) { calls.view = view; },
    ask(text, context) { calls.request = { text, context }; },
  };
  const G = { w: 1200, h: 700, clear() {}, text() {}, glyph(...g) { calls.glyphs.push(g); } };
  const before = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag), getElementById: () => null };
  const view = createOndaFX({ panel, G }, 'voce', bars);
  t.after(() => {
    view.unmount();
    store._reset();
    if (before) globalThis.document = before;
    else delete globalThis.document;
  });
  const button = label => panel.all().find(n => n.title === label);
  const click = label => {
    const b = button(label);
    assert.ok(b && !b.disabled, label);
    b.onclick();
  };
  await tick();
  return { calls, view, arr, panel, click, button };
}

test('taglio in secondi, riordino, intensità e coda in una sola modifica', async t => {
  const { click, calls, panel, view, arr } = await mount(t);
  click('Aggiungi ECO');
  click('Aggiungi REVERSE');
  click('Anticipa REVERSE');
  const slider = panel.querySelector('input');
  slider.value = 100;
  slider.oninput();
  view.frame();
  assert.ok(calls.glyphs.some(g => g[2] === '●'));
  click('Tieni · Tab');
  view.key({ key: 'Enter' });
  await tick();
  assert.equal(calls.sends.length, 1);
  const { p, body } = calls.sends[0];
  assert.equal(p, 'brano');
  assert.equal(body.ref, 'parts/voce.wav');
  assert.deepEqual(body.taglio, { inizio_s: 2, fine_s: 6 });
  assert.deepEqual(body.catena.map(x => x.effetto), ['reverse', 'echo_throw']);
  assert.equal(body.catena[1].parametri.repeats, 12);
  store.set({ jobs: [done(5.5)] });
  assert.equal(calls.changes.length, 1);
  assert.equal(arr.tracks.length, 1);
  const fx = calls.changes[0].tracks[1];
  assert.equal(fx.stem, 'parts/out.wav');
  assert.deepEqual(fx.parts, [{ from: 1, to: 4, length_bars: 3 }]);
  assert.deepEqual(calls.selection.tracks, ['voce-fx-1']);
  assert.equal(calls.view, 'tela');
});

test('loop interi elaborati una volta, anche con una coda', async t => {
  const { calls, click } = await mount(t, [0, 8], { jobs: async () => ({ lavori: [done(10)] }) });
  click('Aggiungi RIVERBERO');
  click('Tieni · Tab');
  await tick();
  assert.deepEqual(calls.sends[0].body.taglio, { inizio_s: 0, fine_s: 8 });
  assert.deepEqual(calls.changes[0].tracks[1].parts, [{ from: 0, to: 8, length_bars: 4 }]);
});

test('passaggio fra loop a metà battute, avviso e taglio sul primo frammento', async t => {
  const { calls, click, panel } = await mount(t, [3, 5]);
  assert.ok(panel.all().some(n => n.textContent?.includes('primo frammento')));
  click('Aggiungi REVERSE');
  click('Tieni · Tab');
  await tick();
  assert.deepEqual(calls.sends[0].body.taglio, { inizio_s: 6, fine_s: 8 });
  store.set({ jobs: [done(2)] });
  assert.deepEqual(calls.changes[0].tracks[1].parts, [{ from: 3, to: 4, length_bars: 1 }]);
});

for (const reason of ['annulla', 'esci', 'modello', 'selezione', 'progetto', 'versione', 'file', 'altro lavoro', 'durata mancante']) {
  test('ignora risultato non applicabile · ' + reason, async t => {
    const { click, view, calls, arr } = await mount(t);
    click('Aggiungi RADIO');
    click('Tieni · Tab');
    await tick();
    const result = done();
    if (reason === 'annulla') click('Annulla');
    if (reason === 'esci') view.unmount();
    if (reason === 'modello') store.set({ model: { arr: structuredClone(arr) } });
    if (reason === 'selezione') store.set({ selection: { tracks: ['voce'], bars: [3, 5] } });
    if (reason === 'progetto') store.set({ project: { p: 'altro' } });
    if (reason === 'versione') store.set({ version: 'v2' });
    if (reason === 'file') arr.tracks[0].stem = 'parts/diverso.wav';
    if (reason === 'altro lavoro') result.p = 'altro';
    if (reason === 'durata mancante') delete result.risultato.durata_s;
    store.set({ jobs: [result] });
    assert.equal(calls.changes.length, 0);
    assert.equal(calls.selection, undefined);
  });
}

test('cartella mostra stereo in controfase e invoca il DSP solo con Tab', async t => {
  const { view, calls, click, button } = await mount(t, [1, 2], { mode: 'cartella', wave: null });
  click('Aggiungi FILTRO');
  view.frame();
  assert.ok(calls.glyphs.some(g => g[2] === '●'));
  assert.ok(!button('Tieni · Tab').disabled);
  assert.equal(calls.sends.length, 0);
  view.key({ key: 'Tab' });
  assert.equal(calls.sends.length, 1);
  assert.ok(calls.sends[0].body.bpm > 0);
  view.query('più scura');
  assert.deepEqual(calls.request.context.battute, [1, 2]);
});

test('limite e annullamento della catena', async t => {
  const { click, button, view, calls } = await mount(t);
  for (let i = 0; i < 12; i++) click('Aggiungi REVERSE');
  assert.ok(button('Aggiungi RADIO').disabled);
  click('Rimuovi REVERSE');
  assert.ok(!button('Aggiungi RADIO').disabled);
  view.key({ key: 'Escape' });
  assert.ok(button('Tieni · Tab').disabled);
  view.key({ key: 'Escape' });
  assert.equal(calls.view, 'tela');
});

test('annullamento prima che il server dia un identificativo', async t => {
  let complete;
  const { click, calls } = await mount(t, [0, 1], {
    sculpt: () => new Promise(resolve => { complete = resolve; }),
  });
  click('Aggiungi RADIO');
  click('Tieni · Tab');
  click('Annulla');
  complete(done());
  await tick();
  assert.equal(calls.changes.length, 0);
});

test('errore del server lascia modificabile la catena', async t => {
  const { click, panel, calls, button } = await mount(t);
  click('Aggiungi STIRA');
  click('Tieni · Tab');
  await tick();
  store.set({ jobs: [{ id: 'fx', stato: 'errore', errore: 'File mancante' }] });
  assert.ok(panel.all().some(n => n.textContent === 'File mancante'));
  assert.ok(!button('Tieni · Tab').disabled);
  assert.equal(calls.changes.length, 0);
});

function cursorAt({ view, calls }, now) {
  calls.glyphs.length = 0;
  view.frame(now);
  return calls.glyphs.find(g => g[2] === '▼')?.[0];
}

test('il cursore segue il taglio, anche dopo un salto e con una stima FX più lunga', async t => {
  const ui = await mount(t, [5, 7]);
  assert.equal(cursorAt(ui, null), undefined);
  assert.equal(cursorAt(ui, 9.9), undefined);
  const start = cursorAt(ui, 10);
  const middle = cursorAt(ui, 12);
  assert.ok(middle > start);
  assert.equal(cursorAt(ui, 14), undefined);
  ui.click('Aggiungi RIVERBERO');
  const withTail = cursorAt(ui, 12);
  assert.ok(withTail > start && withTail < middle);
  assert.equal(cursorAt(ui, 14), undefined);
});

test('il cursore riparte al loop e sparisce tra fine file e ripetizione', async t => {
  const ui = await mount(t, [0, 8], {
    wave: async () => ({ durata_s: 6, db: btoa('ò'.repeat(600)), hop_s: 0.01 }),
  });
  store.set({ playing: true });
  const first = cursorAt(ui, 1);
  assert.ok(first > 0);
  assert.equal(cursorAt(ui, 6), undefined);
  assert.equal(cursorAt(ui, 9), first);
  assert.equal(cursorAt(ui, 16), undefined);
});
