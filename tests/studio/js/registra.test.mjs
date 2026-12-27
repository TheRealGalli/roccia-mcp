import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createVoiceRecorder } from '../../../src/roccia_music/studio/web/js/voce-rec.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { actions } from '../../../src/roccia_music/studio/web/js/app.js';
import { parseWav } from '../../../src/roccia_music/studio/web/js/wav.js';
import view, { captureNode } from '../../../src/roccia_music/studio/web/js/registra.js';
import store from '../../../src/roccia_music/studio/web/js/store.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};
const stream = () => {
  const track = { stop() { this.stopped = true; } };
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
};

function studio(t, getUserMedia = async () => stream()) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } });
  t.after(() => {
    view.unmount();
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
    store._reset();
  });
  const labels = new Map();
  const G = { w: 1100, h: 720, clear: () => labels.clear(), glyph: noop, hit: noop,
    text(x, y, label) { labels.set(label, { x, y }); return label.length * 8; } };
  const state = { labels, files: [], tracks: [], views: [] };
  const node = () => ({ connect: noop, disconnect: noop, start: noop, stop: noop });
  const ctx = {
    currentTime: 0, sampleRate: 8000, createMediaStreamSource: node, createBufferSource: node,
    createBuffer: () => ({ copyToChannel: noop }),
    createAnalyser: () => ({ getFloatTimeDomainData: noop }),
    createScriptProcessor: () => (state.processor = node()),
    createGain: () => ({ ...node(), gain: { setValueAtTime: noop, linearRampToValueAtTime: noop, exponentialRampToValueAtTime: noop } }),
    createOscillator: () => ({ ...node(), frequency: {} }),
  };
  store.set({ project: { p: 'uno' }, version: 'v1', model: { project: 'uno', bars: 4, barS: 1 } });
  store.services.audio = { ctx, transport: { startCtx: 1.15, playing: true }, setLoop: noop, position: () => 0,
    unlock: noop, stop: noop, load: noop, play: noop };
  store.services.actions = { apply: (_, fn) => state.tracks.push(...fn({}).tracks), openView: v => state.views.push(v) };
  store.services.api = { saveRecording: p => new Promise(resolve => {
    state.files.push(p);
    state.finish = () => resolve({ file: 'parts/voce-2.wav' });
  }) };
  state.mount = () => view.mount({ G, store });
  state.press = label => {
    view.frame(0);
    assert.ok(labels.has(label), label);
    assert.ok(view.pointer({ type: 'down', ...labels.get(label) }), label);
  };
  state.record = async () => {
    state.press('REGISTRA');
    await tick();
    ctx.currentTime = 6;
    state.processor.onaudioprocess({ playbackTime: 5.15, inputBuffer: {
      numberOfChannels: 1, length: 32000, getChannelData: () => new Float32Array(32000).fill(.2),
    } });
    state.press('FERMA');
  };
  state.mount();
  return state;
}

test('canvas actions, draft after returning and retry without a duplicate upload', async t => {
  const s = studio(t);
  await s.record();
  assert.equal(store.services.hasAudioDraft(), true);
  view.unmount();
  assert.equal(store.services.hasAudioDraft(), true);
  s.mount();
  s.press('ASCOLTA');
  await tick();
  s.press('FERMA');
  s.press('TIENI');
  view.unmount();
  s.mount();
  s.finish();
  await tick();
  assert.deepEqual(s.views, []);
  assert.deepEqual(s.tracks, []);
  view.key({ key: 'Enter' });
  assert.deepEqual(s.files, ['uno']);
  assert.equal(s.tracks[0].stem, 'parts/voce-2.wav');
  assert.deepEqual(s.views, ['tela']);
  assert.equal(store.services.hasAudioDraft(), false);
});

