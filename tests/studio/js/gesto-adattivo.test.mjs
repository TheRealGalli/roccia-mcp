import test from 'node:test';
import assert from 'node:assert/strict';
import { gesture, liveSteps, saveSculpt, appendBells } from '../../../src/roccia_music/studio/web/js/gesto.js';
import { sourceTraits, groupTraits, adaptGesture, adaptControls, guardPeaks } from '../../../src/roccia_music/studio/web/js/adatta-gesto.js';
import { assertLocks } from '../../../src/roccia_music/studio/web/js/protezioni.js';

const sr=24000;
const signal=(fn,n=1)=>{
  const data=Array.from({length:n},(_,c)=>Float32Array.from({length:sr},(_,i)=>fn(i,c)));
  return {length:sr,sampleRate:sr,numberOfChannels:n,getChannelData:c=>data[c]};
};
const tone=(i,c)=>Math.cos(2*Math.PI*100*i/sr)*(c?-1:1);
const stroke=()=>gesture({family:'melody',x:.4,y:.8,band:0});
const effect=(fx,name)=>fx.steps.find(s=>s.effect===name).params;

test('Forma samples the actual interval, including sparse peaks, stereo and silence',()=>{
  const audio=signal((i,c)=>i>=sr/2 ? .5*tone(i,c) : 0,2);
  assert.equal(sourceTraits(audio,.1,.1),null);
  const a=sourceTraits(audio,.76,.1);
  assert.ok(Math.abs(a.peakDb+6.02)<.05 && Math.abs(a.crestDb-3.01)<.15);
  assert.ok(a.width>.99 && a.bands[0]>.6);
  audio.getChannelData=()=>{throw Error('second PCM read');};
  assert.deepEqual(sourceTraits(audio,.76,.1),a);
  const b=sourceTraits(signal(i=>i===91?.98:0));
  assert.ok(b.crestDb>40);
  const fx=stroke(), before=stroke();
  const result=adaptGesture(fx,b,{band:0,db:7});
  assert.ok(result.level<1 && result.report.trimDb<0);
  assert.ok(effect(fx,'compressor').attack_ms>effect(before,'compressor').attack_ms);
  assert.ok(effect(fx,'saturate').drive<effect(before,'saturate').drive);
  assert.ok(fx.eq[0][1]<before.eq[0][1]);
  assert.match(result.report.why,/Attacco/);
  const controls={attack:.6,drive:3,chorus:.1};
  assert.ok(adaptControls(controls,result).attack<controls.attack);
  assert.equal(controls.attack,.6);
  const wide=stroke();
  adaptGesture(wide,a,{band:0});
  assert.ok(effect(wide,'reverb').wet<effect(before,'reverb').wet);
  assert.ok(effect(wide,'compressor').ratio<effect(before,'compressor').ratio);
});

test('Peer overlap respects source energy, remains order independent, and never weakens a cut',()=>{
  const rows=['kick','bass'].map(id=>({id,family:id,buffer:signal(i=>.2*tone(i,0))}));
  const context=groupTraits(rows);
  assert.deepEqual(context,groupTraits(rows.toReversed()));
  const {traits,overlap}=context.get('bass');
  assert.ok(overlap[0]>context.get('kick').overlap[0]);
  assert.equal(groupTraits(rows.slice(0,1)).get('kick').overlap[0],0);
  const one=stroke(), group=stroke();
  adaptGesture(one,traits,{band:0});
  adaptGesture(group,traits,{band:0,overlap:overlap[0]});
  assert.ok(group.eq[0][1]<one.eq[0][1]);
  const cut=gesture({family:'bass',x:0,y:-1,band:0}), before=structuredClone(cut);
  const adjustment=adaptGesture(cut,traits,{band:0,overlap:1,db:-12,rack:false});
  assert.equal(adjustment.level,-12);
  assert.deepEqual(cut,before);
  assert.equal(adaptGesture(one,null,{band:0}),null);
});

