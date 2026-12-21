import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { initMixer } from '../../../src/roccia_music/studio/web/js/mixer.js';

function setup(t) {
  const dom = installDom();
  const root = new dom.El();
  const arr = {
    bars: 8, bpm: 120, master: { console: false, glue: { ratio: 2 } },
    tracks: [
      { id: 'lead', bus: 'vocals', stem: 'take.wav', gain_db: -4, pan: 0.1, parts: [{ from: 0, to: 8 }],
        automation: [{ type: 'volume', points: [[0, -3]] }, { type: 'hp', points: [[0, 100], [8, 320]] }] },
      { id: 'pad', bus: 'music', stem: 'pad.wav', parts: [] },
    ],
  };
  const state = { model: buildModel(arr), selection: { scope: 'riga', tracks: ['lead'] }, view: 'tela' };
  const live = [], history = [];
  const store = { state, services: {
    audio: { setLive: (...args) => live.push(args) },
    actions: { apply(label, fn) {
      history.push(state.model.arr);
      state.model = buildModel(fn(state.model.arr));
    } },
  } };
  const mixer = initMixer({ root, store });
  t.after(() => { mixer.stop(); dom.stop(); });
  function send(key, value, type = 'input') {
    const target = root.querySelector(`[name="${key}"]`);
    target.value = String(value);
    root.dispatch(type, { type, target });
  }
  return { root, state, live, history, send, mixer, arr };
}

test('mixer: live drag, one undo step, selected track only, preview cleared on exit', t => {
  const { root, state, live, history, send, mixer, arr } = setup(t);
  assert.equal(root.querySelector('details').open, true);
  send('gain_db', -5);
  send('gain_db', -6);
  assert.equal(history.length, 0);
  assert.deepEqual(live.at(-1), ['lead', { gain_db: -6 }]);
  send('gain_db', -6, 'change');
  assert.deepEqual(live.at(-1), ['lead', null]);
  assert.equal(history.length, 1);
  assert.equal(arr.tracks[0].gain_db, -4);
  assert.equal(state.model.tracks[0].gain_db, -6);
  assert.deepEqual(state.model.arr.tracks[1], arr.tracks[1]);
  send('pan', 0.8);
  state.view = 'costellazione';
  mixer.refresh();
  assert.equal(root.hidden, true);
  assert.deepEqual(live.slice(-2), [['lead', { pan: 0.8 }], ['lead', null]]);
  state.view = 'tela';
  state.selection.tracks = ['pad'];
  mixer.refresh();
  assert.equal(root.hidden, false);
  assert.equal(root.querySelector('details').open, false);
  state.selection.tracks = ['lead', 'pad'];
  mixer.refresh();
  assert.equal(root.hidden, true);
  assert.equal(history.length, 1);
});

test('mixer: preset warns about curves, preserves volume automation and stem, filter can be removed', t => {
  const { root, state, live, history, send, arr } = setup(t);
  assert.equal(root.querySelector('.mx-notice').hidden, false);
  assert.match(root.querySelector('.mx-notice').textContent, /Passa-alto/);
  root.dispatch('click', { type: 'click', target: root.querySelector('button') });
  assert.equal(history.length, 1);
  const tr = state.model.arr.tracks[0];
  assert.deepEqual(tr, { ...arr.tracks[0], automation: [
    arr.tracks[0].automation[0], { type: 'hp', points: [[0, 80], [8, 80]] },
    { type: 'lp', points: [[0, 16000], [8, 16000]] }, { type: 'reverb', points: [[0, 0.08]] },
  ] });
  assert.equal(root.querySelector('.mx-notice').hidden, true);
  send('hp', 0);
  assert.deepEqual(live.at(-1), ['lead', { hp: 0 }]);
  send('hp', 0, 'change');
  assert.equal(state.model.tracks[0].automation.some(a => a.type === 'hp'), false);
});

test('mixer: master values are render-only and preserve the existing chain', t => {
  const { state, live, history, send, arr } = setup(t);
  send('lufs', -14);
  send('lufs', -14, 'change');
  send('ceiling_db', -1.5);
  send('ceiling_db', -1.5, 'change');
  assert.equal(history.length, 2);
  assert.deepEqual(live, []);
  assert.deepEqual(state.model.arr.master, { ...arr.master, lufs: -14, ceiling_db: -1.5 });
  assert.deepEqual(state.model.arr.tracks, arr.tracks);
});

