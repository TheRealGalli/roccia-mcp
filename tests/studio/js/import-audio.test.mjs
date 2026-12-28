import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptSample, adaptedSample, CATEGORIES, decodeSample } from '../../../src/roccia_music/studio/web/js/import-audio.js';
import { parseWav } from '../../../src/roccia_music/studio/web/js/wav.js';

const tone = (hz, gain = 1) => Float32Array.from({ length: 24000 },
  (_, i) => gain * Math.sin(i * 2 * Math.PI * hz / 48000));

function fakeDecoder(t, channels) {
  const prev = globalThis.OfflineAudioContext;
  t.after(() => {
    if (prev === undefined) delete globalThis.OfflineAudioContext;
    else globalThis.OfflineAudioContext = prev;
  });
  globalThis.OfflineAudioContext = class {
    constructor(n, length, rate) { assert.equal(rate, 48000); }
    async decodeAudioData() {
      return { length: channels[0].length, numberOfChannels: channels.length,
        getChannelData: i => channels[i].slice() };
    }
  };
}
const file = name => ({ name, size: 125, arrayBuffer: async () => new ArrayBuffer(125) });

test('imports a pitched sound as stereo PCM 24 and preserves the stereo image across overloads', async t => {
  fakeDecoder(t, [tone(440, 2), tone(440, -.5)]);
  const steps = [];
  const sample = await decodeSample(file('Suono.mp3'), (...args) => steps.push(args));
  assert.deepEqual(steps, [['analisi'], ['conversione', sample.peaks]]);
  assert.equal(sample.name, 'Suono');
  assert.equal(sample.category, 'synth');
  assert.equal(sample.root_midi, 69);
  assert.equal(sample.duration_s, .5);
  assert.equal(sample.peaks.length, 64);
  assert.equal(Math.max(...sample.peaks), 1);
  assert.ok([sample.x, sample.y].every(x => x >= .1 && x <= .9));
  const wav = parseWav(sample.wav);
  assert.equal(wav.sampleRate, 48000);
  assert.equal(wav.bitDepth, 24);
  assert.equal(wav.channels.length, 2);
  assert.ok(Math.abs(wav.channels[0][300] + 1) < 1e-6);
  assert.ok(Math.abs(wav.channels[1][300] - .25) < 1e-6);
});

test('named drum stays unpitched, unnamed bass gets its note, mono level is preserved', async t => {
  fakeDecoder(t, [tone(55, .25)]);
  const drum = await decodeSample(file('Cassa_03.FLAC'));
  assert.equal(drum.category, 'kick');
  assert.equal(drum.root_midi, null);
  const melodic = await decodeSample(file('Suono.wav'));
  assert.equal(melodic.category, 'bass');
  assert.equal(melodic.root_midi, 33);
  const wav = parseWav(melodic.wav);
  assert.equal(wav.channels.length, 1);
  assert.ok(Math.abs(wav.channels[0][2400] + .25) < 1e-6);
});

test('rejects silence, non-finite input, long samples and oversized files', async t => {
  const channels = [new Float32Array(500)];
  fakeDecoder(t, channels);
  await assert.rejects(decodeSample(file('test')), /silenzioso/);
  channels[0][0] = NaN;
  await assert.rejects(decodeSample(file('test')), /non validi/);
  channels[0] = { length: 60 * 48000 + 1 };
  await assert.rejects(decodeSample(file('test')), /60 secondi/);
  await assert.rejects(decodeSample({ size: 24 * 1024 ** 2 + 1 }), /24 MB/);
});

test('every adaptation is a bounded, separate copy with identical frame alignment', () => {
  const data = tone(90), before = data.slice();
  for (const category of Object.keys(CATEGORIES)) {
    const [adapted] = adaptSample([data], 48000, category);
    assert.ok(adapted.every(x => Math.abs(x) <= 1));
    assert.equal(adapted.length, data.length);
    assert.notDeepEqual(adapted, before);
    assert.deepEqual(data, before);
  }
  assert.notDeepEqual(adaptSample([data], 48000, 'kick'), adaptSample([data], 48000, 'pad'));
});

