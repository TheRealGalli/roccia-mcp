import test from 'node:test';
import assert from 'node:assert/strict';
import {currentMaster,unchanged,referenceMonitor} from '../../../src/roccia_music/studio/web/js/riferimento.js';
import {matchingPrint,versionPrint} from '../../../src/roccia_music/studio/web/js/mix-auto.js';

const render={mix:'renders/v28/mix.wav',report:'renders/v28/report.json',stems:{voce:'renders/v28/stems/voce.wav'}};
test('only the opened project and version supply a complete master',()=>{
  const project={p:'a',versioni:[{nome:'v28',render},{nome:'v29'}]};
  const model={project:'a',version:'v28'},state={project,version:'v28'};
  assert.equal(currentMaster(state,model),render);
  assert.equal(currentMaster(state,{...model,project:'b'}),null);
  assert.equal(currentMaster({...state,version:'v29'},{...model,version:'v29'}),null);
  project.versioni[0].render={mix:'partial.wav'};
  assert.equal(currentMaster(state,model),null);
});
test('neutral playback survives a view change and restored Auto but not a trial or mix edit',()=>{
  const model={arr:{}}, state={model,dirty:false};
  const s={model,score:model.arr,layer:{},autoOn:true,live:new Map(),overrides:new Map(),mute:[],solo:[]};
  for (const view of ['tela','scolpisci','libreria']) assert.ok(unchanged({...state,view},s));
  for (const changes of [{autoOn:false},{model:{}},{solo:['drums']},{mute:['a']},{firstMix:{}},
    {live:new Map([['kick',{}]])},{monitorMix:[1,.8,1]},{phraseTrial:true},{libraryGroup:new Set(['bass'])}])
    assert.equal(unchanged(state,{...s,...changes}),false);
  assert.equal(unchanged({...state,voiceRec:{}},s),false);
  assert.ok(unchanged({...state,dirty:true},s));
  assert.equal(unchanged({...state,dirty:true},{...s,score:{}}),false);
});
test('a solo lead print retains timed pitch cues and rejects a different performance',()=>{
  const track={id:'voce',bus:'voce',stem:'take.wav',gain_db:-3,parts:[{from:2,to:8}],
    inserts:[{effect:'edit_audio',params:{edits:[{op:'pitch',semitones:-12,seconds:[4,5]}]}}]};
  const model={bpm:96,version:'v28',arr:{tracks:[track],meta:{production:{monitor_reference_db:{voce:0},voice:'take.wav'}}}};
  const print=versionPrint(model,render);
  assert.equal(print.version,'v28');
  const edited=structuredClone(model);
  const row=edited.arr.tracks[0];
  row.gain_db=2;
  assert.equal(matchingPrint(edited,{id:'voce',print}),row);
  row.inserts[0].params.edits[0].seconds=[6,7];
  assert.equal(matchingPrint(edited,{id:'voce',print}),null);
  model.arr.tracks.push({...track,id:'doppia'});
  assert.equal(versionPrint(model,render),null);
});
test('one synced reference with compressor offset, loop, handoff and fallback',()=>{
  const nodes=[];
  const param=()=>({cancelScheduledValues(){},setTargetAtTime(v){this.value=v;},
    setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;}});
  const gate={gain:param()},ctx={createGain:()=>({gain:param(),connect(){},disconnect(){}}),
    createBufferSource(){const n={connect(){},disconnect(){},start(...args){this.startArgs=args;},stop(){this.stopped=true;}};
      nodes.push(n);return n;}};
  const ref=referenceMonitor(ctx,gate,{},.006);
  const buf={duration:136};
  ref.sync(buf,12,40,[40,50],true);
  assert.deepEqual(nodes[0].startArgs,[12.006,40]);
  assert.equal(nodes[0].loopEnd,50);
  assert.equal(gate.gain.value,0);
  ref.sync(buf,12.2,40.2,[40,50]);
  assert.equal(nodes.length,1);
  ref.sync(null,13,41,null);
  assert.equal(gate.gain.value,1);
  assert.ok(nodes[0].stopped);
  ref.sync(buf,14,42,[40,50]);
  nodes[0].onended();
  assert.equal(gate.gain.value,0);
  ref.sync({duration:12},15,43,[40,50]);
  assert.equal(gate.gain.value,1);
});
