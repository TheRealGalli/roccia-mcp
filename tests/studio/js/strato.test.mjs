import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { soundPlan } from '../../../src/roccia_music/studio/web/js/selezione-suono.js';
import { projectLayers } from '../../../src/roccia_music/studio/web/js/strato.js';

function draft(parts, selection, extra = {}, duration = .25) {
  const track = { id:'base', sound:'a', role:'kick', gain_db:16, parts, ...extra };
  const arr = { bpm:120, bars:8, tracks:[track], sounds:{a:{file:'a.wav',root_midi:60}}, sidechain:{from:['base']} };
  const before = JSON.stringify(arr);
  const model = buildModel(arr);
  const clip = {duration:6, numberOfChannels:1, sampleRate:100, length:600, getChannelData:()=>new Float32Array(600).fill(.8)};
  const result = projectLayers(model, soundPlan(arr,'base',selection), selection, 'b.wav',
    {root_midi:60, role:'choir',licence:'CC0'}, clip, () => duration);
  assert.equal(JSON.stringify(arr),before);
  assert.deepEqual(result.arr.tracks[0],track);
  assert.deepEqual(result.arr.sidechain,arr.sidechain);
  assert.equal(result.arr.sounds['base+2'].licence,'CC0');
  const added = buildModel(result.arr).byId.get('base+2');
  assert.equal(added.role,'choir');
  assert.ok(added.gain_db <= -15);
  return added;
}

test('layers keep patterns, velocity, pitch and actual tails without inheriting a boost', () => {
  const layer = draft([{pattern16:'xogx',from:0,to:2,note:72}]);
  assert.equal(layer.parts[0].pattern16,'xogx');
  assert.equal(layer.events.length,8);
  assert.deepEqual(layer.events.slice(0,3).map(e=>e.vel),[1,.78,.45]);
  assert.ok(layer.events.every(e => e.max_s === .125 && e.note === 72));
});

test('a chord, written holds, a shorter gate and reverse hits survive together', () => {
  const one = draft([{hits:[[0,0,1,60],[0,0,1,72],[0,4,.8,72,8],[0,5,.3]]},
    {hits:[[1,0,1]],max_s:.07},{hits:[[2,0,1]],align_end:true}]);
  assert.deepEqual(one.events.map(e=>e.max_s),[.25,.125,1,.25,.07,null]);
  assert.ok(one.events[5].align_end);
  assert.ok(one.gain_db <= -21);
});

test('when only one hit is doubled its original choke still ends at the unselected hit', () => {
  const layer = draft([{hits:[[0,0,1],[0,1,.4]]}], {tracks:['base'],scope:'colpo',hits:[{track:'base',bar:0,step:0}]},{choke:true});
  assert.deepEqual(layer.events.map(e=>e.max_s),[.125]);
});

test('a pitched layer follows the key where a percussion part has no written note', () => {
  const arr = { key:'La minore', bpm:120, bars:8, tracks:[{id:'a',sound:'a',parts:[{hits:[[0,0,.8],[0,2,.7,68]]}]}], sounds:{a:{file:'a.wav'}} };
  const make = category => buildModel(projectLayers(buildModel(arr),soundPlan(arr,'a'),null,'new.wav',
    {root_midi:60.07,category},{duration:1},()=>.23).arr).byId.get('a+2');
  assert.deepEqual(make('choir').events.map(e=>e.note),[57,68]);
  assert.deepEqual(make('drums').events.map(e=>e.note),[null,68]);
  assert.equal(arr.tracks[0].note,undefined);
});

test('manual Solo and Mute follow the new children on keep, undo and redo', async t => {
  const {store} = await import('../../../src/roccia_music/studio/web/js/store.js');
  const {actions} = await import('../../../src/roccia_music/studio/web/js/app.js');
  store._reset();
  t.after(() => store._reset());
  const arr = { bpm:120, bars:8, tracks:['a','b'].map(id=>({id,sound:'a',parts:[{hits:[[0,0,.8]]}]})), sounds:{a:{file:'a.wav'}} };
  const selection = {tracks:['a','b'],scope:'riga'};
  const model = buildModel(arr);
  store.set({model,selection,solo:['a'],mute:['b']});
  const result = projectLayers(model, soundPlan(arr,'a',selection), selection, 'b.wav', {}, {duration:1},()=>.23);
  actions.apply('layer',()=>result.arr,{layers:result.parents});
  assert.deepEqual(store.state.solo,['a','a+2']);
  assert.deepEqual(store.state.mute,['b','b+2']);
  actions.undo();
  assert.deepEqual(store.state.solo,['a']);
  assert.deepEqual(store.state.mute,['b']);
  store.set({solo:['b'],mute:[]});
  actions.redo();
  assert.deepEqual(store.state.solo,['b','b+2']);
  assert.deepEqual(store.state.mute,[]);
});
