import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { initMacros } from '../../../src/roccia_music/studio/web/js/macros.js';

function setup(t, family, bake = true, soundInfo) {
  const dom = installDom();
  const panel = dom.els.pannello;
  const calls = [];
  const original = { scope: 'colpo', tracks: ['uno'], hits: [{ track: 'uno', bar: 0, step: 0 }] };
  const tracks = ['uno', 'due', 'tre'].map(id => ({ id, sound: id, parts: [{ hits: [[0, 0, 1]] }] }));
  const sounds = {
    uno: { file: 'pack:core/perc/' + family + '/a', role: family === 'shaker' ? 'perc' : family },
    due: { file: 'pack:core/perc/' + family + '/b' },
    tre: { file: 'pack:core/perc/timbale/c', role: 'perc' },
  };
  const state = { model: buildModel({ bars: 4, bpm: 120, tracks, sounds }), selection: original, caps: { scolpisci: bake } };
  const store = { state, services: { api: { soundInfo, sculpt() {} }, actions: {
    select(sel) { state.selection = sel; macros.refresh(); },
  } } };
  const macros = initMacros({ store, panel, trackId: 'uno',
    quickValues: () => ({ coda: 1, altezza: 0, spazio: 0.5, pan: 0, gain_db: 0, sporco: 0, attacco: 0, luce: 1 }),
    onTool: key => calls.push(['tool', key]),
    quickControl: (...args) => calls.push(args),
    pending: () => true, onConfirm: () => calls.push('apply'), onCancel: () => calls.push('cancel'),
  });
  const root = panel.firstElementChild;
  const sliders = root.querySelector('.sc-sliders');
  const click = selector => root.dispatch('click', { type: 'click', target: root.querySelector(selector) });
  t.after(() => { macros.stop(); dom.stop(); });
  return { calls, original, state, root, sliders, click, macros };
}

test('shakers: keep the original hit selection and exclude other percussion from the family', t => {
  const { root, state, sliders, click, original } = setup(t, 'shaker');
  assert.match(root.querySelector('[data-scope="family"]').textContent, /Tutti gli shaker · 2/);
  assert.match(sliders.innerHTML, /name="pan"/);
  assert.equal(sliders.querySelector('[data-value="spazio"]').textContent, '30 %');
  click('[data-scope="row"]');
  assert.deepEqual(state.selection.tracks, ['uno']);
  assert.equal(state.selection.hits, null);
  click('[data-scope="family"]');
  assert.deepEqual(state.selection.tracks, ['uno', 'due']);
  assert.equal(state.selection.scope, 'riga');
  click('[data-scope="sel"]');
  assert.deepEqual(state.selection, original);
});

test('kick: release only ends a gesture, explicit actions keep or cancel, mixed files exclude baking', t => {
  const { root, sliders, calls, click } = setup(t, 'kick');
  const target = sliders.querySelector('[name="sporco"]');
  root.dispatch('pointermove', { type: 'pointermove', target });
  assert.deepEqual(calls, []);
  target.value = '0.5';
  for (const type of ['input', 'change']) root.dispatch(type, { type, target });
  assert.deepEqual(calls, [['sporco', 0.5, false], ['sporco', 0.5, true]]);
  assert.match(root.innerHTML, /Tieni/i);
  click('[data-action="apply"]');
  click('[data-action="cancel"]');
  assert.deepEqual(calls, [['sporco', 0.5, false], ['sporco', 0.5, true], 'apply', 'cancel']);
  click('[data-scope="family"]');
  assert.doesNotMatch(sliders.innerHTML, /name="(sporco|attacco|altezza)"/);
  assert.match(sliders.innerHTML, /name="coda" min="0.05" max="1"/);
});

test('offline: no bake controls or stretch without sculpt support', t => {
  const { sliders } = setup(t, 'snare', false);
  assert.doesNotMatch(sliders.innerHTML, /name="(attacco|altezza)"/);
  assert.match(sliders.innerHTML, /name="coda" min="0.05" max="1"/);
});