test('a replaced model blocks insertion, switching project discards the draft', async t => {
  const s = studio(t);
  await s.record();
  s.press('TIENI');
  store.set({ model: { ...store.state.model } });
  s.finish();
  await tick();
  assert.deepEqual(s.tracks, []);
  view.unmount();
  store.set({ project: { p: 'due' }, model: { ...store.state.model, project: 'due' } });
  s.mount();
  view.key({ key: 'Enter' });
  assert.deepEqual(s.files, ['uno']);
  assert.deepEqual(s.tracks, []);
});

test('R reuses a pending microphone request and late streams stop after remount', async t => {
  const pending = [];
  const s = studio(t, () => new Promise(resolve => pending.push(resolve)));
  s.press('ATTIVA MIC');
  view.key({ key: 'r' });
  await tick();
  assert.equal(pending.length, 1);
  view.unmount();
  s.mount();
  assert.equal(pending.length, 1);
  s.press('ATTIVA MIC');
  const [old, current] = [stream(), stream()];
  pending[1](current);
  pending[0](old);
  await tick();
  assert.ok(old.track.stopped);
  assert.ok(!current.track.stopped);
  assert.ok(!s.processor.on);
});

test('a late save cannot insert a track or discard the new version’s take', async t => {
  const s = studio(t);
  await s.record();
  s.press('TIENI');
  const finishFirst = s.finish;
  store.set({ version: 'v2', model: { ...store.state.model, version: 'v2' } });
  await s.record();
  finishFirst();
  await tick();
  assert.deepEqual(s.tracks, []);
  s.press('TIENI');
  assert.deepEqual(s.files, ['uno', 'uno']);
  s.finish();
  await tick();
  assert.equal(s.tracks.length, 1);
});

test('song follows the clock without input access and navigation leaves playback alone', async t => {
  let mic = 0, midi = 0, stops = 0, seek;
  const s = studio(t, async () => { mic++; throw { name: 'NotAllowedError' }; });
  view.unmount();
  store.services.midi = { init: async () => { midi++; } };
  Object.assign(store.services.audio, { stop: () => stops++, seekBar: b => { seek = b; } });
  store.set({ playing: true, model: { ...store.state.model, barS: 2, bpm: 120,
    sections: [{ name: 'ritornello', from: 2, to: 4 }] } });
  s.mount();
  view.frame(1);
  assert.ok(s.labels.has('UNO · BATTUTA 0 / 4 · 120 BPM'));
  assert.equal(mic + midi, 0);
  s.press('ATTIVA MIC');
  await tick();
  view.frame(5.5);
  assert.ok(s.labels.has('RITORNELLO · BATTUTA 2 / 4 · 120 BPM'));
  assert.equal(mic, 1);
  assert.equal(midi, 0);
  view.pointer({ type: 'down', x: 810, y: 153 });
  assert.equal(seek, 3);
  s.press('ATTIVA MIDI');
  assert.equal(midi, 1);
  view.unmount();
  assert.equal(stops, 0);
});

function inline(t, mic) {
  const s = studio(t, mic);
  view.unmount();
  const a = store.services.audio;
  a.play = (position, { at }) => {
    s.position = position;
    a.transport = { startCtx: at, playing: true };
    store.set({ playing: true });
  };
  a.stop = () => store.set({ playing: false });
  a.setLoop = loop => store.set({ loop });
  store.services.actions.select = selection => store.set({ selection });
  store.services.api.saveRecording = async (p, name, wav, capture) => {
    s.capture = capture;
    s.files.push(wav);
    if (s.fail) throw new Error('offline');
    return { file: 'parts/voce-3.wav' };
  };
  s.feed = seconds => {
    const length = Math.round(seconds * a.ctx.sampleRate);
    a.ctx.currentTime = 1.12 + seconds;
    s.processor.onaudioprocess({ playbackTime: a.ctx.currentTime, inputBuffer: {
      numberOfChannels: 1, length, getChannelData: () => new Float32Array(length).fill(.25),
    } });
  };
  s.rec = createVoiceRecorder(store);
  t.after(() => s.rec.destroy());
  return s;
}

