import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { createMidi } from '../../../src/roccia_music/studio/web/js/midi.js';

const dom = installDom();
globalThis.__ROCCIA_NO_BOOT__ = true;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: globalThis.sessionStorage });
const { actions, shutdown } = await import('../../../src/roccia_music/studio/web/js/app.js');
const arr = { bpm: 120, bars: 2, sounds: { s: { file: 'piano.wav', root_midi: 60 } },
  tracks: [{ id: 'piano', sound: 's', parts: [] }] };

function session(t) {
  store._reset();
  t.after(() => { shutdown(); dom.stop(); store._reset(); });
  const project = { p: 'first', versioni: [{ nome: 'v1', file: 'one' }, { nome: 'v2', file: 'two' }] };
  store.set({ project, version: 'v1', model: buildModel(arr), selection: { tracks: ['piano'] }, playing: true });
  const reading = Promise.withResolvers();
  store.services.api = { getProject: () => reading.promise, readJSON: () => reading.promise };
  store.services.audio = { playHit() {}, position: () => .25 };
  store.services.actions = actions;
  const midi = createMidi(store);
  midi.arm(true);
  return { midi, reading };
}

for (const mode of ['version', 'project']) {
  test('a note played during an async ' + mode + ' switch prevents the stale response replacing the take', async t => {
    const { midi, reading } = session(t);
    const attempt = mode === 'version' ? actions.openVersion('v2') : actions.openProject('second');
    midi.noteOn(60);
    reading.resolve(mode === 'version' ? arr : { p: 'second', versioni: [] });
    await attempt;
    assert.equal(store.state.project.p, 'first');
    assert.equal(store.state.version, 'v1');
    assert.equal(midi.pending.length, 1);
    assert.ok(dom.toasts.at(-1).testo.includes('Presa MIDI in corso'));
  });
}

test('switches commit pending MIDI into the old arrangement before asking whether to leave it behind', async t => {
  const { midi } = session(t);
  let prompts = 0;
  window.confirm = () => { prompts++; return false; };
  midi.noteOn(60);
  await actions.openVersion('v2');
  assert.equal(prompts, 1);
  assert.equal(midi.pending.length, 0);
  assert.equal(store.state.version, 'v1');
  assert.equal(store.state.dirty, true);
  assert.equal(store.state.model.tracks[0].events.length, 1);
});

test('an unsuccessful insertion blocks navigation without emptying the pending take', async t => {
  const { midi } = session(t);
  midi.noteOn(60);
  store.services.actions = { apply: () => null };
  await actions.openProject('second');
  assert.equal(store.state.project.p, 'first');
  assert.equal(midi.pending.length, 1);
  assert.match(midi.problem, /memoria/);
});