test('Scolpisci: the mounted panel cancels a preview before exiting and cleans up navigation', async t => {
  const { default: view } = await import('../../../src/roccia_music/studio/web/js/scolpisci.js');
  const { store } = await import('../../../src/roccia_music/studio/web/js/store.js');
  const dom = installDom();
  const panel = dom.els.pannello;
  const parent = new dom.El();
  const views = [];
  store._reset();
  store.set({
    model: buildModel({ bars: 2, bpm: 120, sounds: { k: { file: 'parts/kick.wav' } },
      tracks: [{ id: 'kick', sound: 'k', parts: [{ hits: [[0, 0, 1]] }] }] }),
    caps: { scolpisci: true }, selection: { scope: 'riga', tracks: ['kick'] },
  });
  store.services.audio = { sample: async () => ({ numberOfChannels: 1, getChannelData: () => new Float32Array(512) }) };
  store.services.api = { sculpt() {} };
  store.services.actions = { openView: id => views.push(id) };
  t.after(() => { store._reset(); dom.stop(); });
  view.mount({ G: { w: 1280, h: 800 }, canvas: { parentNode: parent }, panel, opts: {} });
  await new Promise(resolve => setImmediate(resolve));
  const root = panel.firstElementChild;
  const target = root.querySelector('.sc-sliders').querySelector('[name="sporco"]');
  assert.equal(target.disabled, false);
  assert.deepEqual(parent.firstElementChild.children.map(b => b.textContent), ['← Tela', 'Mix', 'Frequenze']);
  target.value = '0.55';
  root.dispatch('change', { type: 'change', target });
  await Promise.resolve();
  assert.equal(root.querySelector('.sc-apply').hidden, false);
  root.dispatch('keydown', { type: 'keydown', key: 'Escape', target });
  await Promise.resolve();
  assert.equal(root.querySelector('.sc-apply').hidden, true);
  assert.deepEqual(views, []);
  view.key({ key: 'Escape' });
  assert.deepEqual(views, ['tela']);
  view.unmount();
  assert.equal(panel.children.length, 0);
  assert.equal(parent.children.length, 0);
});

test('four dot figures, one active tool, keyboard toggle and compatible second bank', t => {
  const { root, sliders, calls, click, macros } = setup(t, 'kick');
  assert.equal(sliders.innerHTML.match(/<svg /g).length, 4);
  const target = sliders.querySelector('[data-tool="sporco"]');
  const figure = sliders.querySelector('[data-cloud="sporco"]');
  assert.match(figure.innerHTML, /<path d="M/);
  root.dispatch('click', { type: 'click', target });
  assert.equal(target.classList.contains('sc-chosen'), true);
  root.dispatch('click', { type: 'click', target });
  assert.equal(target.classList.contains('sc-chosen'), false);
  root.dispatch('keydown', { type: 'keydown', key: ' ', target: sliders.querySelector('[name="sporco"]') });
  assert.equal(macros.clearTool(), true);
  assert.equal(macros.clearTool(), false);
  assert.deepEqual(calls, [['tool', 'sporco'], ['tool', null], ['tool', 'sporco'], ['tool', null]]);
  click('.sc-more');
  for (const key of ['gain_db', 'luce', 'pan', 'spazio']) assert.ok(sliders.innerHTML.includes('name="' + key + '"'));
  click('.sc-more');
  assert.match(sliders.innerHTML, /name="sporco"/);
});

test('pan uses horizontal movement, coda vertical. A drag never toggles the cloud tool', t => {
  const { root, sliders, calls } = setup(t, 'shaker');
  function drag(name, dx, dy) {
    const target = sliders.querySelector('[data-tool="' + name + '"]');
    const svg = sliders.querySelector('[data-cloud="' + name + '"]');
    const start = svg.innerHTML;
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
      const first = type === 'pointerdown';
      root.dispatch(type, { type, target, pointerId: 3, button: 0, clientX: first ? 0 : dx, clientY: first ? 0 : dy });
    }
    assert.notEqual(start, svg.innerHTML);
  }
  drag('pan', 30, -10);
  drag('coda', 1, 150);
  assert.deepEqual(calls, [['pan', 0.4, false], ['pan', 0.4, true], ['coda', 0.05, false], ['coda', 0.05, true]]);
});