test('the worklet transfers its existing buffers, with exact partial lengths across a changing audio quantum', async t => {
  const previous = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class { port = {}; };
  t.after(() => {
    if (previous) globalThis.AudioWorkletNode = previous;
    else delete globalThis.AudioWorkletNode;
  });
  const sent = [];
  let Processor;
  const env = {
    currentFrame: 7,
    AudioWorkletProcessor: class { port = { postMessage: (packet, transfer) => sent.push({ packet, transfer }) }; },
    registerProcessor: (name, ctor) => { Processor = ctor; },
  };
  await captureNode({ audioWorklet: { async addModule(url) {
    runInNewContext(decodeURIComponent(url.slice(url.indexOf(',') + 1)), env);
  } } }, noop);
  const p = new Processor({ processorOptions: {blockSize: 4} });
  p.port.onmessage({data: {on:true}});
  p.process([[Float32Array.of(1,2,3)]]);
  const first = p.buf[0];
  env.currentFrame += 3;
  p.process([[Float32Array.of(4,5)]]);
  const last = p.buf[0];
  p.port.onmessage({data: {on:false}});
  assert.equal(sent[0].packet.chans[0], first);
  assert.equal(sent[0].transfer[0], first.buffer);
  assert.equal(sent[1].transfer[0], last.buffer);
  assert.deepEqual(sent.map(s => [s.packet.frame, ...s.packet.chans[0]]), [[7,1,2,3,4], [11,5]]);
});

test('Tela cancellation while encoding never starts a file write or clears a later recording', async t => {
  const s = inline(t);
  store.services.audio.ctx.sampleRate = 48000;
  await s.rec.start();
  s.feed(2);
  const saving = s.rec.stop();
  assert.equal(store.state.voiceRec.phase, 'saving');
  s.rec.cancel();
  await s.rec.start();
  await saving;
  assert.equal(store.state.voiceRec.phase, 'count');
  assert.equal(s.tracks.length + s.files.length, 0);
});

test('Tela peaks match sample-by-sample maxima across split stereo blocks and fractional bar durations', async t => {
  const mic = stream();
  mic.track.getSettings = () => ({ channelCount:2 });
  const s = inline(t, async () => mic);
  const barS = 240 / 137;
  store.set({ model: { ...store.state.model, barS } });
  store.services.voiceInputs = new Map([[1, { mode: 'stereo' }]]);
  await s.rec.start({slot:1, from:0});
  const { ctx } = store.services.audio;
  const reference = new Float32Array(4 * 64);
  const perBar = barS * ctx.sampleRate;
  const first = Math.round((.12 + barS) * ctx.sampleRate);
  for (let start = -37; start < perBar * 2; start += 1019) {
    const channels = [0,1].map(ch => Float32Array.from({ length:1019 },
      (_,i) => Math.sin((i+start)*.003 + ch) * (ch ? -1.02 : .8)));
    s.processor.onaudioprocess({ playbackTime:(first+start+1019)/ctx.sampleRate, inputBuffer:{
      length:1019, numberOfChannels:2, getChannelData: ch => channels[ch],
    } });
    for (let i=Math.max(0,-start); i<1019; i++) {
      const k = Math.floor((start+i)*64/perBar);
      reference[k] = Math.min(1, Math.max(reference[k], Math.abs(channels[0][i]), Math.abs(channels[1][i])));
    }
  }
  assert.deepEqual(store.state.voiceRec.peaks, reference);
});

