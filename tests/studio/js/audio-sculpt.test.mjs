import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createAudio } from '../../../src/roccia_music/studio/web/js/audio.js';
import { saveSculpt } from '../../../src/roccia_music/studio/web/js/gesto.js';
import { chainLines } from '../../../src/roccia_music/studio/web/js/catena-suono.js';

const steps = [
  {effect:'saturate',params:{drive:3}},
  {effect:'compressor',params:{threshold_db:-23,ratio:4,attack_ms:12,release_ms:150}},
  {effect:'gain',params:{db:-2}},
  {effect:'reverb',params:{room:.35,hp:245,damping:.55,wet:.2}},
];

async function rig(t, saved = false) {
  t.mock.timers.enable({apis:['setTimeout']});
  const nodes = [], starts = [];
  const param = () => ({ value:1, setTargetAtTime(v){this.target=v;},
    setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){} });
  function node(kind='gain') {
    const n={kind,gain:param(),outputs:new Set(),connect(a){this.outputs.add(a);},
      disconnect(a){if (a) assert.ok(this.outputs.delete(a)); else this.outputs.clear();}};
    nodes.push(n);
    return n;
  }
  class Context {
    currentTime=0;
    state='running';
    sampleRate=44100;
    destination={};
    createGain=()=>node();
    createChannelSplitter=()=>node('split');
    createChannelMerger=()=>node('merge');
    createDelay=()=>Object.assign(node('delay'),{delayTime:param()});    createAnalyser=()=>Object.assign(node('analyser'),{getFloatTimeDomainData:x=>x.fill(.25)});
    createWaveShaper=()=>node('shape');
    createConvolver=()=>node('conv');
    createBuffer=(_,length,sr)=>({length,sampleRate:sr,getChannelData:()=>new Float32Array(length)});
    createDynamicsCompressor=()=>Object.assign(node('comp'),{threshold:param(),attack:param(),ratio:param(),release:param(),knee:param()});
    createBiquadFilter=()=>Object.assign(node('filter'),{frequency:param(),Q:param()});
    createBufferSource=()=>Object.assign(node('source'),{playbackRate:param(),start(){starts.push(this);},stop(){}});
    async decodeAudioData(){return {duration:2};}
  }
  globalThis.window={AudioContext:Context};
  const state={project:{p:'p'},mode:'anteprima'};
  const audio=createAudio({state, services:{api:{readSound:async ref=>ref}},set:p=>Object.assign(state,p),emit(){},on(){}});
  const tracks=Array.from({length:46},(_,i)=>({id:'s'+i,ref:'a.wav',kind:'sound',events:[]}));
  const arr={tracks:structuredClone(tracks)};
  if (saved) saveSculpt(arr,'s0',steps);
  await audio.load({arr,tracks,bars:1,barS:2,stepS:.125,project:'p',version:'a'});
  t.after(()=>{ audio.update(null); delete globalThis.window; });
  return { audio, tracks, starts, nodes, of:kind=>nodes.filter(n=>n.kind===kind) };
}
const next = n=>[...n.outputs][0];