test('reanalyses the actual derived copy with the forced category', async t => {
  fakeDecoder(t, [tone(220)]);
  const sample = await decodeSample(file('Kick.mp3'));
  const original = sample.wav.slice(0);
  const named = adaptedSample(sample.wav, 'guitar', 'Kick.2');
  assert.equal(named.category, 'guitar');
  assert.equal(named.name, 'Kick.2');
  assert.equal(named.root_midi, 57);
  assert.equal(named.duration_s, sample.duration_s);
  assert.deepEqual(sample.wav, original);
  assert.notDeepEqual(named.wav, original);
  assert.notDeepEqual(named.peaks, sample.peaks);
  assert.throws(() => adaptedSample(new ArrayBuffer(17), 'guitar', 'test'), /originale/);
});

test('short pitched takes and high notes stay in their octave, with no guessed pitch for a changing melody', async t => {
  const channels = [tone(220).slice(0,4800)];
  fakeDecoder(t,channels);
  assert.equal((await decodeSample(file('piano.wav'))).root_midi,57);
  channels[0] = tone(3135.96);
  assert.equal((await decodeSample(file('flauto.wav'))).root_midi,103);
  channels[0] = tone(330);
  channels[0].set(tone(220).subarray(0,12000));
  assert.equal((await decodeSample(file('melodia.wav'))).root_midi,null);
});

test('named percussion retains a detected pitch only for later recategorization',async t=>{
  fakeDecoder(t,[tone(440)]);
  const sample=await decodeSample(file('tabla.wav'));
  assert.equal(sample.category,'perc');
  assert.equal(sample.root_midi,null);
  assert.equal(sample.detected_midi,69);
});

test('attack profile is aligned with a delayed onset and preserves stereo',()=>{
  const length=48000;
  const src = tone(220,.45);
  const padded = new Float32Array(length + src.length);
  padded.set(src,length);
  const [clean] = adaptSample([src],48000,'kick');
  const [left,right] = adaptSample([padded,padded.map(v=>-v)],48000,'kick');
  assert.deepEqual(left.subarray(length),clean);
  assert.ok(right.every((v,i)=>v===-left[i]));
});

test('file hints distinguish instrument names from tempo, range, drum machine and vocal text', async t=>{
  fakeDecoder(t,[tone(440,.7).subarray(0,4800)]);
  for (const [fileName,category] of [
    ['Bass Drum 01.wav','kick'],['Bass clarinet 01.wav','woodwinds'],['HandClap_808.wav','clap'],
    ['808_EggShaker.wav','shaker'],['organo_perc_C4.wav','keys'],['Dizi_flutter_C7.ogg','world'],
    ['vox_phrase_drop_the_bass.flac','vocal'],['S_oh_mf_As4.flac','choir'],['cajón.wav','perc'],
    ['sub_drop_140bpm.wav','fx'],['basso_LOOP_96bpm.wav','loop'],['violas-spic-g3.wav','strings'],
    ['ronzio notturno.wav','ambience'],['scatto-porta.wav','foley'],['trumpet_8.wav','brass'],
    ['Juno_sweep_pad.wav','pad'],['archivio.wav','synth'],
  ]) assert.equal((await decodeSample(file(fileName))).category,category,fileName);
});

test('seven levels follow real frequency, work across channels and survive a delayed start',async t=>{
  const channels = [tone(55)];
  fakeDecoder(t,channels);
  for(const [i,hz] of [30,55,90,150,300,900,4500].entries()){
    const src = tone(hz,.2);
    channels[0] = src;
    const {bands} = await decodeSample(file('timbro.wav'));
    assert.equal(bands.length,7);
    assert.ok(bands.every(n=>n>=-60 && n<=0));
    assert.equal(bands.indexOf(Math.max(...bands)),i);
    channels[1] = src.map(x=>-x);
    assert.deepEqual((await decodeSample(file('timbro.wav'))).bands,bands);
    channels.pop();
  }
  channels[0] = new Float32Array(144000);
  channels[0].set(tone(150,.5),96000);
  const {bands} = await decodeSample(file('timbro.wav'));
  assert.ok(bands[3]>-.1);
});

test('recompute colour from the transformed copy with no level change in the original',async t=>{
  const src=tone(55,.2), bright=tone(5500,.2);
  fakeDecoder(t,[src.map((v,i)=>v+bright[i])]);
  const s=await decodeSample(file('audio.wav'));
  const low=adaptedSample(s.wav,'bass','Basso');
  const top=adaptedSample(s.wav,'hat','Hi-hat');
  assert.ok(low.bands[1]>s.bands[1] && top.bands[6]>s.bands[6]);
  assert.ok(Math.abs(s.bands[1]-s.bands[6])<.2);
});

