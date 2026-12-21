import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, edit } from '../../../src/roccia_music/studio/web/js/model.js';
import { mayOverlap, placements, reference, proposal } from '../../../src/roccia_music/studio/web/js/bilancia.js';
import { applyVoices } from '../../../src/roccia_music/studio/web/js/catena-voce.js';
import { voiceTakes } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { captureNode } from '../../../src/roccia_music/studio/web/js/registra.js';

const song = { bpm:120,bars:8,master:{ceiling_db:-2,lufs:-13},sounds:{k:{file:'test',root_midi:48}},
  tracks:[
    {id:'voce',bus:'voce',stem:'a.wav',gain_db:-3,eq:[[600,-2,1]],parts:[{from:2,to:6,length_bars:2}]},
    {id:'b',bus:'music',sound:'k',parts:[{hits:[[3,0,1,60,2]]}]},
    {id:'mute',bus:'drums',sound:'k',mute:true,parts:[]},
  ]};
const result = {masterDb:-2,tracks:[{id:'voce',deltaDb:3,eq:[[2200,1,.73]],pairedSeconds:1}]};

test('offline timing follows repeating vocal stems, note pitch and written note length',()=>{
  const m = buildModel(song);
  assert.deepEqual(placements(m.tracks[0],m,{duration:2}).map(h=>h.start),[4,8]);
  const [hit] = placements(m.tracks[1],m,{duration:2});
  assert.equal(hit.start,6);
  assert.equal(hit.rate,2);
  assert.equal(hit.dur,.25);
});

test('one application preserves manual EQ and quieter masters, and does not compound on reopening',()=>{
  const m = buildModel(song);
  const proposed = proposal(m,result);
  assert.equal(proposed.params.size,2);
  const saved = proposed.apply(structuredClone(song));
  assert.deepEqual(saved.master,song.master);
  assert.deepEqual(saved.tracks.map(t=>t.gain_db),[-2,-2,undefined]);
  assert.deepEqual(saved.tracks[0].eq,[[600,-2,1],[2200,1,.73]]);
  assert.equal(saved.tracks[0].stem,'a.wav');
  assert.equal(proposal(buildModel(saved),result).params.size,0);
  saved.tracks[0].gain_db = -4;
  assert.equal(reference(buildModel(saved))[0].gain_db,-4);
  const rm = edit.removeTrack(saved,'voce');
  assert.ok(!rm.meta.voice_mix.changes.some(c=>c.id==='voce'));
});

test('inactive takes survive processing and remain recoverable on reload',async()=>{
  const model = buildModel(song);
  let kept;
  const store = {state:{model,project:{p:'progetti/demo'}}, services:{
    api:{saveProcessed:async()=>({file:'wet.wav'})},audio:{sample:async()=>({})},
    actions:{apply:(_,fn)=>kept=fn(structuredClone(song))},
  }};
  await applyVoices(store,[model.tracks[0]],{},new AbortController().signal,()=>{},async()=>({}));
  assert.deepEqual(voiceTakes(JSON.parse(JSON.stringify(kept)),'voce').map(t=>t.stem),['a.wav','wet.wav']);
  assert.equal(kept.tracks[0].stem,'wet.wav');
  assert.equal(song.tracks[0].stem,'a.wav');
});

test('capture can still start on a browser that blocks an inline worklet',async()=>{
  const old = globalThis.AudioWorkletNode;
  globalThis.AudioWorkletNode = class {};
  try {
    const ctx={audioWorklet:{addModule:async()=>{throw new Error('module unavailable');}},createScriptProcessor:()=>({})};
    const node=await captureNode(ctx,()=>{},true);
    assert.equal(node.kind,'script');
  } finally {globalThis.AudioWorkletNode=old;}
});

test('skip irrelevant decodes without losing early reverse effects or long tails',()=>{
  const m = buildModel(song);
  const [stem,note] = m.tracks;
  assert.equal(mayOverlap(stem,m,0,4),false);
  assert.equal(mayOverlap(stem,m,12,13),true);
  assert.equal(mayOverlap(note,m,0,6),false);
  assert.equal(mayOverlap(note,m,6.25,8),false);
  assert.equal(mayOverlap(note,m,6.1,8),true);
  const aligned = buildModel({...song,tracks:[{...song.tracks[1],align_end:true}]});
  assert.equal(mayOverlap(aligned.tracks[0],aligned,0,6),true);
});
