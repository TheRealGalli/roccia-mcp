import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { createAudio } from '../../../src/roccia_music/studio/web/js/audio.js';
import { createMidi, collectHits, quantizeHit } from '../../../src/roccia_music/studio/web/js/midi.js';

const arr = { bpm: 120, bars: 4, sounds: { a: { file: 'a.wav', root_midi: 60 }, b: { file: 'b.wav' } },
  tracks: [
    { id: 'keys', bus: 'music', sound: 'a', choke: true, parts: [{ hits: [[0, 0, 1, 60]] }] },
    { id: 'kit', bus: 'drums', sound: 'a', choke: true },
    { id: 'raw', bus: 'music', sound: 'b' },
    { id: 'stem', stem: 'stem.wav' },
  ] };

async function rig(t, init = true) {
  store._reset();
  const inputs = new Map(['left', 'right'].map(id => [id, { id, name: 'Device ' + id }]));
  const access = { inputs };
  let requests = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    requestMIDIAccess: async () => { requests++; return access; },
    permissions: { query: async () => ({ state: 'prompt' }) },
  } });
  const session = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem: (key, value) => session.set(key, value), getItem: key => session.get(key),
  } });
  t.after(() => { delete globalThis.navigator; delete globalThis.localStorage; store._reset(); });
  const edits = [], previews = [], cc = [];
  const ctx = { currentTime: 0 };
  let pos = 0;
  const time = (now, position = now) => { ctx.currentTime = now; pos = position; };
  store.set({ model: buildModel(arr), project: { p: 'p' }, version: 'v1', selection: { tracks: ['keys'] } });
  store.services.audio = { ctx, position: () => pos, playHit: (...args) => previews.push(args) };
  store.services.actions = {
    apply(label, fn) { edits.push(fn(arr)); return buildModel(edits.at(-1)); },
    select(selection) { store.set({ selection }); }, togglePlay() { store.set({ playing: !store.state.playing }); },
  };
  store.on('midiCC', data => cc.push(data));
  const midi = createMidi(store);
  await flush();
  assert.equal(requests, 0, 'Web MIDI waits for permission');
  if (init) await midi.init();
  const send = (status, data1, data2, input = 'left') =>
    inputs.get(input).onmidimessage({ data: [status, data1, data2] });
  const record = () => { midi.arm(true); store.set({ playing: true }); };
  const stop = () => store.set({ playing: false });
  return { midi, send, previews, edits, cc, access, time, record, stop };
}

test('fractional sixteenths, partial correction and wrap preserve the requested groove', () => {
  assert.deepEqual(quantizeHit(.04, .125, false), { bar: 0, step: .32 });
  assert.deepEqual(quantizeHit(.04, .125, .5), { bar: 0, step: .16 });
  assert.deepEqual(quantizeHit(.04, .125, true), { bar: 0, step: 0 });
  assert.deepEqual(quantizeHit(3.96, .125, 1, [1, 2]), { bar: 1, step: 0 });
  const edge = collectHits([{track:'kit',t:3.96}, {track:'kit',t:4}], { stepS:.125, bars:2 });
  assert.deepEqual(edge.get('kit'), [[1, 15.68, 1]]);
  const notes = [60, 64, 60].map((note, i) => ({ track: 'x', note, t: 0, vel: .5 + i * .1 }));
  const hits = collectHits(notes, { stepS: .125, pitched: () => true });
  assert.deepEqual(hits.get('x'), [[0, 0, .7, 60], [0, 0, .6, 64]]);
});

test('each chord key releases independently with note-off or velocity zero, sustain follows the input and channel', async t => {
  const { midi, record, stop, send, previews, edits, time } = await rig(t);
  record();
  send(0x90, 60, 100);
  send(0x91, 64, 80);
  send(0x90, 67, 127, 'right');
  send(0xb0, 64, 127);
  time(.25);
  send(0x80, 60, 0);
  send(0x91, 64, 0);
  send(0x80, 67, 0, 'right');
  assert.deepEqual(previews.map(p => p[3].released), [false, true, true]);
  time(.5);
  send(0xb0, 64, 0);
  stop();
  assert.equal(midi.pending.length, 0);
  assert.equal(edits.length, 1);
  assert.equal(arr.tracks[0].parts.length, 1);
  const added = edits[0].tracks[0].parts.at(-1);
  assert.deepEqual(added, { choke: false, hits: [[0, 0, .79, 60, 4], [0, 0, .63, 64, 2], [0, 0, 1, 67, 2]] });
  const events = buildModel(edits[0]).tracks[0].events;
  assert.equal(events[0].choke, true);
  assert.equal(events.at(-1).choke, false);
  assert.equal(events.at(-1).max_s, .25);
});

