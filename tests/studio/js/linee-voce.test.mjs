import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareVoice, voiceBar, voiceTakes, setVoiceTake, initVoiceRows } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { installDom } from './dom-stub.mjs';
import store from '../../../src/roccia_music/studio/web/js/store.js';
import { telaLayout } from '../../../src/roccia_music/studio/web/js/vista-geo.js';

function song(...ids) {
  const tracks = ids.map(id => ({ id, kind: 'stem', bus: 'voce' }));
  return { tracks, byId: new Map(tracks.map(t => [t.id, t])), barS: 2, bars: 16, end: { bar: 12 } };
}

test('voice rows start at the cursor or the selection, with a hard stop at the song end', () => {
  const state = { model: song(), voiceDrafts: [], selection: { scope: 'riga', bars: [0, 16] } };
  const draft = prepareVoice(state, 11);
  assert.deepEqual(draft, { slot: 1, from: 5 });
  state.voiceDrafts.push(draft);
  state.selection.scope = 'zona';
  const next = prepareVoice(state, 11);
  assert.deepEqual(next, { slot: 2, from: 0 });
  state.voiceDrafts.push(next);
  assert.equal(prepareVoice(state, 11), null);
  assert.equal(voiceBar(state.model, 14), 11);
  assert.equal(voiceBar(state.model, -1), 0);
});

test('recording the second voice first keeps the rows in place and leaves only slot one available', () => {
  const model = song('voce-2');
  const draft = prepareVoice({ model, voiceDrafts: [], selection: { scope: 'riga', tracks: ['voce-2'], bars: [3, 5] } }, 20);
  assert.deepEqual(draft, { slot: 1, from: 3 });
  const a = telaLayout(model, 1100, 780, [0], { voiceDrafts: [draft] });
  const both = song('voce-2', 'voce');
  const b = telaLayout(both, 1100, 780, [0, 1]);
  assert.equal(a.rows[0].y, b.rows[1].y);
  assert.equal(a.drafts[0].y, b.rows[0].y);
  assert.equal(prepareVoice({ model: both, voiceDrafts: [] }, 20), null);
});

test('reading input names needs no stream unless explicitly requested, then closes it even on error', async () => {
  const { listInputs } = await import('../../../src/roccia_music/studio/web/js/ingressi.js');
  const input = { kind: 'audioinput', deviceId: 'interface', label: 'Interface' };
  let requests = 0, stops = 0;
  const media = {
    enumerateDevices: async () => [{ kind: 'audiooutput', deviceId: 'headphones' }, input, { kind: 'audioinput', deviceId: 'default' }],
    getUserMedia: async () => {
      requests++;
      return { getTracks: () => [{ stop: () => stops++ }] };
    },
  };
  assert.deepEqual(await listInputs(media), [input]);
  assert.equal(requests, 0);
  assert.deepEqual(await listInputs(media, true), [input]);
  assert.equal(stops, 1);
  media.enumerateDevices = async () => { throw new Error('device unplugged'); };
  await assert.rejects(listInputs(media, true));
  assert.equal(stops, 2);
});

test('alternative takes preserve exact timing, shared mix and other metadata through a save', () => {
  const first = { stem: 'parts/a.wav', parts: [{ from: 1, to: 5, length_bars: 2, gain_db: -2 }, { from: 6, to: 8 }] };
  const second = { stem: 'parts/b.wav', parts: [{ from: 1, to: 3 }] };
  const third = { stem: 'parts/c.wav', parts: [{ from: 1, to: 6 }] };
  const arr = { bars: 8, meta: { title: 'xyz', studio: { da: 'v1' } }, tracks: [{ id: 'lead', bus: 'voce', ...first }] };
  const two = setVoiceTake(arr, 'lead', null, second);
  const saved = JSON.parse(JSON.stringify(two));
  saved.tracks[0].parts[0].from = 2;
  saved.tracks[0].gain_db = -4;
  const back = setVoiceTake(saved, 'lead', 0);
  const three = setVoiceTake(back, 'lead', null, third);
  assert.deepEqual(voiceTakes(three, 'lead'), [first, { ...second, parts: [{ from: 2, to: 3 }] }, third]);
  assert.equal(three.meta.title, 'xyz');
  assert.equal(three.tracks[0].gain_db, -4);
  assert.deepEqual(voiceTakes(arr, 'lead'), [first]);
  assert.deepEqual(voiceTakes(two, 'lead'), [first, second]);
  assert.throws(() => setVoiceTake({ ...three, bars: 6 }, 'lead', 0), /durata/);
  const reused = { ...three, tracks: [{ ...three.tracks[0], stem: 'parts/new.wav' }] };
  assert.deepEqual(voiceTakes(reused, 'lead').map(t => t.stem), ['parts/new.wav']);
});