test('macro keyboard: arrows preview, Enter keeps once and Escape cancels', t => {
  const { root, sliders, calls } = setup(t, 'kick');
  const target = sliders.querySelector('[name="sporco"]');
  target.value = '0';
  const press = (key, repeat = false) => root.dispatch('keydown', { type: 'keydown', key, target, repeat });
  press('ArrowUp');
  assert.deepEqual(calls, [['sporco', 0.04, true]]);
  press('Enter');
  press('Enter', true);
  assert.equal(calls.filter(c => c === 'apply').length, 1);
  press('Escape');
  assert.equal(calls.at(-1), 'cancel');
});

test('mounted controls: Tieni keeps two changes in one edit, Escape discards the next preview', async t => {
  const { default: view, quickControl } = await import('../../../src/roccia_music/studio/web/js/scolpisci.js');
  const { store } = await import('../../../src/roccia_music/studio/web/js/store.js');
  const dom = installDom();
  const panel = dom.els.pannello;
  const edits = [];
  store._reset();
  const model = buildModel({ bars: 2, bpm: 120, sounds: { k: { file: 'parts/kick.wav', role: 'kick' } },
    tracks: [{ id: 'kick', sound: 'k', parts: [{ hits: [[0, 0, 1]] }] }] });
  store.set({ model, selection: { scope: 'riga', tracks: ['kick'] } });
  store.services.audio = { sample: async () => ({ numberOfChannels: 1, duration: 0.5, sampleRate: 48000,
    getChannelData: () => new Float32Array(24000) }) };
  store.services.actions = {
    apply(label, fn) {
      edits.push(label);
      store.set({ model: buildModel(fn(structuredClone(store.state.model.arr))) });
    },
  };
  t.after(() => { view.unmount(); store._reset(); dom.stop(); });
  view.mount({ G: { w: 1280, h: 800 }, canvas: new dom.El(), panel, opts: {} });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  const root = panel.firstElementChild;
  const apply = root.querySelector('[data-action="apply"]');
  const actions = root.querySelector('.sc-apply');
  quickControl('gain_db', -4, true);
  quickControl('pan', 0.25, true);
  await flush();
  assert.equal(actions.hidden, false);
  assert.deepEqual(edits, []);
  assert.equal(store.state.model, model);
  root.dispatch('click', { type: 'click', target: apply });
  await flush();
  assert.equal(edits.length, 1);
  assert.equal(actions.hidden, true);
  const kept = store.state.model.arr.tracks[0];
  assert.equal(kept.gain_db, -4);
  assert.equal(kept.pan, 0.25);
  quickControl('gain_db', -9, true);
  await flush();
  assert.equal(actions.hidden, false);
  root.dispatch('keydown', { type: 'keydown', key: 'Escape', target: apply });
  await flush();
  assert.equal(actions.hidden, true);
  assert.equal(edits.length, 1);
  assert.equal(store.state.model.arr.tracks[0].gain_db, -4);
});

test('a recategorized upload uses its current controls and no longer joins the original family', t => {
  const { root, macros } = setup(t, 'kick', true, ref => ref.endsWith('/a')
    ? { role:'vocal', category:'vocal', upload:true } : null);
  macros.refresh();
  const family = root.querySelector('[data-scope="family"]');
  assert.match(family.textContent, /Tutte le voci · 1/);
  assert.equal(family.hidden, true);
});
