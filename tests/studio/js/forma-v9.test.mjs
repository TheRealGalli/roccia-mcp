import test from 'node:test';
import assert from 'node:assert/strict';
import { localEdit, matchDb, brushParams, validateRack, tools } from '../../../src/roccia_music/studio/web/js/forma.js';

function signal(channels=2, sample=(i,c)=>.4*Math.sin(.28*i+c), rate=48000, length=24000) {
  const x = Array.from({length:channels},(_,c)=>Float32Array.from({length},(_,i)=>sample(i,c)));
  return {length,sampleRate:rate,numberOfChannels:channels,getChannelData:c=>x[c]};
}
const settings={at:.5,radius:.1,db:7,tone:0};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' != '+y);
function process(source,tool,params={},channels=source.numberOfChannels) {
  const target=signal(channels,()=>0,source.sampleRate,source.length);
  return localEdit(source,target,{...settings,tool,...params});
}

test('brush settings clamp invalid persisted data and isolate the per-tool controls',()=>{
  const values={light:5100,body:200};
  assert.deepEqual(brushParams({tool:'body',values,channel:'side',mixPct:-8,fadePct:1000}),
    {brushValue:200,channel:'side',mixPct:0,fadePct:100});
  assert.equal(brushParams({tool:'light',values}).brushValue,5100);
  assert.equal(brushParams({tool:'width',channel:'mid'}).channel,'stereo');
  assert.equal(brushParams({tool:'light',brushValue:NaN}).brushValue,3000);
});

test('Mid and Side targets preserve the opposite component and a single-channel edit preserves its neighbour',()=>{
  const original=signal(2,(i,c)=>.2*Math.sin(.24*i+.78*c));
  const l=original.getChannelData(0), r=original.getChannelData(1);
  for (const [channel,sign] of [['mid',-1],['side',1]]) {
    const edited=process(original,'volume',{channel});
    const left=edited.getChannelData(0), right=edited.getChannelData(1);
    assert.notDeepEqual(left,l);
    for(let i=0;i<original.length;i++) near(l[i]+sign*r[i],left[i]+sign*right[i]);
  }
  for(const [channel,other] of [['left',1],['right',0]]) {
    const edited=process(original,'body',{channel});
    assert.deepEqual(edited.getChannelData(other),original.getChannelData(other));
    assert.notDeepEqual(edited.getChannelData(1-other),original.getChannelData(1-other));
  }
});

test('mono widening creates true sides with an unchanged downmix and linked peak restraint',()=>{
  const mono=signal(1,i=>.96*Math.sin(.19*i));
  const wide=process(mono,'width',{},2);
  const a=wide.getChannelData(0), b=wide.getChannelData(1), src=mono.getChannelData(0);
  assert.notDeepEqual(a,b);
  for (let i=0;i<a.length;i++) {
    near((a[i]+b[i])*.5,src[i]);
    assert.ok(Math.max(Math.abs(a[i]),Math.abs(b[i]))<=1);
  }
  const original=process(mono,'width',{db:-15},2);
  assert.deepEqual(original.getChannelData(1),src);
  near(matchDb(mono,original),0);
});

test('edge fade moves between plateau and full-radius cosine without changing the exterior',()=>{
  const src=signal(1,()=>.1);
  const soft=process(src,'volume',{fadePct:100}).getChannelData(0);
  const sharp=process(src,'volume',{fadePct:10}).getChannelData(0);
  const partial=process(src,'volume',{fadePct:10,mixPct:30}).getChannelData(0);
  assert.ok(soft[10100]<sharp[10100]);
  near(soft[12000],sharp[12000]);
  near(partial[11900],.1+.3*(sharp[11900]-.1));
  assert.deepEqual(soft.slice(0,9600),src.getChannelData(0).slice(0,9600));
  assert.deepEqual(sharp.slice(14400),src.getChannelData(0).slice(14400));
  near(soft[9600],.1);
  // The last sample is half a frame inside a 240-sample fade.
  near(sharp[14399],.1+.5*(sharp[12000]-.1)*(1-Math.cos(Math.PI*.5/240)));
});

test('dynamics follow level and preserve the stereo ratio, cleanup attenuates only the quiet passages',()=>{
  const signalAt=level=>signal(2,(_,c)=>level/(c+1));
  const quiet=signalAt(.002), loud=signalAt(.3);
  const compressed=process(loud,'dynamics',{radius:.5});
  const l=compressed.getChannelData(0), r=compressed.getChannelData(1);
  assert.ok(l[12000]<.14);
  near(l[12000],r[12000]*2);
  near(process(quiet,'dynamics').getChannelData(0)[12000],.002);
  assert.ok(process(quiet,'clean').getChannelData(0)[12000]<.0002);
  near(process(loud,'clean',{radius:.5}).getChannelData(0)[12000],.3);
});

test('zero mix is an exact bypass and all tools stay finite on short and clipped edge zones',()=>{
  for (const tool of Object.keys(tools).filter(t=>t!=='auto')) {
    const src=signal(2,(i,c)=>Math.sin(.28*i+c),8000,256);
    assert.deepEqual(process(src,tool,{mixPct:0}).getChannelData(0),src.getChannelData(0));
    for (const at of [0,.5,1]) {
      const out=process(src,tool,{at,radius:.03,tone:.5});
      for (const c of [0,1]) assert.ok(out.getChannelData(c).every(v=>Number.isFinite(v) && Math.abs(v)<=1),tool);
    }
  }
});

test('rack preset validation rejects ambiguous or engine-only settings',()=>{
  const gain={effect:'gain',params:{db:-1.5}};
  assert.deepEqual(validateRack([gain]),[gain]);
  for (const preset of [[gain,gain],[{effect:'plugin'}],[{...gain,mix:.4}],[{...gain,bars:[0,1]}],
    [{...gain,params:{db:80}}],[{effect:'reverb'},gain]])
    assert.throws(()=>validateRack(preset));
});
