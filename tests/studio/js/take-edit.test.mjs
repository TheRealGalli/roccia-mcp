import test from 'node:test';
import assert from 'node:assert/strict';
import { editTake } from '../../../src/roccia_music/studio/web/js/take-edit.js';
import { voiceTakes, setVoiceTake, availableSlots } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';

const a = { stem: 'parts/a.wav', parts: [{ from: 1, to: 5, length_bars: 2, gain_db: -1 }, { from: 6, to: 7 }] };
const b = { stem: 'parts/b.wav', parts: [{ from: 0, to: 4, length_bars: 4 }] };
const c = { stem: 'parts/c.wav', parts: [{ from: 4, to: 8 }] };
const d = { stem: 'parts/d.wav', parts: [{ from: 0, to: 8 }] };
const row = (arr, id) => arr.tracks.find(t => t.id === id);
const reload = value => JSON.parse(JSON.stringify(value));

function song() {
  return {
    bars: 8, bpm: 90, main: ['lead', 'kick'],
    meta: { title: 'Voce', studio: { da: 'v1' }, voice_mix: { changes: [
      { id: 'lead', before: -3, after: -5 }, { id: 'kick', before: 0, after: -2 },
    ] } },
    sidechain: [{ from: ['lead', 'kick'], to: ['bass'], db: -6 }],
    tracks: [
      { id: 'kick', bus: 'drums', sound: 'drum', parts: [] },
      { id: 'lead', bus: 'vocals', main: true, gain_db: -5, pan: .3, eq: [[120, -3, 1]], ...a },
    ],
  };
}

test('delete a take without disrupting the active one; removing the active take chooses its neighbour', () => {
  const song3 = setVoiceTake(setVoiceTake(song(), 'lead', null, b), 'lead', null, c);
  const snapshot = reload(song3);
  const removed = editTake(song3, 'lead', 1);
  assert.equal(removed.activeId, 'lead');
  assert.equal(row(removed.arr, 'lead').stem, c.stem);
  assert.deepEqual(voiceTakes(removed.arr, 'lead'), [a, c]);
  const active = editTake(song3, 'lead', 2);
  assert.equal(row(active.arr, 'lead').stem, b.stem);
  assert.deepEqual(voiceTakes(reload(active.arr), 'lead'), [a, b]);
  assert.deepEqual(active.arr.meta.studio, song3.meta.studio);
  assert.deepEqual(song3, snapshot);
});

test('remove the last take, including its row and stale main, sidechain and mixer references', () => {
  const original = setVoiceTake(song(), 'lead', 0);
  const { arr, activeId } = editTake(original, 'lead', 0);
  assert.equal(activeId, null);
  assert.equal(row(arr, 'lead'), undefined);
  assert.deepEqual(arr.main, ['kick']);
  assert.deepEqual(arr.sidechain[0].from, ['kick']);
  assert.deepEqual(arr.meta.voice_mix.changes.map(m => m.id), ['kick']);
  assert.equal(arr.meta.voice_takes.lead, undefined);
  assert.deepEqual(voiceTakes(original, 'lead'), [a]);
});

test('move a take with timing edits onto a populated lane, keeping its mix and both histories', () => {
  const source = setVoiceTake(song(), 'lead', null, b);
  source.tracks.push({ id: 'back', bus: 'voce', pan: -.2, gain_db: -8, eq: [[390, 2, 1]], ...c });
  const original = reload(setVoiceTake(source, 'back', null, d));
  row(original, 'lead').parts[0].from = 1;
  const snapshot = reload(original);
  const { arr, activeId } = editTake(original, 'lead', 1, 'back');
  assert.equal(activeId, 'back');
  const aligned = { stem: b.stem, parts: [{ from: 1, to: 4, length_bars: 4 }] };
  assert.deepEqual(row(arr, 'back'), { ...row(original, 'back'), ...aligned });
  assert.deepEqual(voiceTakes(reload(arr), 'back'), [c, d, aligned]);
  assert.deepEqual(voiceTakes(arr, 'lead'), [a]);
  assert.deepEqual(original, snapshot);
  const last = editTake(arr, 'lead', 0, 'back');
  assert.equal(row(last.arr, 'lead'), undefined);
  assert.deepEqual(voiceTakes(last.arr, 'back'), [c, d, aligned, a]);
  assert.equal(last.activeId, 'back');
});