test('voice starts against the committed MIDI backing and waits if the previous take cannot be inserted', async t => {
  let opened = 0;
  const s = inline(t, async () => { opened++; return stream(); });
  const midi = store.services.midi = {
    pending: [{}], armed: true, arm(on) { this.armed = on; }, commit() { return 0; },
  };
  await s.rec.start({slot:1, from:0});
  assert.equal(opened, 0);
  assert.equal(store.state.voiceRec, null);
  midi.commit = () => {
    midi.pending = [];
    store.set({ model: buildModel({bpm:240,bars:4,tracks:[]},{project:'uno'}) });
    return 1;
  };
  await s.rec.start({slot:1, from:0});
  assert.equal(opened, 1);
  assert.equal(midi.armed, false);
  assert.equal(store.state.voiceRec.phase, 'count');
});

test('Tela pre-roll, waveform, retry and a single selected voice stem', async t => {
  const s = inline(t);
  store.set({ model:buildModel({bpm:240,bars:4,tracks:[]},{project:'uno'}), selection: { bars: [2, 3] }, loop: [0, 1] });
  await s.rec.start();
  assert.equal(s.position, 1);
  assert.equal(store.state.voiceRec.count, 4);
  assert.equal(store.state.loop, null);
  s.feed(.5);
  assert.equal(store.state.voiceRec.peaks[31], .25);
  assert.equal(store.state.voiceRec.peaks[32], 0);
  s.fail = true;
  await s.rec.stop();
  assert.equal(store.state.voiceRec.error, true);
  assert.deepEqual(store.state.loop, [0, 1]);
  assert.equal(s.tracks.length, 0);
  s.fail = false;
  await s.rec.stop();
  assert.equal(s.files[0], s.files[1]);
  const { channels } = parseWav(s.files[1]);
  assert.equal(channels.length, 1);
  assert.equal(channels[0].length, 4000);
  assert.deepEqual(s.capture, {version: "v1", bpm: 240, from:2, to:3, start_s:2, frames:4000, sample_rate:8000});
  assert.deepEqual(s.tracks, [{ id: 'voce', bus: 'voce', stem: 'parts/voce-3.wav',
    parts: [{ from: 2, to: 3, length_bars: 1 }] }]);
  assert.deepEqual(store.state.selection.tracks, ['voce']);
  assert.equal(store.state.selection.scope, 'riga');
  assert.equal(store.state.selection.bars, null);
  assert.equal(store.state.voiceRec, null);
});

test('Tela cancels during count-in and stops automatically at song end', async t => {
  const s = inline(t);
  await s.rec.start();
  assert.equal(s.position, 0);
  await s.rec.stop();
  assert.equal(s.files.length, 0);
  await s.rec.start();
  s.feed(4.2);
  await tick();
  assert.equal(store.state.playing, false);
  assert.equal(parseWav(s.files[0]).channels[0].length, 32000);
  assert.equal(s.tracks[0].parts[0].to, 4);
});

test('Tela keeps received frames when the microphone disconnects', async t => {
  const mic = stream();
  const s = inline(t, async () => mic);
  await s.rec.start();
  s.feed(.25);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(store.state.voiceRec.phase, 'recording');
  mic.track.onended();
  await tick();
  assert.ok(mic.track.stopped);
  assert.equal(parseWav(s.files[0]).channels[0].length, 2000);
  assert.equal(s.tracks.length, 1);
});