test('46 idle strips allocate no inserts, sounding strips share two rooms after the mute fader',async t=>{
  const {audio, tracks, starts, nodes, of}=await rig(t);
  for (const tr of tracks) audio.setLive(tr.id,{sculpt:steps},true);
  assert.equal(of('comp').length,1); // master only
  assert.equal(of('conv').length,0);
  audio.playHit('s0'); audio.playHit('s1');
  await flush();
  assert.equal(starts.length,2);
  assert.equal(of('comp').length,3);
  assert.equal(of('conv').length,2);
  const [short,long]=of('conv');
  assert.equal(short.buffer.sampleRate,44100);
  assert.ok(short.buffer.length<long.buffer.length);
  const pre=next(of('merge')[0]), shaper=next(pre), post=next(shaper), compressor=next(post);
  assert.equal(shaper.kind,'shape');
  assert.ok(Math.abs(shaper.curve[2049]*2048*pre.gain.value*post.gain.value-1)<.0001);
  assert.equal(compressor.threshold.value,-23);
  assert.equal(compressor.attack.value,.012);
  assert.equal(compressor.release.value,.15);
  const trim=next(compressor);
  assert.equal(trim.gain.value,10**(.6*-23*(1-1/4)/20));
  assert.equal(next(trim).gain.value,10**(-2/20));
  const output=next(next(next(trim)));
  const hp=[...output.outputs].find(n=>n.type==='highpass');
  assert.equal(hp.frequency.value,245);
  const lp=next(hp);
  const [small,big]=[...lp.outputs];
  assert.ok(small.gain.value>big.gain.value);
  const count=nodes.length;
  const changed=structuredClone(steps);
  Object.assign(changed[3].params,{room:.9,damping:.8});
  audio.setLive('s0',{sculpt:changed},true);
  assert.ok(small.gain.target<big.gain.target);
  assert.ok(lp.frequency.target<lp.frequency.value);
  assert.equal(nodes.length,count);
  audio.setMute(['s0']);
  assert.equal(output.gain.target,0);
  audio.setMute([]);
  assert.equal(output.gain.target,1);
  audio.setSolo(['s1']);
  assert.equal(output.gain.target,0);
  assert.equal(next(short).gain.target,1);
  audio.setMute(['s1']);
  assert.equal(next(short).gain.target,0);
  audio.setLive('s0',null);
  audio.setLive('s1',null);
  t.mock.timers.tick(150);
  for (const n of [short,long,pre,shaper,post,compressor,trim,hp,lp]) assert.equal(n.outputs.size,0);
  assert.equal(next(of('merge')[0]),output);
});

test('saved chain resumes after cancelling a trial and survives changes to the existing EQ',async t=>{
  const {audio, of}=await rig(t,true);
  audio.playHit('s0');
  await flush();
  assert.deepEqual(chainLines(audio.stripAt('s0',0)).slice(-4).map(s=>s.name),
    ['Saturazione','Compressore','Compensazione','Riverbero']);
  const comp=of('comp')[1];
  audio.setLive('s0',{eq:[[250,1,.6]],sculpt:steps},true);
  assert.equal(of('comp')[1],comp);
  assert.ok(comp.outputs.size);
  audio.setLive('s0',{sculpt:[]},true);
  assert.deepEqual(audio.stripAt('s0',0).sculpt,[]);
  audio.setLive('s0',null);
  t.mock.timers.tick(180);
  assert.equal(comp.outputs.size,0);
  assert.deepEqual(audio.stripAt('s0',0).sculpt,steps);
  assert.equal(of('comp').filter(c=>c.outputs.size).length,2);
  audio.update(null);
  assert.ok(of('conv').every(c=>!c.outputs.size));
});

test('headphone gains scale live strip outputs and wet send once, respect Solo, and leave the take unchanged',async t=>{
  const {audio,tracks,of}=await rig(t);
  const vocal=(i,role)=>({...tracks[i],kind:'stem',ref:'v'+i+'.wav',bus:'voce',role,
    loops:[{bar:0,toBar:1}],automation:[{type:'reverb',points:[[0,.25],[1,.25]]}]});
  const rows=[tracks[0],vocal(1,'lead'),vocal(2,'double')];
  const arr={tracks:rows};
  const before=structuredClone(arr);
  await audio.load({arr,tracks:rows,bars:1,barS:2,stepS:.125,project:'p',version:'a'});
  const [beat,lead,dub]=of('merge').slice(0,3).map(next);
  const send=of('gain').find(n=>n.gain.target===.25);
  audio.setMonitorMix([-9,3,-6]);
  assert.equal(beat.gain.target,10**(-9/20));
  assert.equal(lead.gain.target,10**(3/20));
  assert.equal(dub.gain.target,10**(-6/20));
  assert.equal(send.gain.target,.25*lead.gain.target);
  audio.setSolo(['s0']);
  assert.equal(lead.gain.target,0);
  assert.equal(send.gain.target,0);
  audio.setSolo([]);
  assert.equal(lead.gain.target,10**(3/20));
  audio.setLive('s1',{gain_db:-4});
  assert.equal(lead.gain.target,10**(3/20));
  audio.setMonitorMix([0,0,0]);
  assert.deepEqual([beat,lead,dub].map(n=>n.gain.target),[1,1,1]);
  assert.deepEqual(arr,before);
});