test('tuned drums and unpitched samples remain one-shots, stems are ignored, all tracks share one undo', async t => {
  const { send, previews, edits, record, stop } = await rig(t);
  record();
  for (const id of ['kit', 'raw', 'stem']) {
    store.set({ selection: { tracks: [id] } });
    send(0xe0, 127, 127);
    send(0x90, 48, 65);
    send(0x90, 60, 127);
  }
  stop();
  assert.equal(edits.length, 1);
  assert.equal(previews.length, 4);
  assert.ok(previews.every(p => p[3] === null));
  assert.deepEqual(edits[0].tracks[1].parts, [{ hits: [[0, 0, 1, 60]] }]);
  assert.deepEqual(edits[0].tracks[2].parts, [{ hits: [[0, 0, 1]] }]);
  assert.equal(edits[0].tracks[3].parts, undefined);
});

test('bend is sampled per channel on attack, loop position can wrap under a held key', async t => {
  const { midi, send, time, record, previews, edits } = await rig(t);
  store.set({ loop: [0, 1] });
  midi.setBendRange(3);
  record();
  time(1.95);
  send(0xe0, 0, 96);
  send(0x90, 60, 127);
  send(0x91, 65, 127);
  send(0xe0, 0, 64);
  assert.deepEqual(previews.map(p => p[2]), [61.5, 65]);
  time(2.2, .2);
  send(0x80, 60, 0);
  time(2.45, .45);
  midi.arm(false);
  assert.deepEqual(edits[0].tracks[0].parts.at(-1).hits, [[0, 0, 1, 61.5, 2], [0, 0, 1, 65, 4]]);
});

test('MIDI Learn keeps CC64 and panic free, separates ports, persists routing and changes only future notes', async t => {
  const { midi, send, time, record, stop, edits, cc } = await rig(t);
  midi.learn('velocity');
  send(0xb1, 64, 127);
  send(0xb1, 123, 0);
  assert.equal(midi.learning, 'velocity');
  send(0xb1, 11, 90);
  assert.deepEqual(midi.mappings.velocity, { input: 'left', channel: 2, controller: 11 });
  assert.equal(midi.learning, null);
  send(0xb1, 11, 0, 'right');
  send(0xb0, 11, 0);
  assert.equal(midi.velocity, 1);
  midi.learn('quantize');
  send(0xb1, 10, 112);
  record();
  time(.04);
  send(0x90, 60, 127);
  send(0xb1, 10, 0);
  send(0xb1, 11, 0);
  send(0x90, 64, 127);
  time(.29);
  stop();
  assert.deepEqual(edits[0].tracks[0].parts.at(-1).hits, [[0, 0, 1, 60, 2], [0, .32, .5, 64, 2]]);
  assert.equal(cc.length, 8);
  assert.deepEqual(cc.at(-1), { input: 'left', channel: 2, controller: 11, value: 0, timeStamp: undefined });
  const restored = createMidi(store);
  assert.deepEqual(restored.mappings, midi.mappings);
  await restored.init();
  restored.learn('velocity');
  send(0xb1, 10, 10);
  assert.equal(restored.mappings.quantize, undefined);
  assert.equal(restored.mappings.velocity.controller, 10);
  restored.forget('velocity');
  assert.equal(restored.mappings.velocity, undefined);
});

test('temporary gesture recording takes precedence over MIDI Learn without stealing sustain', async t => {
  const { midi, send, previews } = await rig(t);
  midi.learn('velocity');
  send(0xb0, 7, 100);
  const off = store.on('midiCC', message => { message.handled = true; });
  send(0xb0, 7, 0);
  assert.equal(midi.velocity, 1);
  send(0x90, 60, 127);
  send(0xb0, 64, 127);
  send(0x80, 60, 0);
  assert.equal(previews[0][3].released, false);
  send(0xb0, 64, 0);
  assert.equal(previews[0][3].released, true);
  off();
  send(0xb0, 7, 0);
  assert.equal(midi.velocity, .5);
});

test('turning off a controller releases held keys and a project change cannot write into another song', async t => {
  const { midi, send, time, record, stop, previews, edits, access } = await rig(t);
  record();
  send(0x90, 60, 100);
  time(.5);
  midi.toggleInput('left');
  assert.equal(access.inputs.get('left').onmidimessage, null);
  assert.equal(previews[0][3].released, true);
  store.set({ project: { p: 'p' } });
  assert.equal(midi.pending.length, 1);
  store.set({ playing: false, project: { p: 'q' } });
  stop();
  assert.equal(edits.length, 0);
  assert.equal(midi.armed, false);
  store.set({ version: 'live' });
  assert.equal(midi.arm(true), false);
});

