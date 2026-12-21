import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate } from '../../../src/roccia_music/studio/web/js/calibra-voce.js';

const sr = 24000;
const tone = (amp, f = 250, seconds = 1, rate = sr) =>
  Float32Array.from({ length: seconds * rate }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / rate));
const track = (id, x, opts = {}) => ({ id, buffer: { sampleRate:sr, numberOfChannels:1,
  getChannelData: () => x }, ...opts });
const base = [track('band', tone(.2))];
const near = (a,b,eps = .11) => assert.ok(Math.abs(a-b) < eps, a + ' expected near ' + b);

test('compare only simultaneous singing, respecting clip offset, project time and both faders', () => {
  const x = tone(.1,250,2);
  x.fill(0,0,sr);
  const y = tone(.8,250,2);
  y.set(tone(.2),sr);
  const clips = [{start:12,end:13.5,offset:.5}];
  const r = calibrate({voices:[track('A',x,{clips,db:-2})], backing:[track('band',y,{clips,db:-1})]});
  assert.equal(r.tracks[0].id,'A');
  assert.equal(r.tracks[0].activeSeconds,1);
  assert.equal(r.frames[0].time,12.5);
  assert.equal(r.frames.at(-1).time,13.45);
  near(r.voiceDb,-25);
  near(r.baseDb,-18);
  near(r.tracks[0].deltaDb,4);
  near(r.afterVoiceDb-r.afterBaseDb,-3);
  assert.equal(r.masterDb,0);
  assert.deepEqual(r.warnings,[]);
  assert.equal(x[0],0);
  assert.ok(x[sr+24] > .09);
});

test('two voices share headroom only where they overlap, even at different sample rates', () => {
  const a = track('a',tone(.1));
  const b = { id:'b',buffer:{sampleRate:48000,channels:[tone(.1,250,1,48000)]} };
  const pair = calibrate({ voices:[a,b], backing:base });
  // These are copies of one tone. The sum is 6 dB above either source.
  for (const t of pair.tracks) near(t.deltaDb,-3);
  near(pair.voiceDb,pair.baseDb);
  near(pair.afterVoiceDb-pair.afterBaseDb,-3);
  assert.equal(pair.overlapSeconds,1);
  const second = {start:1,end:2,offset:0};
  const solo = calibrate({ voices:[a,{...b, clips:[second]}],
    backing:[{...base[0],clips:[second,{start:0,end:1,offset:0}]}] });
  for (const t of solo.tracks) near(t.deltaDb,3);
  assert.equal(solo.frames.at(-1).time,1.95);
  assert.equal(solo.overlapSeconds,0);
});

test('backing clips mix in phase, preserve stereo energy and support grid velocity and playback rate', () => {
  const x = tone(.2), y = x.map(v => -v);
  const band = {id:'chords',buffer:{sampleRate:sr,channels:[x,y]},
    clips:[{start:0,end:.5,rate:2,gain:.5},{start:.5,end:1,rate:2,gain:.5}]};
  const r = calibrate({voices:[track('a',tone(.1))],backing:[band,band]});
  near(r.baseDb,-17);
  near(r.tracks[0].deltaDb,3);
  const silent = calibrate({voices:[track('a',tone(.1))],backing:[track('x',x),track('y',y)]});
  assert.equal(silent.baseDb,-96);
  assert.match(silent.warnings[0],/base/);
  assert.deepEqual(silent.tracks[0].eq,[]);
  assert.equal(silent.tracks[0].deltaDb,0);
});

test('empty takes, silence, low input and missing backing never trigger automatic gain', () => {
  for (const voices of [[],[track('A',tone(.1),{clips:[]})],[track('A',tone(0))],[track('A',tone(.002))]]) {
    const r = calibrate({voices, backing:base});
    assert.ok(r.warnings.length);
    assert.ok(r.tracks.every(t => !t.deltaDb && !t.eq.length && !t.pairedSeconds));
    assert.equal(r.masterDb,0);
    assert.equal(r.voiceDb <= -48,true);
  }
  const r = calibrate({voices:[track('A',tone(.1))],backing:[]});
  assert.match(r.warnings[0],/base/);
  assert.equal(r.tracks[0].pairedSeconds,0);
  assert.ok(r.frames.every(f => f.baseDb === -96 && f.afterBaseDb === -96));
  assert.equal(r.tracks[0].deltaDb,0);
});

test('input clipping is detected before averaging and never receives a boost', () => {
  const x = tone(.1);
  x[311] = 1;
  const r = calibrate({ voices:[track('A',x,{db:-6})], backing:base });
  assert.match(r.warnings[0],/clipping/);
  assert.equal(r.tracks[0].deltaDb,0);
  assert.deepEqual(r.tracks[0].eq,[]);
  assert.equal(x[311],1);
});

test('gain and presence are restrained. Master allowance is reflected on both A/B curves', () => {
  const loud = calibrate({voices:[track('A',tone(.8,2200))],backing:[track('band',tone(.85))]});
  assert.ok(loud.masterDb < 0);
  assert.ok(loud.peakDb + loud.masterDb <= -1.49);
  assert.ok(loud.tracks[0].eq[0][1] < 0);
  for (const f of loud.frames) {
    near(f.afterBaseDb, f.baseDb+loud.masterDb);
    near(f.afterVoiceDb, f.voiceDb+loud.tracks[0].deltaDb+loud.masterDb-1,.2);
  }
  const dark = calibrate({voices:[track('a',tone(.01))],backing:base});
  assert.deepEqual(dark.tracks[0].eq,[[2200,1.5,.73]]);
  assert.equal(dark.tracks[0].deltaDb,6);
  assert.equal(calibrate({voices:[track('a',tone(.8))],backing:[track('b',tone(.01))]}).tracks[0].deltaDb,-6);
});

