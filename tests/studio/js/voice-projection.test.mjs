import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { stemBakePlan } from '../../../src/roccia_music/studio/web/js/model-split.js';
import { envelopeFromFile, planStem, stemPlacements, stemWindow } from '../../../src/roccia_music/studio/web/js/audio.js';
import { takePCM } from '../../../src/roccia_music/studio/web/js/take-montage.js';
import { changeClip, createVoiceLanes, voiceHit } from '../../../src/roccia_music/studio/web/js/tela-voce.js';
import { voiceClips, voiceLevels, projectVoice } from '../../../src/roccia_music/studio/web/js/voice-projection.js';
import { fitCam, telaLayout } from '../../../src/roccia_music/studio/web/js/vista-geo.js';

function song(parts, track={}, extra={}) {
  return buildModel({bars:8,bpm:240,tracks:[{id:'lead',stem:'a.wav',bus:'voice',parts,...track}],...extra});
}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,`${x} ≠ ${y}`);
function buffer(...channels) {
  return {sampleRate:1000,numberOfChannels:channels.length,duration:channels[0].length/1000,
    length:channels[0].length,getChannelData:i=>channels[i]};
}

test('sampler and vocal lane agree with the mixer’s ties-to-even loop period and natural tails',()=>{
  const model=song([{from:0,to:6}]);
  const t=model.tracks[0];
  const {clips,layers}=voiceClips(t,model,2.5);
  assert.equal(layers,2);
  assert.deepEqual(clips.map(c=>[c.from,c.to,c.until,c.layer]),[[0,2.5,2,0],[2,4.5,4,1],[4,6.5,6,0]]);
  const hits=planStem(stemPlacements(t.loops,1,2.5),2.5);
  assert.deepEqual(clips.map(c=>c.hit),hits);
  const arr=structuredClone(model.arr);
  changeClip(arr,{...clips[1],mode:'move'},{from:3,to:5.5,skip:0});
  assert.deepEqual(voiceClips(buildModel(arr).tracks[0],model,2.5).clips.map(c=>[c.from,c.to]),
    [[0,2.5],[3,5.5],[4,6.5]]);
});

test('trimmed repeats retain earlier overlaps when one clip is removed and respect the hard song end',()=>{
  const model=song([{from:0,to:6,length_bars:2,offset_s:.25}],{}, {end:{bar:5,tail_s:.2}});
  const t=model.tracks[0];
  const {clips}=voiceClips(t,model,3);
  assert.deepEqual(clips.map(c=>[c.from,c.to]),[[0,2.75],[2,4.75],[4,5.2]]);
  const arr=structuredClone(model.arr);
  changeClip(arr,clips[1],null);
  assert.deepEqual(voiceClips(buildModel(arr).tracks[0],model,3).clips.map(c=>[c.from,c.to]),
    [[0,2.75],[4,5.2]]);
  assert.deepEqual(stemBakePlan(model.arr,'lead',0,4,3).taglio,{inizio_s:.25,fine_s:2.25});
});

test('projected PCM reproduces the montage attack, release, offset, part trim and channel balance',()=>{
  const parts=[{from:.5,to:.52,offset_s:.003,gain_db:-6,length_bars:.02}];
  const model=song(parts,{gain_db:-3,pan:1});
  const t=model.tracks[0];
  const {hit}=voiceClips(t,model,.04).clips[0];
  const buf=buffer(new Float32Array(40).fill(1),new Float32Array(40).fill(-.5));
  const data={stride:10,rate:1000,frames:40,source:new WeakRef(buf),
    channels:[new Float32Array(4).fill(1),new Float32Array(4).fill(.5)]};
  const {peaks}=projectVoice(data,hit,voiceLevels(t),1,1000,0,20);
  const [,r]=takePCM({parts},buf,model,.5,.52);
  for (let i=0;i<20;i++) near(peaks[i],Math.abs(r[i])*10**(-3/20));
  const max=.5*10**(-9/20);
  near(peaks[0],0);
  near(peaks[1],max/4);
  near(peaks[10],max);
  near(peaks[18],max/3);
  near(peaks[19],0);
  assert.equal(stemWindow({start:.0015,dur:.009,fade:.004},1000,20).length,8);
});