test('Tela uses the draft start, keeps its slot through retry and copies only constant mix values', async t => {
  const s = inline(t);
  const first = {
    id: 'voce', bus: 'vocals', kind: 'stem', stem: 'parts/first.wav', gain_db: -6, pan: 0.25, mute: true,
    parts: [{ from: 0, to: 4 }], automation: [
      { type: 'hp', points: [[0, 100], [4, 100]] },
      { type: 'lp', points: [[0, 12000], [4, 17000]] },
      { type: 'volume', points: [[0, -4], [2, -8]] },
      { type: 'reverb', points: [[0, 0.12]] },
    ],
  };
  const draft = { slot: 2, from: 2 };
  const phases = [];
  t.after(store.on('voiceRec', r => { if (r) phases.push([r.phase, r.slot]); }));
  const arr = { bars: 4, tracks: [first] };
  let saved;
  store.services.actions.apply = (_, fn) => { saved = fn(arr); };
  store.set({ model: { ...store.state.model, tracks: [first] }, selection: { bars: [0, 1] }, voiceDrafts: [draft], loop: [0, 1] });
  await s.rec.start(draft);
  assert.equal(s.position, 1);
  assert.equal(store.state.voiceRec.from, 2);
  assert.equal(store.state.loop, null);
  s.feed(.4);
  await new Promise(resolve => setTimeout(resolve, 40));
  s.fail = true;
  await s.rec.stop();
  assert.equal(store.state.voiceRec.error, true);
  assert.deepEqual(store.state.voiceDrafts, [draft]);
  assert.deepEqual(store.state.loop, [0, 1]);
  s.fail = false;
  await s.rec.stop();
  assert.deepEqual(store.state.voiceDrafts, []);
  assert.deepEqual([...new Set(phases.map(([phase]) => phase))], ['waiting', 'count', 'recording', 'saving']);
  assert.ok(phases.every(([, slot]) => slot === 2));
  assert.equal(arr.tracks.length, 1);
  assert.deepEqual(saved.tracks[0], first);
  assert.deepEqual(saved.tracks[1], {
    id: 'voce-2', bus: 'voce', stem: 'parts/voce-3.wav', gain_db: -6, pan: .25,
    parts: [{ from: 2, to: 3, length_bars: 1 }],
    automation: [{ type: 'hp', points: [[0, 100], [4, 100]] }, { type: 'reverb', points: [[0, .12]] }],
  });
});

test('Tela leaves both drafts on cancel and removes just the recorded slot after a single pass', async t => {
  const s = inline(t);
  const drafts = [{ slot: 1, from: 2 }, { slot: 2, from: 0 }];
  store.set({ voiceDrafts: drafts, selection: { bars: [3, 4] } });
  await s.rec.start(drafts[0]);
  s.rec.cancel();
  assert.deepEqual(store.state.voiceDrafts, drafts);
  await s.rec.start(drafts[1]);
  assert.equal(store.state.voiceRec.from, 0);
  assert.equal(store.state.voiceRec.slot, 2);
  s.feed(4.5);
  await tick();
  assert.equal(store.state.playing, false);
  assert.equal(s.files.length, 1);
  assert.equal(parseWav(s.files[0]).channels[0].length, 32000);
  assert.deepEqual(store.state.voiceDrafts, [drafts[0]]);
  assert.equal(s.tracks[0].id, 'voce-2');
});

test('Tela checks both voice buses before opening the mic and again after upload', async t => {
  let mic = 0;
  const s = inline(t, async () => { mic++; return stream(); });
  const draft = { slot: 2, from: 0 };
  const voices = ['voce', 'vocals'].map((bus,i) => ({ id: bus, bus, kind: 'stem', role: i ? 'double' : 'lead' }));
  const full = { ...store.state.model, tracks: voices };
  store.set({ voiceDrafts: [draft], model: full });
  await s.rec.start(draft);
  assert.equal(mic, 0);
  store.set({ model: { ...full, tracks: [voices[0], { id: 'sample', kind: 'sound', bus: 'vocals' }] } });
  await s.rec.start(draft);
  assert.equal(mic, 1);
  s.feed(.25);
  let finish;
  store.services.api.saveRecording = () => new Promise(resolve => { finish = resolve; });
  const saving = s.rec.stop();
  await tick();
  store.set({ model: full });
  finish({ file: 'parts/take.wav' });
  await saving;
  assert.equal(s.tracks.length, 0);
  assert.equal(store.state.voiceRec.error, true);
  assert.deepEqual(store.state.voiceDrafts, [draft]);
  assert.equal(store.state.model, full);
});

