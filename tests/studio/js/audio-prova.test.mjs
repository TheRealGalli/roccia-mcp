import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createAudio } from '../../../src/roccia_music/studio/web/js/audio.js';
import { localLibrary, mergeLibrary } from '../../../src/roccia_music/studio/web/js/libreria-locale.js';

const param = () => ({ setTargetAtTime(v) { this.target = v; }, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
const node = () => ({ gain: param(), playbackRate: param(), connect() {}, disconnect() {} });

function fixture(t, event, readSound = async ref => ref, soundInfo) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const starts = [];
  class Context {
    currentTime = 0;
    state = 'running';
    sampleRate = 48000;
    createGain = node;
    createChannelSplitter = node;
    createChannelMerger = node;
    createAnalyser = () => ({ ...node(), frequencyBinCount:16, getFloatTimeDomainData(){}, getFloatFrequencyData(){} });
    createDynamicsCompressor = () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
    createBufferSource = () => ({
      ...node(), start(time, offset) { this.time = time; this.offset = offset; starts.push(this); },
      stop(time) { this.stopAt = time; },
    });
    async decodeAudioData() { return { duration: 2 }; }
  }
  globalThis.window = { AudioContext: Context };
  const state = { project: { p: 'p' } };
  const audio = createAudio({ state, services: { api: { readSound, soundInfo, readFile: readSound } }, set: patch => Object.assign(state, patch), emit() {}, on() {} });
  t.after(() => { audio.update(null); delete globalThis.window; });
  const track = { id: 'hit', kind: 'sound', ref: 'a.wav', root_midi: 60, events: [{ t: 0, note: 60, vel: 1, ...event }] };
  const model = { project: 'p', version: 'draft', barS: 2, bars: 4, stepS: .125, tracks: [track] };
  return { audio, starts, model };
}

test('live pitch and length agree with committed note duration even when seeking', async t => {
  const { audio, model, starts } = fixture(t, { durSteps: 10, max_s: .1 });
  await audio.load(model);
  audio.setLive('hit', { semis: -12, max_s: 2 });
  await audio.play(.25);
  const [v] = starts;
  assert.equal(v.playbackRate.value, .5);
  assert.equal(v.offset, .125);
  assert.ok(Math.abs(v.stopAt - v.time - 1.005) < 1e-8);
  audio.stop();
  audio.setLive('hit', null);
  const track = { ...model.tracks[0], max_s: 2, events: [{ t: 0, note: 48, durSteps: 10, max_s: 1.25 }] };
  await audio.load({ ...model, tracks: [track] });
  await audio.play(.25);
  assert.equal(starts.at(-1).stopAt, v.time + 1 + .005);
  assert.equal(starts.at(-1).offset, v.offset);
});

test('Esc restores the original scheduled tail without retriggering or moving the transport', async t => {
  const { audio, model, starts } = fixture(t, { max_s: .8 });
  await audio.load(model);
  await audio.play();
  const [v] = starts;
  const original = v.stopAt;
  const anchor = audio.transport;
  audio.setLive('hit', { max_s: .2, semis: 12 });
  assert.equal(v.stopAt, v.time + .2 + .005);
  audio.setLive('hit', null);
  assert.equal(v.stopAt, original);
  assert.equal(v.playbackRate.target, 1);
  assert.equal(starts.length, 1);
  assert.deepEqual(audio.transport, anchor);
});

test('a late sample cannot trigger a cancelled preview', async t => {
  const pending = Promise.withResolvers();
  const { audio, model, starts } = fixture(t, {}, () => pending.promise);
  audio.update(model);
  audio.setLive('hit', { semis: 2 });
  audio.playHit('hit');
  audio.setLive('hit', null);
  pending.resolve('a.wav');
  await flush();
  assert.equal(starts.length, 0);
  audio.playHit('hit');
  await flush();
  assert.equal(starts.length, 1);
});

test('waveform preview changes queued and tapped hits on one row, preserving project ref, pitch and cache', async t => {
  const calls = [];
  const { audio, model, starts } = fixture(t, { note: 72 }, async (ref, p) => {
    calls.push([ref, p]);
    return ref;
  });
  const ref = '../../suoni-miei/loops/xxx.wav';
  model.project = 'progetti/demo';
  model.tracks[0].ref = ref;
  model.tracks.push({ ...model.tracks[0], id: 'other', events: [] });
  await audio.load(model);
  const original = await audio.sample(ref);
  await audio.play();
  const anchor = audio.transport;
  const edited = { duration: original.duration, getChannelData() {} };
  assert.equal(audio.auditionBuffer('hit', edited), true);
  assert.equal(starts.at(-1).buffer, edited);
  assert.equal(starts.at(-1).playbackRate.value, 2);
  assert.equal(await audio.sample(ref), original);
  audio.playHit('other');
  audio.playHit('hit', 1, 48);
  await flush();
  assert.equal(starts.at(-2).buffer, original);
  assert.equal(starts.at(-1).buffer, edited);
  assert.equal(starts.at(-1).playbackRate.value, .5);
  assert.equal(audio.auditionBuffer('hit', null), true);
  assert.equal(starts.at(-1).buffer, original);
  audio.playHit('hit');
  await flush();
  assert.equal(starts.at(-1).buffer, original);
  assert.deepEqual(audio.transport, anchor);
  assert.deepEqual(calls, [[ref, model.project]]);
  assert.equal(model.tracks[0].ref, ref);
});

test('a different file on the same row drops the temporary buffer, and stems require the original duration', async t => {
  const { audio, model, starts } = fixture(t, {});
  await audio.load(model);
  const edit = { duration: .6, getChannelData() {} };
  assert.equal(audio.auditionBuffer('hit', edit), true);
  const track = { ...model.tracks[0], ref: 'parts/saved.wav' };
  await audio.load({ ...model, tracks: [track] });
  audio.playHit('hit');
  await flush();
  assert.equal(starts.at(-1).buffer, await audio.sample(track.ref));
  audio.update({ ...model, tracks: [{ ...track, kind: 'stem', loops: [] }] });
  assert.equal(audio.auditionBuffer('hit', edit), false);
  assert.equal(audio.auditionBuffer('hit', {...edit,duration:2}),true);
  assert.equal(audio.auditionBuffer('hit', null),true);
});

test('hover decode is shared with the next view and a long browse keeps song buffers', async t => {
  const calls = [];
  const { audio, model } = fixture(t, {}, async ref => { calls.push(ref); return ref; });
  await audio.load(model);
  const original = await audio.sample('a.wav');
  audio.warmSample('b.wav');
  const draft = await audio.sample('b.wav');
  assert.equal(await audio.sample('b.wav'), draft);
  assert.deepEqual(calls, ['a.wav', 'b.wav']);
  for (let n = 0; n < 100; n++) await audio.sample('hover-' + n);
  assert.equal(await audio.sample('a.wav'), original);
  assert.notEqual(await audio.sample('b.wav'), draft);
  assert.equal(calls.filter(s => s === 'b.wav').length, 2);
});

test('replacing one drag snapshot restores omitted axes on the existing voice', async t => {
  const { audio, model, starts } = fixture(t, { max_s: .9 });
  await audio.load(model);
  await audio.play();
  const [v] = starts, anchor = audio.transport;
  const original = v.stopAt;
  audio.setLive('hit', { max_s: .3, semis: 12 }, true);
  assert.equal(v.stopAt, v.time + .3 + .005);
  assert.equal(v.playbackRate.target, 2);
  audio.setLive('hit', { semis: 12 }, true);
  assert.equal(v.stopAt, original);
  assert.equal(v.playbackRate.target, 2);
  audio.setLive('hit', {}, true);
  assert.equal(v.playbackRate.target, 1);
  assert.equal(v.stopAt, original);
  assert.equal(starts.length, 1);
  assert.deepEqual(audio.transport, anchor);
});

test('multi-row activity follows the audible voices including temporary splits without new taps', async t => {
  const calls = [];
  const { audio, model } = fixture(t, { t: .05, max_s: .25 }, async ref => { calls.push(ref); return ref; });
  assert.equal(audio.sampleCached('a.wav'), null);
  assert.deepEqual(calls, []);
  const split = { ...model.tracks[0], id: 'hit.2' };
  model.tracks[0] = { ...model.tracks[0], events: [] };
  model.tracks.push(split);
  audio.update(model, new Map([['hit.2', 'hit']]));
  await audio.load();
  assert.equal(audio.sampleCached('a.wav'), await audio.sample('a.wav'));
  assert.equal(audio.sampleCached('missing.wav'), null);
  assert.deepEqual(calls, ['a.wav']);
  audio.ctx.createAnalyser = () => assert.fail('analyser allocated');
  await audio.play();
  assert.equal(audio.activity('hit'), 0);
  audio.ctx.currentTime = .12;
  assert.ok(audio.activity('hit') > 0);
  assert.equal(audio.activity('hit'), audio.activity('hit.2'));
  audio.setMute(['hit']);
  assert.equal(audio.activity('hit'), 0);
  audio.setMute([]);
  audio.ctx.currentTime = .4;
  assert.equal(audio.activity('hit'), 0);
  audio.stop();
  assert.equal(audio.activity('hit'), 0);
});

test('track EQ follows sound and stem edits without retriggering or duplicating filters', async t => {
  const { audio, model, starts } = fixture(t, {});
  const filters = [];
  audio.ctx.createBiquadFilter = () => {
    const f = { ...node(), Q: param(), frequency: param(),
      connect(to) { this.to = to; }, disconnect() { this.to = null; } };
    filters.push(f);
    return f;
  };
  model.tracks.push({ id: 'pad', kind: 'stem', ref: 'pad.wav', loops: [{bar: 0, toBar: 2}] });
  const arrange = eq => ({ ...model, arr: { tracks: [{ id: 'hit', eq }, { id: 'pad' }] } });
  const initial = arrange([[210, -3, .72]]);
  await audio.load(initial);
  assert.equal(filters.length, 1);
  const [first] = filters;
  assert.equal(first.type, 'peaking');
  assert.equal(first.gain.target, -3);
  assert.equal(first.Q.value, .72);
  assert.equal(first.frequency.value, 210);
  await audio.play();
  const anchor = audio.transport;
  const count = starts.length;
  assert.equal(count, 2);
  const trial = [[320, 4, .9], [6300, -6, 1]];
  audio.setLive('hit', { eq: trial }, true);
  assert.equal(first.frequency.target, 320);
  assert.equal(first.gain.target, 4);
  assert.equal(first.Q.target, .9);
  assert.equal(first.to, filters[1]);
  assert.equal(filters[1].gain.target, -6);
  audio.setLive('hit', { eq: [] }, true);
  assert.equal(first.gain.target, 0);
  assert.equal(filters[1].gain.target, 0);
  audio.setLive('hit', null);
  assert.equal(first.gain.target, -3);
  audio.setLive('hit', { eq: trial }, true);
  audio.update(arrange(trial));
  audio.setLive('hit', null);
  t.mock.timers.tick(130);
  assert.equal(first.to, filters[1]);
  assert.equal(first.gain.target, 4);
  assert.equal(filters.length, 2);
  audio.update(initial);
  t.mock.timers.tick(130);
  assert.equal(filters[1].to, null);
  assert.equal(first.gain.target, -3);
  assert.equal(first.frequency.target, 210);
  audio.setLive('pad', {eq: [[2800, 3, 1]]}, true);
  assert.equal(filters[2].gain.target, 3);
  assert.equal(first.gain.target, -3);
  audio.setLive('pad', {eq: null});
  assert.equal(filters[2].gain.target, 0);
  t.mock.timers.tick(130);
  assert.equal(filters[2].to, null);
  assert.equal(starts.length, count);
  assert.deepEqual(audio.transport, anchor);
});

test('cancelling during the original decode never doubles a substitute under a new layer', async t => {
  const pending = Promise.withResolvers();
  const { audio, model, starts } = fixture(t, {}, ref => ref === 'a.wav' ? pending.promise : Promise.resolve(ref));
  audio.update(model);
  await audio.audition('hit','b.wav');
  const sample = audio.sampleCached('b.wav');
  audio.playHit('hit');
  await flush();
  assert.equal(starts.at(-1).buffer, sample);
  audio.audition('hit', null);
  const child = {...model.tracks[0],id:'hit+2',ref:'b.wav'};
  audio.update({...model,tracks:[...model.tracks,child]},new Map([[child.id,'hit']]),true);
  pending.resolve('a.wav');
  await flush();
  audio.playHit('hit');
  await flush();
  assert.notEqual(starts.at(-1).buffer, sample);
  assert.equal(starts.at(-1).buffer, audio.sampleCached('a.wav'));
});

test('preview respects file-specific trim only on the same instrument', async t => {
  const { audio, model, starts } = fixture(t, {});
  const makeSource = audio.ctx.createBufferSource;
  audio.ctx.createBufferSource = () => {
    const src = makeSource();
    src.connect = g => { src.trim = g.gain.last; };
    return src;
  };
  const makeGain = audio.ctx.createGain;
  audio.ctx.createGain = () => {
    const node = makeGain();
    node.gain.setValueAtTime = v => { node.gain.last = v; };
    return node;
  };
  model.tracks[0].sound_gain_db = -12;
  await audio.load(model);
  await audio.audition('hit','b.wav');
  await audio.play(0);
  assert.equal(starts.at(-1).trim, 1);
  audio.stop();
  await audio.audition('hit','a.wav',{root_midi:59});
  await audio.play(0);
  assert.ok(Math.abs(starts.at(-1).trim-10**(-12/20))<1e-8);
});

test('Core and Live references share a point and a single pending decode across projects', async t => {
  const calls = [];
  const ref = 'pack:live/live/clap', old = 'pack:core/drums/clap';
  const sound = {ref, category:'drums', role:'clap', aliases:[old]};
  const bank = localLibrary({schema:'roccia.library/1', suoni:[sound]});
  const { audio } = fixture(t, {}, async id => { calls.push(id); return id; }, bank.lookup);
  const [a,b] = await Promise.all([audio.sample(old,'first'),audio.sample(ref,'second')]);
  assert.ok(a);
  assert.equal(a,b);
  assert.equal(audio.sampleCached('starter:drums/clap'),a);
  assert.equal(audio.sampleCached('pack:core-v1/drums/clap'),a);
  assert.deepEqual(calls,[old]);
  assert.equal(bank.map().totale,1);
  assert.deepEqual(bank.similar(old).simili,[]);
  assert.equal(bank.search(old).risultati[0].ref,ref);
});

test('direct catalog references win and imports cannot claim pack aliases', () => {
  const ref = 'pack:core/drums/clap', other = 'pack:core/fx/echo';
  const schema = 'roccia.library/1';
  const original = {ref,category:'drums'};
  const live = {ref:'pack:live/live/clap',category:'drums',aliases:[ref]};
  const upload = {ref:'../../suoni-miei/loops/voice.wav',file:'suoni-miei/loops/voice.wav',
    category:'vocal', licence:'own', aliases:[other]};
  for (const suoni of [[live,original],[original,live]]) {
    const bank = mergeLibrary({schema,suoni},{schema,suoni:[upload]});
    assert.equal(bank.lookup(ref),original);
    assert.equal(bank.lookup('starter:drums/clap'),original);
    assert.equal(bank.lookup(upload.ref),upload);
    assert.equal(bank.lookup(other),undefined);
  }
});

test('loop passes use the audible clock, never the automatic end-of-song repeat',async()=>{
  const {loopPass}=await import('../../../src/roccia_music/studio/web/js/audio.js');
  const tr={startSong:3,startCtx:5,loop:[4,6]};
  assert.equal(loopPass(5,tr),null);
  assert.equal(loopPass(6,tr),1);
  assert.equal(loopPass(8,tr),2);
  assert.equal(loopPass(16.2,tr),6);
  assert.equal(loopPass(11,{...tr,loop:null,repeat:[0,6]}),null);
});

test('sustained PCM replacement stays in phase and coalesces rapid updates', async t=>{
  const {audio,model,starts}=fixture(t,{});
  model.tracks[0]={id:'hit',kind:'stem',ref:'a.wav',loops:[{from:0,to:1}]};
  await audio.load(model);
  await audio.play();
  const v=starts[0];
  audio.ctx.currentTime=v.time+.05;
  const buffer={duration:2,getChannelData(){}};
  audio.auditionBuffer('hit',buffer);
  const next=starts.at(-1);
  assert.equal(next.buffer,buffer);
  assert.ok(audio.activeBuffers().has(buffer));
  assert.ok(audio.activeBuffers().has(v.buffer));
  v.onended();
  assert.ok(!audio.activeBuffers().has(v.buffer));
  assert.ok(Math.abs((next.time-v.time)-next.offset)<1e-6);
  assert.ok(Math.abs(v.stopAt-next.time-.006)<1e-6);
  audio.auditionBuffer('hit',buffer);
  assert.equal(starts.at(-1),next);
});

for (const trial of [true, false]) test('stem to instrument fades and chases the same row, phrase trial: ' + trial, async t => {
  const { audio, starts, model } = fixture(t);
  const stem = { id: 'hit', kind: 'stem', ref: 'stem.wav', loops: [{ bar: 0, toBar: 1 }] };
  await audio.load({ ...model, tracks: [stem] });
  const instrument = await audio.sample('a.wav');
  await audio.play(.25);
  const [original] = starts;
  const anchor = audio.transport;
  audio.ctx.currentTime = original.time + .03;
  audio.update(model, null, trial);
  assert.equal(starts.length, 2);
  const replacement = starts[1];
  assert.equal(replacement.buffer, instrument);
  assert.ok(original.stopAt > replacement.time && original.stopAt <= replacement.time + .05);
  assert.ok(Math.abs(replacement.offset - (.25 + replacement.time - original.time)) < 1e-8);
  assert.deepEqual(audio.transport, anchor);
});

test('orchestral palette and original survive the 32 MiB hover budget until released',async t=>{
  const {audio,model}=fixture(t);
  audio.ctx.decodeAudioData=async ref=>({duration:3,length:ref==='a.wav' ? 5000000 : 150000,numberOfChannels:2});
  await audio.load(model);
  const original=audio.sampleCached('a.wav');
  const refs=Array.from({length:41},(_,i)=>'pick'+i+'.wav');
  const drop=audio.pinAudition(['a.wav',...refs],'p');
  await Promise.all(refs.map(ref=>audio.prepareHover(ref,'p')));
  assert.ok(refs.every(ref=>audio.sampleCached(ref)));
  const draft={...model,tracks:refs.map((ref,i)=>({...model.tracks[0],id:'pick'+i,ref}))};
  audio.update(draft,null,true);
  await audio.prepareHover('extra.wav','p');
  assert.equal(audio.sampleCached('a.wav'),original);
  const second=audio.pinAudition(['a.wav',refs[0]],'p');
  drop();
  drop();
  assert.equal(audio.sampleCached('a.wav'),original);
  audio.update(model);
  second();
  assert.ok(refs.some(ref=>!audio.sampleCached(ref)));
  assert.equal(audio.sampleCached('a.wav'),original);
});

test('muting one lane on a shared vocal render borrows preview until unmuted', async t => {
  const { audio, model } = fixture(t, {});
  model.project = { p:'p', versioni:[{nome:'draft',render:{mix:'mix.wav',stems:{voce:'voices.wav'}}}] };
  for (const id of ['lead','double']) model.tracks.push({ id, bus:'voce', kind:'stem', ref:id+'.wav',
    loops:[{bar:0,t:0,toBar:1,lengthBars:1,gain:1}], events:[] });
  await audio.load(model);
  assert.equal(audio.engine,'render');
  audio.setMute(['double']);
  await flush();
  assert.equal(audio.engine,'anteprima');
  audio.setMute([]);
  await flush();
  assert.equal(audio.engine,'render');
  audio.setMode('anteprima');
  audio.setMute(['lead']);
  audio.setMute([]);
  assert.equal(audio.engine,'anteprima');
});

function delayedFrames(t) {
  let worker;
  const previous = globalThis.Worker;
  globalThis.Worker = class {
    postMessage() { worker = this; }
    terminate() {}
  };
  t.after(() => { if (previous) globalThis.Worker = previous; else delete globalThis.Worker; });
  return () => worker.onmessage();
}

test('a late UI frame recovers missed attacks without doubling a running vocal or pad', async t => {
  const tick = delayedFrames(t);
  const {audio, model, starts} = fixture(t, {max_s:2});
  model.tracks.push({id:'lead', kind:'stem', ref:'lead.wav', bus:'voce', loops:[{bar:0,toBar:1}]});
  model.tracks[0].events.push({...model.tracks[0].events[0],t:.25});
  await audio.load(model);
  await audio.play(0);
  assert.equal(starts.length,2);
  const at = audio.transport.startCtx;
  audio.ctx.currentTime = at + .45;
  tick();
  assert.equal(starts.length,3);
  assert.ok(Math.abs(starts[2].offset-.2)<1e-6);
  audio.ctx.currentTime = at + .9;
  tick();
  assert.equal(starts.length,3);
  assert.equal(starts[1].stopAt,undefined);
  audio.stop();
});

test('a stalled frame across a loop seam replaces the previous vocal pass once', async t => {
  const tick = delayedFrames(t);
  const {audio, model, starts} = fixture(t, {});
  model.tracks = [{id:'lead',kind:'stem',ref:'lead.wav',bus:'voce',loops:[{bar:0,toBar:1}]}];
  await audio.load(model);
  audio.setLoop([.1,.5]);
  await audio.play(.2);
  const at = audio.transport.startCtx;
  assert.equal(starts.length,1);
  audio.ctx.currentTime = at + .9;
  tick();
  assert.equal(starts.length,2);
  assert.ok(starts[0].stopAt<=starts[1].time+.006);
  assert.ok(Math.abs(starts[1].offset-.3)<1e-6);
  audio.ctx.currentTime = at + 1.2;
  tick();
  assert.equal(starts.length,2);
  audio.stop();
});

test('unloading a paused project stops a manual hit and clears the sample cache', async t => {
  const { audio, model, starts } = fixture(t, {});
  await audio.load(model);
  audio.playHit('hit');
  await flush();
  assert.equal(starts.length,1);
  assert.equal(audio.transport.playing,false);
  audio.ctx.currentTime=.1;
  audio.update(null);
  assert.ok(starts[0].stopAt<.15);
  assert.equal(audio.sampleCached('a.wav','p'),null);
});

test('filter commits reuse a queued phrase, but new notes and part timing reschedule it', async t=>{
  const { audio, model, starts } = fixture(t, { t:.06, durSteps:2, part:0 });
  model.arr={tracks:[{id:'hit',parts:[{}]}]};
  audio.ctx.createBiquadFilter=()=>({...node(),frequency:param(),Q:param()});
  await audio.load(model);
  await audio.play(0);
  const anchor=audio.transport;
  assert.equal(starts.length,1);
  for (let i=0;i<32;i++) {
    const next=structuredClone(model);
    next.arr.tracks[0].eq=Array.from({length:24},(_,j)=>[150+j*100,i%9+1,.8]);
    audio.update(next);
  }
  assert.equal(starts.length,1);
  assert.deepEqual(audio.transport,anchor);
  const next=structuredClone(model);
  next.tracks[0].events[0].note=72;
  audio.update(next);
  assert.equal(starts.length,2);
  assert.equal(starts.at(-1).playbackRate.value,2);
  const shorter={...next,arr:{tracks:[{id:'hit',parts:[{max_s:.08}]}]}};
  audio.update(shorter);
  assert.equal(starts.length,3);
  assert.ok(Math.abs(starts.at(-1).stopAt-starts.at(-1).time-.085)<1e-8);
  assert.deepEqual(audio.transport,anchor);
});

test('filter commits share group and subset readers until the outputs change', async t=>{
  const { audio, model }=fixture(t);
  let count=0;
  const create=audio.ctx.createAnalyser;
  audio.ctx.createAnalyser=()=>{ count++; return create(); };
  audio.ctx.createBiquadFilter=()=>({...node(),frequency:param(),Q:param()});
  model.tracks.push({...model.tracks[0],id:'extra'});
  await audio.load(model);
  audio.mixPeaks();
  const subset=audio.spectrum(['hit']);
  const baseline=count;
  assert.equal(baseline,4);
  for (let i=0;i<32;i++) {
    const next=structuredClone(model);
    next.tracks[0].eq=[[330,i%12+1,.7]];
    audio.update(next);
    audio.mixPeaks();
    assert.equal(audio.spectrum(['hit']),subset);
  }
  assert.equal(count,baseline);
  const voice={id:'extra',kind:'stem',bus:'voce',ref:'v.wav',loops:[]};
  audio.update({...model,tracks:[model.tracks[0],voice]});
  audio.mixPeaks();
  assert.equal(count,baseline+4);
  assert.notEqual(audio.spectrum(['hit']),subset);
});