test('Auto EQ and compression live before the sculpt strip and bypass without changing it',async t=>{
  const {audio,tracks,of}=await rig(t);
  const lead={...tracks[1],kind:'stem',ref:'lead.wav',bus:'voce',role:'lead',loops:[]};
  const rows=[tracks[0],lead];
  await audio.load({arr:{tracks:rows},tracks:rows,bars:1,barS:2,stepS:.125,project:'p',version:'a'});
  const report={id:lead.id,stem:lead.ref,settings:{hp_hz:85,eq:[[590,-3,2]],master_trim_db:-1,
    compressor:{ratio:2.5,threshold_db:-21,attack_ms:9,release_ms:110,knee_db:5,compensation_db:-6}}};
  audio.setMonitorMix([0,0,0],report);
  const [hp,bell]=of('filter'), comp=of('comp')[1];
  assert.equal(hp.frequency.value,85);
  assert.equal(next(hp),bell);
  assert.equal(bell.gain.value,-3);
  assert.equal(next(bell),comp);
  assert.equal(comp.threshold.value,-21);
  assert.equal(next(comp).gain.value,10**(-6/20));
  const trim=next(comp);
  audio.setLive(lead.id,{eq:[[3000,2,1]]});
  assert.equal(next(trim).frequency.value,3000);
  audio.setMonitorMix([-4,2,0],report);
  assert.equal(of('comp').length,2);
  audio.setMonitorMix([0,0,0]);
  for (const node of [hp,bell,comp,trim]) assert.equal(node.outputs.size,0);
  assert.ok(of('filter')[2].outputs.size);
});

import { vocalPlan } from '../../../src/roccia_music/studio/web/js/auto-voce.js';
test('Auto uses a post-fader vocal tap, and reset detaches the whole rack including returns and master',async t=>{
  const {audio,tracks,of}=await rig(t);
  const lead={...tracks[1],kind:'stem',ref:'lead.wav',bus:'voce',role:'lead',loops:[]};
  const rows=[{...tracks[0],bus:'music'},lead];
  const model={arr:{tracks:rows},tracks:rows,bars:1,barS:2,stepS:.125,project:'p',version:'a',genre:'reggaeton',bpm:96};
  await audio.load(model);
  const report=vocalPlan({id:lead.id,stem:lead.ref,track_db:0,voice_db:-24,base_db:-14,range_db:12,high_pct:4,
    settings:{hp_hz:75,eq:[[590,-3,2]],master_trim_db:-2}},model);
  const master=audio.masterIn;
  const paths=()=>of('gain').filter(n=>n.outputs.has(master));
  const before=paths();
  for (let i=0;i<2;i++) {
    audio.setMonitorMix([-5,2,0],report);
    assert.equal(of('delay').filter(n=>n.outputs.size).length,2);
    assert.equal(audio.voiceTrail(lead.id,.5).data.peaks.at(-1),.25);
    assert.equal(audio.voiceTrail(rows[0].id,.5),null);
    assert.equal(paths().length,before.length-1);
    audio.setMonitorMix([0,0,0]);
    assert.deepEqual(paths(),before);
    assert.equal(audio.voiceTrail(lead.id,.5),null);
    for(const n of [...of('delay'),...of('conv')]) assert.equal(n.outputs.size,0);
  }
});

