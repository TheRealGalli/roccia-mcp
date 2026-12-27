import test from 'node:test';
import assert from 'node:assert/strict';
import {
  brushAmount, localEdit, reviseStroke, revisedParams, zoneLevels, zoneLoop,
} from '../../../src/roccia_music/studio/web/js/forma-dsp.js';

function signal(numberOfChannels=1,length=48000,sampleRate=48000,sample=()=>0) {
  const x=Array.from({length:numberOfChannels},(_,c)=>Float32Array.from({length},(_,i)=>sample(i,c)));
  return {length,sampleRate,numberOfChannels,duration:length/sampleRate,getChannelData:i=>x[i]};
}
const ctx={createBuffer:signal};
const src=(amp=.2,frames=48000,hz=220)=>signal(1,frames,48000,i=>amp*Math.sin(i*2*Math.PI*hz/48000));
const near=(x,y,n=1e-5)=>assert.ok(Math.abs(x-y)<n,x+' != '+y);
function stroke(source,extra={}) {
  const params={tool:'volume',at:.25,radius:.05,tone:0,db:5,channel:'stereo',fadePct:60,mixPct:100,...extra};
  const b=signal(params.tool==='width'?2:1,source.length);
  const buffer=localEdit(source,b,params);
  return {origin:{buffer:source},params,buffer,history:[{name:'prior'},params],eq:[[80,-1,1]],fx:{steps:[]}};
}

test('revising a local stroke reinstates old PCM, retains history and changes only the new zone',()=>{
  const base=src(), a=stroke(base);
  const point={...a,parts:new Map([['A',a]])};
  const original=a.buffer.getChannelData(0).slice();
  const next=reviseStroke(ctx,point,{centerMs:710,radiusMs:30,db:-7,mixPct:75});
  const edited=next.buffer.getChannelData(0), source=base.getChannelData(0);
  assert.deepEqual(edited.slice(0,32000),source.slice(0,32000));
  assert.deepEqual(edited.slice(35800),source.slice(35800));
  assert.notDeepEqual(edited,source);
  assert.deepEqual(point.buffer.getChannelData(0),original);
  assert.equal(next.history.length,2);
  assert.deepEqual(next.history[0],{name:'prior'});
  assert.equal(next.history.at(-1),next.params);
  assert.equal(next.fx,a.fx);
  assert.equal(next.eq,a.eq);
  assert.equal(next.origin,a.origin);
  const again=reviseStroke(ctx,next,{db:5,mixPct:100,centerMs:250,radiusMs:50});
  assert.deepEqual(again.buffer.getChannelData(0),original);
  assert.equal(again.history.length,2);
});

test('linked sources retain their timing until explicitly moved, invalid center is atomic',()=>{
  const a=stroke(src()), b=stroke(src(.1,24000),{at:.75,radius:.2});
  const point={parts:new Map([['A',a],['B',b]])};
  const next=reviseStroke(ctx,point,{mixPct:25});
  assert.equal(next.parts.get('A').params.at,.25);
  assert.equal(next.parts.get('B').params.at,.75);
  assert.equal(next.parts.get('B').params.radius,.2);
  let allocations=0;
  assert.throws(()=>reviseStroke({createBuffer(){allocations++;}},point,{centerMs:650}),/centro/);
  assert.equal(allocations,0);
  assert.equal(b.params.at,.75);
  const moved=reviseStroke(ctx,point,{centerMs:125,radiusMs:25});
  assert.equal(moved.parts.get('A').params.at,.125);
  assert.equal(moved.parts.get('B').params.at,.25);
  assert.equal(moved.parts.get('B').params.radius,.05);
});

test('K-weighted comparison matches levels on short clips and multiple windows, protects silence and extreme boosts',()=>{
  for (const n of [1800,19200,23000,48000]) {
    const pair=zoneLevels(src(.2,n),src(.1,n));
    near(pair.trimDb,6.0206,.001);
    near(pair.matched[0]*2,pair.matched[1]);
    assert.equal(pair.raw[0],pair.raw[1]);
  }
  assert.equal(zoneLevels(src(.3),src(.001)).trimDb,12);
  assert.equal(zoneLevels(src(.001),src(.3)).trimDb,-12);
  assert.equal(zoneLevels(src(),src(0)).valid,false);
  assert.ok(zoneLevels(src(),src(.2,48000,6000)).trimDb < -2);
});

test('loop edits and full commits agree at clip edges, including mono widening, dynamics and padding',()=>{
  for (const tool of ['width','volume','clean','dynamics','tail','body','space']) {
    const base=src(.3), part=stroke(base,{tool});
    const patch={centerMs:20,radiusMs:80,fadePct:70,amount:90};
    const params=revisedParams(part,patch);
    if (tool!=='volume') near(brushAmount(params.db,params.tone),.9);
    const loop=zoneLoop(ctx,part,base,patch);
    assert.ok(loop.clips[0].length>=19200);
    const revised=reviseStroke(ctx,{parts:new Map([['A',part]])},patch);
    const expected=zoneLoop(ctx,revised,base);
    for(let i=0;i<loop.clips[1].numberOfChannels;i++) {
      const after=loop.clips[1].getChannelData(i);
      assert.deepEqual(after,expected.clips[1].getChannelData(i),tool);
      assert.ok(after.slice(loop.length).every(n=>n===0));
      near(after[loop.length-1],0);
    }
  }
});