test('a failed MIDI insertion can be retried without losing notes or creating duplicates', async t => {
  const { midi, send, record, stop, edits, time } = await rig(t);
  const original = store.services.actions.apply;
  store.services.actions.apply = () => null;
  record();
  send(0x90, 60, 127);
  time(.25);
  stop();
  assert.equal(midi.pending.length, 1);
  assert.match(midi.problem, /memoria/);
  assert.equal(midi.arm(true), false);
  store.services.actions.apply = original;
  assert.equal(midi.commit(), 1);
  assert.equal(midi.problem, null);
  assert.equal(midi.commit(), 0);
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].tracks[0].parts.at(-1).hits, [[0, 0, 1, 60, 2]]);
});

test('unplugging the last controller keeps the take and stops recording new attacks', async t => {
  const { midi, send, record, edits, access } = await rig(t);
  record();
  send(0x90, 60, 127);
  access.inputs.clear();
  access.onstatechange();
  assert.equal(midi.armed, false);
  assert.equal(edits.length, 1);
  assert.equal(midi.pending.length, 0);
});

test('Shift+M opens from Tela without selection, keeps shortcuts out of inputs and cancels learn on close', async t => {
  const dom = installDom();
  const { El } = dom;
  const header = new El();
  document.querySelector = s => s === '#alto .hud-versione' ? header : null;
  Object.assign(El.prototype, {
    replaceChildren() { this.children = []; },
    showModal() { this.open = true; }, close() { this.open = false; this.onclose(); },
    setAttribute() {},
  });
  const { midi, send, edits } = await rig(t, false);
  store.set({ selection: { tracks: [] } });
  const key = { shiftKey: true, stopImmediatePropagation() {} };
  dom.keydown('M', { ...key, target: new El('input') });
  assert.equal(document.body.children.length, 0);
  dom.keydown('M', key);
  const panel = document.body.firstElementChild;
  const get = name => panel.querySelector('[data-' + name + ']');
  assert.equal(panel.open, true);
  await get('connect').onclick();
  assert.equal(get('arm').disabled, true);
  get('track').value = 'keys';
  get('track').onchange();
  assert.equal(get('arm').disabled, false);
  get('arm').onclick();
  assert.equal(header.children.length, 1);
  get('play').onclick();
  send(0x90, 60, 127);
  get('play').onclick();
  assert.equal(edits.length, 1);
  get('arm').onclick();
  get('record').onclick();
  assert.equal(store.state.playing, true);
  assert.equal(midi.armed, true);
  send(0x90, 62, 100);
  assert.match(get('count').textContent, /1 attacco/);
  assert.match(get('note').textContent, /Nota 62/);
  get('play').onclick();
  assert.equal(edits.length, 2);
  assert.match(get('count').textContent, /1 nota aggiunta/);
  get('learn-velocity').onclick();
  assert.equal(midi.learning, 'velocity');
  get('close').onclick();
  assert.equal(midi.learning, null);
  assert.equal(document.body.children.length, 0);
  header.firstElementChild.onclick();
  document.body.firstElementChild.querySelector('[data-arm]').onclick();
  assert.equal(header.children.length, 0);
  dom.stop();
});

test('audio.playHit releases the requested MIDI voice and skips keys released before loading', async t => {
  const starts = [];
  const param = () => ({ setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ gain: param(), playbackRate: param(), connect() {}, disconnect() {} });
  class Context {
    currentTime = 0;
    state = 'running';
    sampleRate = 48000;
    createGain = node;
    createChannelSplitter = node;
    createChannelMerger = node;
    createAnalyser = node;
    createDynamicsCompressor = () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
    createBufferSource = () => ({ ...node(), start() { starts.push(this); }, stop(time) { this.stopAt = time; } });
    async decodeAudioData() { return { duration: 2 }; }
  }
  globalThis.window = { AudioContext: Context };
  t.after(() => { delete globalThis.window; });
  store._reset();
  store.services.api = { readSound: async ref => ref };
  const audio = createAudio(store);
  const model = buildModel({ ...arr, tracks: [arr.tracks[0]] });
  audio.update(model);
  const a = {}, b = {}, c = {};
  audio.playHit('keys', 1, 60, a);
  await flush();
  audio.ctx.currentTime = .2;
  audio.playHit('keys', 1, 64, b);
  audio.playHit('keys', 1, 67, c);
  c.released = true;
  await flush();
  assert.equal(starts.length, 2);
  assert.equal(starts[0].stopAt, undefined);
  a.release();
  assert.ok(starts[0].stopAt < .3);
  assert.equal(starts[1].stopAt, undefined);
  audio.update(null);
});