test('a zoomed trim cannot leak a transient from outside its source range',()=>{
  const samples=new Float32Array(20);
  samples[1]=1; samples[9]=1; samples[6]=.3;
  const buf=buffer(samples);
  const data={stride:10,rate:1000,frames:20,source:new WeakRef(buf),channels:[new Float32Array([1,0])]};
  const {peaks}=projectVoice(data,{start:0,dur:.02,gain:1},voiceLevels({}),1,1000,5,4);
  assert.deepEqual(peaks,new Float32Array([0,.3,0,0]));
});

test('track and part gain plus sorted volume and balance automation drive dry peaks independently of the master',()=>{
  const model=song([{from:0,to:1}],{gain_db:-6,pan:-.5,automation:[
    {type:'volume',points:[[1,0],[0,-12]]},{type:'volume',points:[[0,-3]]},
    {type:'pan',points:[[0,0],[1,1]]}]},{master:{lufs:-6}});
  const levels=voiceLevels(model.tracks[0]);
  near(levels(.5,1,.2),.5*10**(-15/20));
  near(levels(1,1,.2),.1*10**(-9/20));
});

test('fractional stem start and offset distribute energy between only the occupied grid cells',()=>{
  const env=envelopeFromFile([1,0,.25],[{t:.75,gain:1,offset_s:.25,cutAt:2.75}],1,4);
  for (const [i,p] of [.25,.5,.25*.25].entries()) near(env[i],1+10*Math.log10(p)/48);
  near(env[3],0);
});

test('overlapping tails have separate canvas hit targets and gains follow new models without rereading PCM',async()=>{
  const parts=[{from:0,to:2,length_bars:1}];
  let model=song(parts);
  let reads=0;
  const buf=buffer(new Float32Array(1500).fill(.5));
  const services={audio:{sample:async()=>{reads++;return buf;}}};
  const L=telaLayout(model,1200,800);
  const ready=Promise.withResolvers();
  const draw=createVoiceLanes(ready.resolve);
  const regions=[], heights=[];
  const G={line(){},text(){},rect(x,y,w,h,ink,a){if(a===1)heights.push(h);}};
  const frame=()=>{
    regions.length=heights.length=0;
    draw(G,{L,cam:fitCam(L.total),st:{},regions,state:()=>({alpha:1})},model,services,null);
  };
  frame();
  await ready.promise;
  frame();
  assert.equal(regions.length,2);
  for (const [i,r] of regions.entries()) {
    const x=L.gridL+L.gridW*1.25/model.bars;
    assert.equal(voiceHit(regions,x,(r.top+r.bottom)/2).from,i);
  }
  const before=Math.max(...heights);
  model=song(parts,{gain_db:-6});
  frame();
  near(Math.max(...heights)/before,10**(-6/20));
  assert.equal(reads,1);
});

test('a live stem that arrives after its draft replaces a failed waveform before a revision change',async()=>{
  const model=song([{from:7,to:8,length_bars:1}]);
  const L=telaLayout(model,1200,800);
  const regions=[];
  let buf,ready=Promise.withResolvers();
  const services={audio:{
    sampleCached:()=>buf,
    sample:async()=>{if (!buf) throw Error('writing'); return buf;},
  }};
  const draw=createVoiceLanes(()=>ready.resolve());
  const G={line(){},text(){},rect(){}};
  const frame=()=>{
    regions.length=0;
    draw(G,{L,cam:fitCam(L.total),st:{},regions,state:()=>({alpha:1})},model,services,null);
  };
  frame();
  await ready.promise;
  ready=Promise.withResolvers();
  buf=buffer(new Float32Array(1500).fill(.25));
  frame();
  await ready.promise;
  frame();
  assert.equal(regions[0].seconds,1.5);
  assert.equal(regions[0].to,8);
});