test('worker-safe function, bounded display with silent gaps and no edits to input buffers', () => {
  const fn = Function('return (' + calibrate.toString() + ')')();
  const x = tone(.15), before = x.slice();
  const clips = Array.from({length:15},(_, i) => ({start:i*2,end:i*2+1,offset:0}));
  const mono = {id:'v',buffer:{channels:[x],sampleRate:sr},clips};
  const r = fn({ voices:[mono],backing:[mono] });
  assert.ok(r.frames.length > 10 && r.frames.length <= 96);
  assert.equal(r.tracks[0].activeSeconds,15);
  assert.ok(r.frames.every(f => f.time%2 < 1));
  assert.deepEqual(x,before);
});

test('paired duration excludes a cappella passages, master attenuation is capped and warns on remaining risk', () => {
  const loud = track('band',tone(.95),{clips:[{start:.5,end:1,offset:0}]});
  const r = calibrate({voices:[track('A',tone(.4))],backing:[loud,loud,loud]});
  assert.equal(r.tracks[0].activeSeconds,1);
  assert.equal(r.tracks[0].pairedSeconds,.5);
  assert.equal(r.masterDb,-6);
  assert.match(r.warnings.at(-1),/master/);
  near(r.afterBaseDb,r.baseDb-6);
});

test('different harmonies, opposite sides and cancelled copies have distinct stereo sums', () => {
  const x = tone(.1);
  const a = track('voce',x);
  const harmony = calibrate({voices:[a,track('voce-2',tone(.1,350))],backing:base});
  near(harmony.voiceDb,-20);
  assert.ok(harmony.tracks.every(t=>!t.deltaDb));
  const split = calibrate({voices:[{...a,pan:-1},track('voce-2',x,{pan:1})],backing:base});
  near(split.voiceDb,-23);
  near(split.afterVoiceDb-split.afterBaseDb,-3);
  assert.ok(split.tracks.every(t=>t.deltaDb===3));
  const inverted = calibrate({voices:[a,track('voce-2',x.map(n=>-n))],backing:[track('b',tone(.4))]});
  assert.equal(inverted.voiceDb,-96);
  assert.equal(inverted.afterVoiceDb,-96);
  assert.match(inverted.warnings.join(' '),/cancellano/);
  assert.ok(inverted.tracks.every(t=>!t.deltaDb && !t.eq.length));
});

test('half-overlap accounts for reinforcement on shared windows only', () => {
  const x = tone(.1);
  const r = calibrate({voices:[track('voce',x),track('voce-2',x,{clips:[{start:.5}]})],
    backing:[track('band',tone(.2,250,1.5))]});
  assert.equal(r.overlapSeconds,.5);
  near(r.afterVoiceDb-r.afterBaseDb,-3);
  near(r.frames[10].voiceDb-r.frames[0].voiceDb,6);
  assert.equal(r.frames[9].overlapTime,undefined);
  assert.equal(r.frames[10].overlapTime,.5);
  assert.equal(r.frames[20].overlapTime,undefined);
  assert.equal(r.frames.at(-1).end,1.5);
  assert.deepEqual(r.warnings,[]);
});

test('sparse vocals over room tone are measured, and the second lane keeps its number', () => {
  const x = tone(.0015,100,10);
  x.set(tone(.1,250,.4),4*sr);
  const r = calibrate({voices:[track('voce-2',x)],backing:[track('band',tone(.2,250,10))]});
  assert.equal(r.tracks[0].pairedSeconds,.4);
  assert.equal(r.firstPaired,4);
  near(r.tracks[0].deltaDb,3);
  assert.deepEqual(r.warnings,[]);
  const noise = tone(.0015,100,10);
  noise[4*sr]=.85;
  const quiet = calibrate({voices:[track('voce-2',noise)],backing:base});
  assert.match(quiet.warnings[0],/^Voce 2/);
  assert.equal(quiet.tracks[0].pairedSeconds,0);
});

test('an a cappella intro stays visible but does not bias the first listen or mean comparison', () => {
  const x = tone(.1);
  x.set(tone(.35,250,.5));
  const r = calibrate({voices:[track('a',x)], backing:[track('b',tone(.2),{clips:[{start:.5}]})]});
  assert.equal(r.firstPaired,.5);
  assert.equal(r.frames[0].time,0);
  assert.equal(r.frames[0].baseDb,-96);
  near(r.voiceDb,-23);
  near(r.baseDb,-17);
  near(r.afterVoiceDb-r.afterBaseDb,-3);
});

test('mono fast path matches two identical stereo channels with offsets, gain, overlaps and cuts', () => {
  for (const sampleRate of [24000,44100,48000]) {
    const x = tone(.12,180,1,sampleRate);
    x[7000]=1;
    const clips = [{start:.08,gain:.45,offset:.12},{start:.25,end:.68,offset:.02,gain:.26}];
    const run = channels => calibrate({voices:[{id:'voce',buffer:{sampleRate,channels},clips}],backing:base});
    assert.deepEqual(run([x]),run([x,x.slice()]));
  }
});
