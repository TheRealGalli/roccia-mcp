import test from 'node:test';
import assert from 'node:assert/strict';
import {brushSettings, localEdit, matchDb, tools} from '../../../src/roccia_music/studio/web/js/forma.js';
import {saveSculpt, savedSculpt, sculptBlock, protectSteps} from '../../../src/roccia_music/studio/web/js/gesto.js';
import {assertLocks} from '../../../src/roccia_music/studio/web/js/protezioni.js';
import {splitHits} from '../../../src/roccia_music/studio/web/js/model-split.js';

function signal(g) {
  const x = Array.from({length:2},(_,c)=>Float32Array.from({length:48000},(_,i)=>g*Math.sin(.4*i+c)));
  return {length:48000,sampleRate:48000,numberOfChannels:2,getChannelData:c=>x[c]};
}
test('Modella defaults to the current source, 80 ms diameter leaves the rest untouched',()=>{
  assert.equal(brushSettings().explore,false);
  const a=signal(.04), b=signal(.02);
  assert.ok(Math.abs(matchDb(a,b)-6.0206)<.001);
  assert.equal(matchDb(a,signal(0)),0);
  assert.equal(matchDb(a,signal(.0001)),12);
  for(const tool of Object.keys(tools).filter(t=>t!=='auto')) {
    const params={at:.5,radius:.04,db:4,tone:.25,tool};
    localEdit(a,b,params);
    for(const c of [0,1]) {
      const left=a.getChannelData(c),right=b.getChannelData(c);
      assert.deepEqual(left.slice(0,22080),right.slice(0,22080),tool);
      assert.deepEqual(left.slice(25920),right.slice(25920),tool);
      assert.notDeepEqual(left,right,tool);
    }
    localEdit(a,b,{...params,db:0,tone:0});
    assert.deepEqual(a.getChannelData(0),b.getChannelData(0),tool);
  }
});
const sat={effect:'saturate',params:{drive:2}};
const gain={effect:'gain',params:{db:-1}};
const verb={effect:'reverb',params:{wet:.1}};
function score() {
  const a={bpm:120,sounds:{x:{file:'one.wav'}},tracks:[{id:'t',sound:'x',parts:[{hits:[[0,0,1,69],[0,2,1,70]]}]}]};
  saveSculpt(a,'t',[sat,verb],{locked:['saturate']});
  return a;
}
test('stable Forma block between foreign effects, stage locks and ambiguity',()=>{
  const a=score();
  a.tracks[0].inserts=[gain,{params:sat.params,effect:sat.effect},verb,gain];
  assert.equal(sculptBlock(a,'t').index,1);
  assert.equal(protectSteps(a,'t',[gain,verb]).at(-1).effect,'reverb');
  saveSculpt(a,'t',[{effect:'saturate',params:{drive:4}},verb]);
  assert.deepEqual(a.tracks[0].inserts,[gain,sat,verb,gain]);
  const b=splitHits(a,'t',[[0,0]]);
  assert.deepEqual(savedSculpt(b,'t-2'),[sat,verb]);
  assert.deepEqual(b.meta.roccia_rack['t-2'].locked,['saturate']);
  a.tracks[0].inserts.push(sat,verb);
  assert.equal(savedSculpt(a,'t'),null);
  assert.throws(()=>saveSculpt(a,'t',[gain]),/ambigua/);
});
test('a shared source, event, filter or protected processor cannot change by accident',()=>{
  const a=score();
  a.meta.roccia_locks={t:['notes','source','eq']};
  for(const edit of [b=>b.sounds.x.file='two.wav',b=>b.tracks[0].parts[0].hits[0][2]=.7,
    b=>b.tracks[0].automation=[{type:'lp',points:[[0,600]]}],
    b=>b.tracks[0].inserts[0].params.drive=3,b=>b.tracks=[]]) {
    const b=structuredClone(a);edit(b);
    assert.throws(()=>assertLocks(a,b),/bloccato/);
  }
  const b=structuredClone(a);
  b.tracks[0].gain_db=1; b.meta.roccia_locks.t=[];
  assertLocks(a,b);
});