test('only resolve an octave ambiguity on a stable measured note and one compatible label', async t=>{
  const channels=[tone(220)];
  fakeDecoder(t,channels);
  const plain=await decodeSample(file('Organo_La4.flac'));
  assert.equal(plain.root_midi,57);
  const harmonic=tone(440,.6);
  channels[0]=tone(220,.7).map((v,i)=>v+harmonic[i]);
  const a=await decodeSample(file('Organo_La4.flac'));
  assert.equal(a.root_midi,69);
  assert.equal(a.pitch_hint,'octave');
  const b=await decodeSample(file('organo_C4.wav'));
  assert.equal(b.root_midi,null);
  assert.equal(b.pitch_hint,'conflict');
  assert.equal((await decodeSample(file('take_C4.wav'))).category,'synth');
  const both=await decodeSample(file('flute-A3-to-D4.wav'));
  assert.equal(both.root_midi,57);
  assert.equal(both.pitch_hint,undefined);
  const upper=tone(554.36,.4);
  channels[0]=tone(277.18,.5).map((v,i)=>v+upper[i]);
  assert.equal((await decodeSample(file('piano_Cs5.mp3'))).root_midi,73);
  channels[0].set(tone(220).subarray(0,12000));
  assert.equal((await decodeSample(file('piano_Cs5.mp3'))).root_midi,null);
});

test('a named shout stays vocal when pitched and explicit instrument names win',async t=>{
  fakeDecoder(t,[tone(220)]);
  for (const name of ['Urlo_01.wav','Grido take 2.wav','shout.wav','YELL.mp3']) {
    const sample=await decodeSample(file(name));
    assert.equal(sample.category,'vocal');
    assert.equal(sample.root_midi,57);
  }
  assert.equal((await decodeSample(file('Scream Lead.wav'))).category,'synth');
  assert.equal((await decodeSample(file('Urlo_loop.wav'))).category,'loop');
});

test('only the adapted copy gains headroom and the stereo ratio stays constant', () => {
  const input = tone(240, .98);
  const [left, right] = adaptSample([input, input.map(v => -.25*v)], 48000, 'kick');
  assert.ok(Math.abs(Math.max(...left.map(Math.abs)) - 10**(-.05)) < 1e-6);
  assert.ok(right.every((v,i) => v === -.25*left[i]));
  assert.deepEqual(input, tone(240, .98));
});

test('AIFF fallback preserves signed 24-bit PCM, stereo and chunk padding, rejects truncation', async t => {
  const original = globalThis.OfflineAudioContext;
  t.after(() => {
    if (original === undefined) delete globalThis.OfflineAudioContext;
    else globalThis.OfflineAudioContext = original;
  });
  globalThis.OfflineAudioContext = class {
    async decodeAudioData() { throw new Error('AIFF not native'); }
    createBuffer(numberOfChannels,length,rate) {
      assert.equal(rate,48000);
      const channels = Array.from({length:numberOfChannels},()=>new Float32Array(length));
      return {numberOfChannels,length,getChannelData:i=>channels[i]};
    }
  };
  const n = 1200, data = Buffer.alloc(64 + 6*n);
  data.write('FORM'); data.writeUInt32BE(data.length-8,4); data.write('AIFFANNO',8);
  data.writeUInt32BE(1,16); data.write('COMM',22); data.writeUInt32BE(18,26);
  data.writeUInt16BE(2,30); data.writeUInt32BE(n,32); data.writeUInt16BE(24,36);
  data.write('400ebb80000000000000',38,'hex');
  data.write('SSND',48); data.writeUInt32BE(8 + 6*n,52);
  for (let i=64; i<data.length; i+=6) {
    data.writeIntBE(-4194304,i,3);
    data.writeIntBE(2097152,i+3,3);
  }
  const input = {size:data.length,name:'hit.aiff',arrayBuffer:async()=>data.buffer.slice(data.byteOffset,data.byteOffset+data.length)};
  const wav = parseWav((await decodeSample(input)).wav);
  assert.ok(Math.abs(wav.channels[0][0]+.5)<1e-6);
  assert.ok(Math.abs(wav.channels[1][0]-.25)<1e-6);
  data.writeUInt32BE(n+1,32);
  await assert.rejects(decodeSample(input), /AIFF/);
});