test('Tela retakes mute just the replaced stem, keep both lines and undo or redo each take choice', async t => {
  const s = inline(t);
  const arr = { bars: 4, bpm: 240, tracks: [
    { id: 'lead', bus: 'vocals', pan: -.2, stem: 'parts/original.wav', parts: [{ from: 1, to: 4, length_bars: 3 }] },
    { id: 'voce-2', bus: 'voce', stem: 'parts/double.wav', parts: [{ from: 0, to: 4 }] },
  ] };
  const model = buildModel(arr, { project: 'uno', version: 'v1' });
  const audio = store.services.audio;
  const updates = [];
  audio.update = (m, _, temporary) => updates.push([m, temporary]);
  store.services.actions = actions;
  store.set({ model, mode: 'render', loop: [0, 3] });
  const draft = { slot: 1, trackId: 'lead', from: 1 };
  await s.rec.start(draft);
  const [backing, temporary] = updates.at(-1);
  assert.equal(temporary, true);
  assert.equal(backing.byId.get('lead').mute, true);
  assert.equal(backing.byId.get('voce-2').mute, false);
  assert.equal(model.byId.get('lead').mute, false);
  assert.equal(store.state.voiceRec.trackId, 'lead');
  s.rec.cancel();
  assert.equal(updates.at(-1)[0], model);
  assert.equal(s.files.length, 0);
  await s.rec.start(draft);
  s.feed(.6);
  await s.rec.stop();
  assert.deepEqual(store.state.loop, [0, 3]);
  assert.equal(s.files.length, 1);
  const saved = JSON.parse(JSON.stringify(store.state.model.arr));
  assert.equal(saved.tracks.length, 2);
  assert.deepEqual(saved.tracks[0], { ...arr.tracks[0], stem: 'parts/voce-3.wav', parts: [{ from: 1, to: 2, length_bars: 1 }] });
  assert.deepEqual(saved.tracks[1], arr.tracks[1]);
  assert.deepEqual(saved.meta.voice_takes.lead.map(t => t.stem), ['parts/original.wav', 'parts/voce-3.wav']);
  actions.undo();
  assert.deepEqual(store.state.model.arr, arr);
  actions.redo();
  assert.deepEqual(store.state.model.arr, saved);
  store.set({ model: buildModel(saved, { project: 'uno', version: 'v1' }) });
  assert.deepEqual(store.state.selection.tracks, ['lead']);
  assert.equal(store.state.selection.bars, null);
  assert.ok(actions.chooseVoiceTake('lead', 0));
  assert.equal(store.state.selection.scope, 'riga');
  assert.equal(store.state.selection.bars, null);
  assert.deepEqual(store.state.loop, [0, 3]);
  assert.deepEqual(store.state.model.arr.tracks, arr.tracks);
  actions.undo();
  assert.deepEqual(store.state.model.arr, saved);
  actions.redo();
  assert.deepEqual(store.state.model.arr.tracks, arr.tracks);
});

for (const [mode, expected] of [['first', [.25]], ['second', [-.625]], ['stereo', [.25, -.625]]]) {
  test('Tela routes an external interface in ' + mode + ' mode without monitoring or saving device IDs', async t => {
    const mic = stream();
    mic.track.getSettings = () => ({ deviceId: 'private-interface', channelCount: 2 });
    const calls = [];
    const s = inline(t, async opts => { calls.push(opts.audio); return mic; });
    const { ctx } = store.services.audio;
    const gain = ctx.createGain;
    let sink;
    ctx.createGain = () => (sink = gain());
    store.services.voiceInputs = new Map([[2, { id: 'private-interface', mode }]]);
    assert.equal(calls.length, 0);
    await s.rec.start({ slot: 2, from: 1 });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].deviceId, { exact: 'private-interface' });
    assert.equal(calls[0].channelCount.ideal, 2);
    assert.equal(sink.gain.value, 0);
    assert.equal(s.processor.channelInterpretation, 'discrete');
    ctx.currentTime = 1.37;
    s.processor.onaudioprocess({ playbackTime: ctx.currentTime, inputBuffer: {
      numberOfChannels: 2, length: 2000, getChannelData: ch => new Float32Array(2000).fill(ch ? -.625 : .25),
    } });
    assert.equal(store.state.voiceRec.peaks[0], mode === 'first' ? .25 : .625);
    await s.rec.stop();
    const { channels } = parseWav(s.files[0]);
    assert.equal(channels.length, expected.length);
    channels.forEach((c, i) => assert.ok(Math.abs(c[0] - expected[i]) < 1e-5));
    assert.ok(mic.track.stopped);
    assert.ok(!JSON.stringify(s.tracks).includes('private-interface'));
  });
}

