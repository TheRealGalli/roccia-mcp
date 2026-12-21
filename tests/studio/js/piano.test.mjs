import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { openPiano, pianoTarget, pianoStart, writeMelody } from '../../../src/roccia_music/studio/web/js/piano.js';

const arr = { bpm: 120, bars: 2, sounds: { a: { file: 'parts/a.wav', root_midi: 60 } },
  tracks: [{ id: 'melodia', bus: 'music', sound: 'a', parts: [{ hits: [[0, 0, 1, 60]] }] }] };

test('Piano starts at a cell, a bar range, or the beginning and preserves all previous parts', () => {
  const t = buildModel(arr).tracks[0];
  assert.equal(pianoTarget(t), t);
  assert.equal(pianoStart({}), 0);
  assert.equal(pianoStart({ bars: [1, 2] }), 16);
  const start = pianoStart({ bars: [0, 2], cell: { bar: 0, step: 15 } });
  const result = writeMelody(arr, t, start, [65, null, 66]);
  assert.equal(arr.tracks[0].parts.length, 1);
  assert.deepEqual(result.tracks[0].parts, [...arr.tracks[0].parts, { hits: [[0, 15, 0.78, 65], [1, 1, 0.78, 66]] }]);
  assert.throws(() => writeMelody(arr, t, 31, [60, 61]));
  assert.throws(() => writeMelody(arr, t, 0, [null]));
  assert.throws(() => writeMelody(arr, t, 0, [128]));
});

test('A pitched drum, stem or no selection creates a separate starter synth with a unique id', () => {
  for (const track of [{ ...buildModel(arr).tracks[0], bus: 'drums' }, { kind: 'stem' }, null]) {
    const result = writeMelody(arr, pianoTarget(track), 0, [60]);
    const added = buildModel(result).tracks[1];
    assert.deepEqual(result.tracks[0], arr.tracks[0]);
    assert.notEqual(added.id, 'melodia');
    assert.equal(added.root_midi, 66.01);
    assert.equal(added.ref, 'starter:synth/misc/beat-oneshots-scr-a');
    assert.equal(added.events[0].note, 60);
  }
});

test('Piano previews white, black and MIDI keys, restores MIDI and commits only once', async () => {
  const { El } = installDom();
  document.querySelector = () => null;
  Object.assign(El.prototype, {
    append: El.prototype.appendChild, replaceChildren() { this.children = []; },
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); },
    setAttribute() {}, animate() {},
  });
  const previews = [], edits = [], selected = [];
  const original = () => {};
  const midi = { init() {}, noteOn: original, available: true, inputs: [{ attivo: true }] };
  const services = { midi, audio: { preview(_, { note } = {}) { previews.push(note); } },
    actions: { apply(_, fn) { edits.push(fn(arr)); return buildModel(edits[0]); }, select(s) { selected.push(s); } } };
  const state = { model: buildModel(arr), selection: { tracks: ['melodia'] } };
  openPiano({ services, state });
  const dialog = document.body.firstElementChild;
  const keys = dialog.querySelector('.piano-keys').children;
  assert.equal(keys.filter(k => k.className === 'black').length, 5);
  keys[0].onclick();
  keys[1].onclick();
  dialog.querySelector('[data-rest]').onclick();
  await dialog.querySelector('[data-midi]').onclick();
  midi.noteOn(68);
  assert.deepEqual(previews, [60, 61, null, 68]);
  assert.equal(edits.length, 0);
  dialog.querySelector('[data-save]').onclick();
  assert.equal(midi.noteOn, original);
  assert.equal(edits.length, 1);
  assert.equal(selected[0].scope, 'zona');
  assert.deepEqual(selected[0].bars, [0, 1]);
  assert.deepEqual(selected[0].hits.map(h => h.step), [0, 1, 3]);
  assert.deepEqual(edits[0].tracks[0].parts[1].hits, [[0, 0, 0.78, 60], [0, 1, 0.78, 61], [0, 3, 0.78, 68]]);
});