test('Linked peak protection changes only the new delta inside the brush',()=>{
  const dry=signal((i,c)=>c ? .1 : .9,2), wet=signal((i,c)=>c ? .3 : 1.3,2);
  guardPeaks(dry,wet,{at:.5,radius:.1,db:.2,tone:.1,adaptive:{}});
  const l=wet.getChannelData(0), r=wet.getChannelData(1);
  assert.equal(l[5],Math.fround(1.3));
  assert.ok(l[sr/2]<=1 && l[sr/2]>.9);
  assert.ok(Math.abs((l[sr/2]-.9)-2*(r[sr/2]-.1))<1e-6);
  assert.equal(dry.getChannelData(0)[sr/2],Math.fround(.9));
});

test('Interactive gestures respect rack ordering, gain locks, bypass, stale inserts and vertex metadata',()=>{
  const arr={tracks:[{id:'one'}],meta:{roccia_locks:{one:['gain']},roccia_vertices:{one:{filters:[[12,3,1]]}}}};
  const before=stroke().steps;
  before[0].bypass=true;
  saveSculpt(arr,'one',before,{replace:true,locked:['compressor']});
  const next=liveSteps(arr,'one',gesture({family:'voice',x:.1,y:-.9,band:2}).steps);
  assert.equal(next[0].bypass,true);
  assert.deepEqual(next.slice(1,3),before.slice(1,3));
  const copy=structuredClone(arr);
  saveSculpt(copy,'one',next);
  assert.doesNotThrow(()=>assertLocks(arr,copy));
  assert.deepEqual(copy.tracks[0].inserts,next);
  arr.meta.roccia_locks.one.push('inserts');
  assert.deepEqual(liveSteps(arr,'one',next),[]);
  arr.meta.roccia_locks.one=[];
  arr.tracks[0].inserts.push(...before);
  assert.deepEqual(liveSteps(arr,'one',next),[]);
  const eq=[[12,3,1]];
  assert.deepEqual(appendBells(arr,'one',eq,[[80,1,1]]),[[80,1,1],...eq]);
});

test('A tiny silent selection ignores adjacent attacks and grouped overlaps follow the touched material',()=>{
  const pcm=signal(i=>i===sr/2?.9:0);
  assert.equal(sourceTraits(pcm,.501,.0002),null);
  const a=sourceTraits(pcm,.5,.0002);
  assert.ok(a && !a.sampled && a.durationMs<1);
  const before=groupTraits([{id:'here',traits:a},{id:'rest',traits:null,buffer:pcm}]);
  assert.equal(before.size,1);
  assert.deepEqual(before.get('here').overlap,[0,0,0,0]);
});

test('Mix gesture measures active placements at contact, respecting stem offset, transposition, silence and mute',async()=>{
  const {mixContext}=await import('../../../src/roccia_music/studio/web/js/mix-live.js');
  const {buildModel}=await import('../../../src/roccia_music/studio/web/js/model.js');
  const model=buildModel({bpm:120,bars:2,sounds:{pad:{file:'x.wav',root_midi:60}},tracks:[
    {id:'stem',stem:'s.wav',parts:[{from:0,to:2,offset_s:.5}]},
    {id:'pitch',sound:'pad',parts:[{hits:[[0,0,1,72]]}]},
  ]});
  const records=model.tracks.map(track=>({track,id:track.id,buffer:{
    ...signal(i=>i===Math.round((track.id==='pitch'?.42:.71)*sr)?.8:0),duration:1,
  }}));
  assert.equal(mixContext(records,{model},0).size,0);
  const heard=mixContext(records,{model},.2);
  assert.equal(heard.size,2);
  assert.equal(heard.get('stem').traits.durationMs,125);
  assert.equal(heard.get('pitch').traits.durationMs,250);
  assert.equal(mixContext(records,{model,playing:true},.2).size,0);
  assert.deepEqual([...mixContext(records,{model,mute:['stem']},.2).keys()],['pitch']);
  assert.deepEqual([...mixContext(records,{model,solo:['stem']},.2).keys()],['stem']);
});