test('move an inactive take to an empty slot, preserving timing and independent mix settings', () => {
  const original = setVoiceTake(song(), 'lead', null, b);
  original.meta.voice_takes['voce-2'] = [a,d];
  const { arr, activeId } = editTake(original, 'lead', 0, null, 2);
  assert.equal(activeId, 'voce-2');
  assert.deepEqual(voiceTakes(arr, 'lead'), [b]);
  assert.deepEqual(voiceTakes(arr, 'voce-2'), [a]);
  assert.equal(row(arr, 'voce-2').main, undefined);
  assert.equal(row(arr, 'voce-2').gain_db, -5);
  assert.deepEqual(row(arr, 'voce-2').eq, row(arr, 'lead').eq);
  assert.notEqual(row(arr, 'voce-2').eq, row(arr, 'lead').eq);
  assert.deepEqual(arr.meta.voice_mix.changes.at(-1), { id:'voce-2', before:-3, after:-5 });
  assert.deepEqual(availableSlots(buildModel(arr)), []);
});

test('a sole take moves to either blank lane with its routing, with no dangling or duplicate row', () => {
  const original = setVoiceTake(song(), 'lead', 0);
  const { arr, activeId } = editTake(original, 'lead', 0, null, 2);
  assert.equal(activeId, 'voce-2');
  assert.equal(arr.tracks.length, 2);
  assert.equal(arr.meta.voice_takes.lead, undefined);
  assert.deepEqual(arr.main, ['voce-2','kick']);
  assert.deepEqual(arr.sidechain[0].from, ['voce-2','kick']);
  assert.equal(arr.meta.voice_mix.changes[0].id, 'voce-2');
  assert.deepEqual(availableSlots(buildModel(arr)), [1]);
  const back = editTake(arr, 'voce-2', 0, null, 1);
  assert.equal(back.activeId, 'voce');
  assert.deepEqual(availableSlots(buildModel(back.arr)), [2]);
  assert.deepEqual(voiceTakes(reload(back.arr), 'voce'), [a]);
  assert.deepEqual(row(original, 'lead'), row(song(), 'lead'));
});

test('bad destinations, duplicates and incompatible parts fail without changing the source', () => {
  const original = song();
  original.tracks.push({ id: 'back', bus: 'voce', ...a });
  const snapshot = reload(original);
  assert.throws(() => editTake(original, 'lead', 0, 'back'), /già presente/);
  assert.throws(() => editTake(original, 'lead', 0, 'lead'), /altra/);
  assert.throws(() => editTake(original, 'lead', 0, 'kick'), /disponibile/);
  assert.throws(() => editTake(original, 'lead', 0, null, 2), /disponibile/);
  assert.throws(() => editTake(song(), 'lead', 0, null, 1), /disponibile/);
  assert.throws(() => editTake(original, 'lead', -1), /disponibile/);
  const short = setVoiceTake(song(), 'lead', null, b);
  short.bars = 4;
  assert.throws(() => editTake(short, 'lead', 0, null, 2), /durata/);
  assert.deepEqual(original, snapshot);
});

test('the EQ handles stay with a vocal lane when switching or splitting takes', () => {
  const arr = song();
  arr.meta.roccia_vertices = { lead: { ref: a.stem, points: { 3: {x:.2,y:.5} }, filters:[[120,-3,1]] } };
  const changed = setVoiceTake(arr, 'lead', null, b);
  assert.equal(changed.meta.roccia_vertices.lead.ref,b.stem);
  const split = editTake(changed,'lead',1,null,2).arr;
  assert.deepEqual(split.meta.roccia_vertices.lead,arr.meta.roccia_vertices.lead);
  assert.deepEqual(split.meta.roccia_vertices['voce-2'],changed.meta.roccia_vertices.lead);
  const moved = editTake(arr,'lead',0,null,2).arr;
  assert.equal(moved.meta.roccia_vertices.lead,undefined);
  assert.equal(moved.meta.roccia_vertices['voce-2'].ref,a.stem);
});