function voiceSetup(t, count = 2) {
  const fixture = setup(t);
  const { state, mixer, arr } = fixture;
  const voices = Array.from({ length: count - 1 }, (_, i) => ({
    id: 'voce-' + (i + 2), bus: 'voce', stem: 'take-' + i + '.wav',
    gain_db: -9 + i, pan: -.2, parts: [{ from: 2, to: 4 }],
  }));
  state.model = buildModel({ ...arr, tracks: [...arr.tracks, ...voices] });
  mixer.refresh();
  return fixture;
}

test('two voice stems share one live mixer and one relative volume edit', t => {
  const { root, state, live, history, send, mixer } = voiceSetup(t);
  const before = state.model.arr;
  assert.equal(root.querySelector('summary').textContent, 'Mixer voci · 2');
  assert.equal(root.querySelector('.mx-master').textContent, 'Master brano');
  assert.equal(root.querySelector('[data-value="pan"]').textContent, 'Diversi');
  send('gain_db', -6);
  assert.deepEqual(live, [['lead', { gain_db: -6 }], ['voce-2', { gain_db: -11 }]]);
  send('gain_db', -6, 'change');
  assert.deepEqual(live.slice(-2), [['lead', null], ['voce-2', null]]);
  assert.deepEqual(history, [before]);
  assert.deepEqual(state.model.arr.tracks, [
    { ...before.tracks[0], gain_db: -6 }, before.tracks[1], { ...before.tracks[2], gain_db: -11 },
  ]);
  state.selection.tracks = ['voce-2'];
  mixer.refresh();
  send('gain_db', 12);
  assert.deepEqual(live.slice(-2), [['voce-2', { gain_db: 7 }], ['lead', { gain_db: 12 }]]);
  state.selection.tracks = ['pad', 'lead'];
  mixer.refresh();
  assert.equal(root.hidden, true);
  assert.deepEqual(live.slice(-2), [['voce-2', null], ['lead', null]]);
});

test('one vocal preset edit preserves levels, pan and other tracks, master remains global', t => {
  const { root, state, history, send, mixer, live } = voiceSetup(t);
  state.selection.tracks = ['voce-2', 'lead'];
  mixer.refresh();
  assert.match(root.querySelector('.mx-notice').textContent, /Passa-alto/);
  const before = state.model.arr.tracks;
  root.dispatch('click', { type: 'click', target: root.querySelector('button') });
  root.dispatch('click', { type: 'click', target: root.querySelector('button') });
  assert.equal(history.length, 1);
  for (const i of [0, 2]) {
    const { automation, ...other } = state.model.arr.tracks[i];
    assert.deepEqual(automation.slice(-3).map(a => a.type), ['hp','lp','reverb']);
    const { automation: original, ...initial } = before[i];
    assert.deepEqual(other, initial);
  }
  assert.deepEqual(state.model.arr.tracks[1], before[1]);
  const tracks = state.model.arr.tracks;
  send('lufs', -15);
  send('lufs', -15, 'change');
  assert.deepEqual(live, []);
  assert.equal(history.length, 2);
  assert.equal(state.model.arr.master.lufs, -15);
  assert.deepEqual(state.model.arr.tracks, tracks);
});

test('three imported voices need explicit selection and never include other buses', t => {
  const { state, live, history, send, mixer } = voiceSetup(t, 3);
  send('pan', .5);
  assert.deepEqual(live, [['lead', { pan: .5 }]]);
  state.selection.tracks = ['voce-2', 'voce-3'];
  mixer.refresh();
  send('pan', -.4);
  assert.deepEqual(live.slice(-2), [['voce-2', { pan: -.4 }], ['voce-3', { pan: -.4 }]]);
  send('pan', -.4, 'change');
  assert.equal(history.length, 1);
  assert.deepEqual(state.model.tracks.map(t => t.pan), [.1, 0, -.4, -.4]);
});