test('Tela rejects a mono-only device on input two before taking the transport', async t => {
  const mic = stream();
  mic.track.getSettings = () => ({ channelCount: 1 });
  const s = inline(t, async () => mic);
  store.services.voiceInputs = new Map([[1, { mode: 'second' }]]);
  store.set({ playing: true, loop: [0, 1] });
  await s.rec.start({ slot: 1, from: 0 });
  assert.equal(store.state.playing, true);
  assert.deepEqual(store.state.loop, [0, 1]);
  assert.equal(store.state.voiceRec, null);
  assert.ok(mic.track.stopped);
  assert.equal(s.files.length, 0);
});

test('multiple lead stems still leave Doppie free until the take is saved', async t => {
  const s = inline(t);
  const draft = { slot: 2, from: 0 };
  const tracks = ['lead-a', 'lead-b'].map(id => ({ id, kind: 'stem', bus: 'vocals' }));
  store.set({ model: { ...store.state.model, tracks }, voiceDrafts: [draft] });
  await s.rec.start(draft);
  s.feed(.25);
  await s.rec.stop();
  assert.equal(s.tracks[0].id, 'voce-2');
  assert.equal(store.state.voiceRec, null);
});

test('a saved lead publishes the first mix with the actual file and no change to gain or effects',async t=>{
  const s=inline(t);
  let analysis,arr;
  t.after(store.on('firstMix',r=>{analysis=r;}));
  store.services.actions.apply=(_,fn)=>{arr=fn({});};
  store.services.audio.backingMeter=()=>({read(m){for(let k=0;k<32;k++)m.backing(k/64,.04);},close(){}});
  await s.rec.start({slot:1,from:0});
  s.feed(.5);
  await new Promise(resolve=>setTimeout(resolve,60));
  await s.rec.stop();
  assert.ok(analysis.settings);
  assert.equal(analysis.stem,'parts/voce-3.wav');
  assert.equal(analysis.base_db,-14);
  assert.deepEqual(arr.meta.first_mix[analysis.stem],analysis);
  assert.equal(arr.tracks[0].gain_db,undefined);
  assert.equal(arr.tracks[0].eq,undefined);
});

test('Tela reports isolated missing quanta in source frames without editing PCM, including after upload retry', async t=>{
  const s=inline(t);
  const {ctx}=store.services.audio;
  ctx.sampleRate=44100;
  let arr;
  const messages=[];
  t.after(store.on('toast',m=>messages.push(m.testo)));
  store.services.actions.apply=(_,fn)=>{arr=fn({});};
  await s.rec.start({slot:1,from:2});
  const data=new Float32Array(44100).fill(.1);
  data.fill(0,32740,32740+128); // crosses the encoder's 32k transfer boundary
  data.fill(0,36840,36840+256);
  ctx.currentTime=2.12;
  s.processor.onaudioprocess({playbackTime:ctx.currentTime,inputBuffer:{
    numberOfChannels:1,length:data.length,getChannelData:()=>data,
  }});
  s.fail=true;
  await s.rec.stop();
  s.fail=false;
  await s.rec.stop();
  const report=arr.meta.capture_gaps['parts/voce-3.wav'];
  assert.deepEqual(report,{sample_rate:44100,count:2,gaps:[
    {frame:32740,frames:128},{frame:36840,frames:256},
  ]});
  assert.match(messages.at(-1),/2 possibili interruzioni.*0:02.74/);
  const pcm=parseWav(s.files.at(-1)).channels[0];
  assert.equal(pcm.length,data.length);
  assert.ok(pcm.every((x,i)=>Math.abs(x-data[i])<2e-7));
});

