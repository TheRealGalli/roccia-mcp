import test from 'node:test';
import assert from 'node:assert/strict';
import { processVoice } from '../../../src/roccia_music/studio/web/js/voce-dsp.js';
import { targets, applyVoices } from '../../../src/roccia_music/studio/web/js/catena-voce.js';

const sr = 48000;
const clean = { bpm: 120, tune: 0, clarity: 0, presence: 0, double: 0, space: 0 };
const tone = (f, amp = .3) => Float32Array.from({ length: sr }, (_, i) => amp * Math.sin(i / sr * 2 * Math.PI * f));
const rms = x => Math.sqrt(x.reduce((s,v) => s + v*v, 0) / x.length);

test('chromatic tuning preserves the take length, attenuates no dry samples when off', () => {
  const x = tone(434.2);
  assert.deepEqual(processVoice([x.slice()], sr, clean)[0], x);
  const [y] = processVoice([x], sr, { ...clean, tune: 1 });
  assert.equal(y.length, sr);
  const crosses = [];
  for (let i = 4000; i < 44000; i++) if (y[i] > 0 && y[i-1] < 0) crosses.push(i);
  const hz = sr * (crosses.length - 1) / (crosses.at(-1) - crosses[0]);
  assert.ok(Math.abs(hz - 440) < .5);
});

test('sibilance, dynamics, stereo double and tempo-synced echo', () => {
  const run = (x, p) => processVoice([x], sr, { ...clean, ...p });
  assert.ok(rms(run(tone(9000), { clarity: 1 })[0]) < rms(tone(9000)) * .7);
  assert.ok(rms(run(tone(440, .9), { presence: 1 })[0]) < rms(tone(440, .9)));
  const [l, r] = run(tone(220), { double: 1 });
  assert.ok(Math.abs(l[12007] - r[12007]) > .01);
  for (const bpm of [96, 120]) {
    const x = new Float32Array(sr);
    x[0] = .8;
    const [y] = run(x, { bpm, space: 1 });
    assert.ok(y[Math.round(sr * 45 / bpm)] > .19);
  }
});

function setup() {
  const tracks = ['one','two'].map(id => ({ id, kind: 'stem', bus: 'voce', ref: id + '.wav' }));
  const arr = { tracks: tracks.map(t => ({id: t.id, stem: t.ref, gain_db: -2 })) };
  const model = { tracks, byId: new Map(tracks.map(t => [t.id,t])), arr };
  const state = { model, project: {p: 'p'}, version: 'v1' };
  const commits = [], sources = [];
  const services = {
    audio: { sample: async ref => ref },
    api: { saveProcessed: async (p, name, wav, ref) => { sources.push(ref); return { file: 'parts/new-' + ref }; } },
    actions: { apply: (_, fn) => commits.push(fn(arr)) },
  };
  return { store: { state, services }, tracks: targets(model, ['one']), commits, sources };
}

test('two linked stems change in one action, keeping their original audio and mix', async () => {
  const { store, tracks, commits, sources } = setup();
  await applyVoices(store, tracks, clean, new AbortController().signal, () => {}, async x => x);
  assert.deepEqual(sources, ['one.wav','two.wav']);
  assert.equal(commits.length, 1);
  assert.deepEqual(commits[0].tracks.map(t => t.stem), ['parts/new-one.wav','parts/new-two.wav']);
  assert.equal(commits[0].tracks[1].gain_db, -2);
  assert.equal(store.state.model.arr.tracks[0].stem, 'one.wav');
});

test('project switch interrupts processing without a partial arrangement edit', async () => {
  const { store, tracks, commits, sources } = setup();
  await assert.rejects(applyVoices(store, tracks, clean, new AbortController().signal, () => {}, async ref => {
    if (ref === 'two.wav') store.state.version = 'v2';
    return ref;
  }), /cambiato/);
  assert.equal(commits.length, 0);
  assert.deepEqual(sources, ['one.wav']);
});

test('the real Blob program produces an encodable full take without detaching cached PCM', async t => {
  const {parseWav}=await import('../../../src/roccia_music/studio/web/js/wav.js');
  const {runInNewContext}=await import('node:vm');
  const {store,tracks}=setup();
  const cached=tone(224);
  const old=globalThis.Worker;
  t.after(()=>{ globalThis.Worker=old; });
  globalThis.Worker=class {
    constructor(url) { this.source=fetch(url).then(r=>r.text()); }
    terminate() {}
    async postMessage(data,transfer) {
      const job=structuredClone(data,{transfer});
      const context={postMessage:out=>this.onmessage({data:out})};
      try {
        runInNewContext(await this.source,context);
        context.onmessage({data:job});
      } catch { this.onerror(); }
    }
  };
  store.services.audio.sample=async()=>({numberOfChannels:1,sampleRate:sr,length:sr,getChannelData:()=>cached});
  let wav;
  store.services.api.saveProcessed=async(p,name,out)=>{ wav=parseWav(out); return {file:'parts/voce-out.wav'}; };
  await applyVoices(store,tracks.slice(0,1),clean,new AbortController().signal,()=>{});
  assert.equal(wav.channels[0].length,sr);
  assert.equal(wav.sampleRate,sr);
  assert.equal(wav.bitDepth,24);
  assert.ok(Math.abs(wav.channels[0][70]-cached[70])<1e-6);
  assert.deepEqual(cached,tone(224));
});