import {mixChanges, mixLayer, matchingPrint} from '../../../src/roccia_music/studio/web/js/mix-auto.js';
import {buildModel} from '../../../src/roccia_music/studio/web/js/model.js';
test('Auto bypass removes only the production pass and keeps the manual sculpt, EQ, automation and new gain',async t=>{
  const {audio}=await rig(t);
  const manual={type:'volume',points:[[0,-1],[1,-1]]};
  const dry={bars:1,bpm:120,tracks:[
    {id:'s0',bus:'music',stem:'a.wav',parts:[],gain_db:1,automation:[manual]},
    {id:'v',bus:'voce',stem:'v.wav',parts:[{from:0,to:1}]}]};
  const arr=structuredClone(dry);
  arr.tracks[0].gain_db=-11;
  arr.tracks[0].automation.push({type:'volume',points:[[0,-2],[1,-2]]});
  arr.tracks[1].eq=[[400,-3,1]];
  const production={from:'v1',voice:'v.wav',monitor_reference_db:{base:-12,voce:2},
    changes:mixChanges(dry,arr),print:{version:'v2',bpm:120,track:structuredClone(arr.tracks[1])}};
  arr.meta={production};
  const layer=mixLayer(buildModel(arr));
  assert.equal(matchingPrint(buildModel(arr),layer),null); // EQ already included in print
  saveSculpt(arr,'v',steps);
  arr.tracks[1].eq.push([3500,2,.8]);
  arr.tracks[0].gain_db-=1;
  const model=buildModel(arr,{project:'p',version:'a'});
  assert.equal(matchingPrint(model,layer),null);
  const original=structuredClone(arr);
  await audio.load(model);
  audio.setMonitorMix([-12,2,0],null,layer,true);
  assert.equal(audio.stripAt('s0',0).gdb,-12);
  assert.ok(Math.abs(audio.stripAt('s0',0).vol-10**(-3/20))<1e-6);
  audio.setMonitorMix([0,0,0],null,layer,false);
  assert.equal(audio.stripAt('s0',0).gdb,0);
  assert.equal(audio.stripAt('s0',0).vol,10**(-1/20));
  assert.deepEqual(audio.stripAt('v',0).eq,[[3500,2,.8]]);
  assert.deepEqual(audio.stripAt('v',0).sculpt,steps);
  assert.deepEqual(arr,original);
});

test('a later Suono strip follows the vocal print until the source, timing or AI chain changes',()=>{
  const t={id:'lead',stem:'lead.wav',bus:'voce',parts:[{from:0,to:1}],inserts:[{effect:'gain',params:{db:2}}]};
  const layer={id:t.id,print:{bpm:110,track:structuredClone(t)}};
  const arr={tracks:[t],bpm:110,bars:1};
  saveSculpt(arr,t.id,steps);
  t.eq=[[3200,2,1]];
  t.gain_db=-1;
  assert.ok(matchingPrint(buildModel(arr),layer));
  t.parts[0].from=.25;
  assert.equal(matchingPrint(buildModel(arr),layer),null);
  t.parts[0].from=0;
  t.inserts[0].params.db=3;
  assert.equal(matchingPrint(buildModel(arr),layer),null);
});

test('one saturation gesture shares a curve across all 46 rows without changing earlier parameters',async t=>{
  const {audio, tracks, of}=await rig(t);
  const drive=value=>({bake:{effetto:'saturate',parametri:{drive:value}}});
  for (const row of tracks) audio.setLive(row.id,drive(3),true);
  const shapes=of('shape').slice(1); // omit the master
  assert.equal(shapes.length,46);
  const original=shapes[0].curve;
  assert.ok(shapes.every(s=>s.curve===original));
  const sample=original[3072];
  audio.setLive(tracks[0].id,drive(6),true);
  assert.notEqual(shapes[0].curve,original);
  assert.notEqual(shapes[0].curve[3072],sample);
  assert.equal(shapes[1].curve[3072],sample);
  audio.setLive(tracks[1].id,{bake:{effetto:'bitcrush',parametri:{bits:3}}},true);
  assert.equal(shapes[1].curve[3072],.5);
});