test('Tela ignores count-in, gated rests, partial trailing silence and a silent stereo side',async t=>{
  const mic=stream();
  mic.track.getSettings=()=>({channelCount:2});
  const s=inline(t,async()=>mic);
  const {ctx}=store.services.audio;
  ctx.sampleRate=48000;
  store.services.voiceInputs=new Map([[2,{mode:'stereo'}]]);
  let arr;
  store.services.actions.apply=(_,fn)=>{arr=fn({});};
  await s.rec.start({slot:2,from:0});
  const signal=new Float32Array(24000+512).fill(.12);
  signal.fill(0,100,228); // pre-roll
  signal.fill(0,1200,1200+4096);
  signal.fill(0,signal.length-128);
  const left=signal.slice();
  left.fill(0,10500,10628);
  ctx.currentTime=1.62;
  s.processor.onaudioprocess({playbackTime:ctx.currentTime,inputBuffer:{
    numberOfChannels:2,length:signal.length,getChannelData:c=>c?signal:left,
  }});
  await s.rec.stop();
  assert.ok(arr);
  assert.equal(arr.meta?.capture_gaps,undefined);
  assert.equal(parseWav(s.files[0]).channels.length,2);
});

test('Tela flags a gap between capture timestamps on the doubles track',async t=>{
  const s=inline(t);
  const {ctx}=store.services.audio;
  ctx.sampleRate=48000;
  let arr;
  store.services.actions.apply=(_,fn)=>{arr=fn({});};
  await s.rec.start({slot:2,from:0});
  for (const n of [2048,4224]) {
    ctx.currentTime=1.12+n/ctx.sampleRate;
    s.processor.onaudioprocess({playbackTime:ctx.currentTime,inputBuffer:{
      numberOfChannels:1,length:2048,getChannelData:()=>new Float32Array(2048).fill(.07),
    }});
  }
  await s.rec.stop();
  assert.deepEqual(arr.meta.capture_gaps['parts/voce-3.wav'].gaps,[{frame:2048,frames:128}]);
  assert.equal(parseWav(s.files[0]).channels[0].length,4224);
});

test('the take records the compensated browser latency without a device identifier or a second offset', async t => {
  const mic = stream();
  mic.track.getSettings = () => ({ channelCount:1, latency:.012, deviceId:'never-store-this' });
  const s = inline(t, async () => mic);
  let arr;
  store.services.audio.latency = () => .018;
  store.services.actions.apply = (_,fn) => { arr = fn({}); };
  await s.rec.start({slot:1,from:0});
  // 8 kHz, 240 pre-roll samples, then exactly half a second on the song clock.
  const samples = new Float32Array(4240).fill(.25);
  samples.fill(-.5,0,240);
  store.services.audio.ctx.currentTime = 1.638;
  s.processor.onaudioprocess({ playbackTime:1.65, inputBuffer:{
    length:samples.length, numberOfChannels:1, getChannelData: () => samples,
  } });
  await s.rec.stop();
  const data = parseWav(s.files[0]).channels[0];
  assert.equal(data.length,4000);
  assert.ok(Math.abs(data[0]-.25)<1e-6);
  assert.deepEqual(arr.meta.capture_latency['parts/voce-3.wav'], { input_ms:12, output_ms:18 });
  assert.equal(arr.tracks[0].parts[0].from,0);
  assert.equal(arr.tracks[0].parts[0].offset_s,undefined);
  assert.equal(JSON.stringify(arr).includes('never-store-this'),false);
});