function voiceControls(t, rows) {
  const dom = installDom({ url: 'file:///studio.html' });
  t.after(() => { dom.stop(); store._reset(); });
  document.elementFromPoint = () => dom.els.tela;
  const create = document.createElement;
  document.createElement = tag => Object.assign(create(tag), { setAttribute(key, value) { this[key] = value; } });
  const arr = { bars: 4, bpm: 120, tracks: [{ id: 'lead', bus: 'voce', stem: 'parts/a.wav', parts: [{ from: 0, to: 3 }] }] };
  if (rows.some(row => row.trackId === 'voce-2')) {
    arr.tracks.push({ id: 'voce-2', bus: 'voce', stem: 'parts/dub.wav', parts: [{ from: 0, to: 3 }] });
  }
  store.set({ model: buildModel(setVoiceTake(arr, 'lead', null, { stem: 'parts/b.wav', parts: [{ from: 0, to: 4 }] })) });
  const calls = [];
  initVoiceRows(store, {
    chooseVoiceTake: (...args) => calls.push(args), voice: (...args) => calls.push(args),
    moveVoiceTake: (...args) => calls.push(['move', ...args]), deleteVoiceTake: (...args) => calls.push(['delete', ...args]),
  });
  store.emit('voiceRows', rows);
  return { calls, rows: document.body.children.at(-1).children };
}

test('existing voice controls choose a previous take and start another on the same row', t => {
  const { rows, calls } = voiceControls(t, [{ trackId: 'lead', slot: 1, x: 120, y: 430, h: 82 }]);
  const [move, choice, , add, input] = rows[0].children;
  assert.equal(choice.disabled, false);
  assert.equal(choice.children[1].selected, true);
  assert.equal(choice.children[1].textContent, 'Voce 1 · T2');
  assert.match(input.textContent, /^IN/);
  assert.match(move['aria-label'], /trascina sul cestino/);
  move.dispatch('keydown', { key:'ArrowDown',altKey:true });
  choice.selectedIndex = 0;
  choice.onchange();
  add.dispatch('click');
  assert.deepEqual(calls, [['move', 'lead', 1], ['lead', 0], [1, 'lead']]);
});

const leadRow = { slot: 1, x: 102, y: 430, h: 60, labelH: 22, trackId: 'lead' };
const otherRow = { slot: 2, x: 102, y: 512, h: 60, labelH: 22, trackId: 'voce-2' };

test('compact voice controls act on the active take and ignore stale or recording rows', t => {
  const { rows: [first, second], calls } = voiceControls(t, [leadRow, otherRow]);
  const [move, choice, tray] = first.children;
  assert.equal(first.style.width, '98px');
  assert.equal(choice.children[1].textContent, 'Take 2/2');
  assert.equal(second.children[1].hidden,true);
  assert.ok(tray.hidden);
  document.elementFromPoint=()=>tray.querySelector('.take-delete');
  pointer(move,'pointerdown',410);
  pointer(move,'pointermove',430);
  assert.equal(tray.hidden,false);
  assert.deepEqual(calls,[]);
  pointer(move,'pointerup',430);
  assert.equal(tray.hidden,true);
  second.children[0].dispatch('keydown',{key:'ArrowUp',altKey:true});
  store.set({ voiceRec: {} });
  move.dispatch('keydown',{key:'Delete'});
  store.set({ voiceRec: null, model: song('lead') });
  move.dispatch('keydown',{key:'Delete'});
  assert.deepEqual(calls, [['delete', 'lead', 1], ['move', 'voce-2', 0]]);
});

function pointer(handle, type, y, id = 1) {
  handle.dispatch(type, { type, pointerId: id, button: 0, clientX: 85, clientY: y });
}

test('dragging a take to the other lane header moves once and suppresses its follow-up click', t => {
  const { rows: [first, second], calls } = voiceControls(t, [leadRow, otherRow]);
  const move = first.children[0];
  pointer(move, 'pointerdown', 410);
  pointer(move, 'pointermove', 470);
  assert.ok(second.classList.contains('take-target'));
  pointer(move, 'pointerup', 470, 2);
  assert.deepEqual(calls, []);
  pointer(move, 'pointerup', 470);
  assert.ok(!second.classList.contains('take-target'));
  move.dispatch('click', { detail: 1 });
  assert.deepEqual(calls, [['move', 'lead', 1]]);
});

test('only an intentional drop moves a take onto a draft line', t => {
  const draft = { slot: 2, x: 102, y: 501, h: 82 };
  const { rows: [second, first], calls } = voiceControls(t, [draft, leadRow]);
  const move = first.children[0];
  for (const type of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    pointer(move, 'pointerdown', 410);
    pointer(move, 'pointermove', 500);
    assert.ok(second.classList.contains('take-target'));
    pointer(move, type, type === 'pointerup' ? 350 : 500);
    assert.ok(!second.classList.contains('take-target'));
    move.dispatch('click', { detail: 1 });
  }
  assert.deepEqual(calls, []);
  pointer(move, 'pointerdown', 410);
  pointer(move, 'pointerup', 500);
  assert.deepEqual(calls, [['move', 'lead', 1]]);
});
