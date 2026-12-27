import test from 'node:test';
import assert from 'node:assert/strict';
import { automationAt } from '../../../src/roccia_music/studio/web/js/audio.js';
import { movement, changeMovement } from '../../../src/roccia_music/studio/web/js/scena.js';
import {
  lanes, cropCurve, spliceCurve, checkMovement, beginTake, midiLearnable, proportion, valueAt,
} from '../../../src/roccia_music/studio/web/js/automazione-curve.js';

const near = (x,y) => assert.ok(Math.abs(x-y) < 1e-8, x + ' != ' + y);
for (const [type,{ min,max,rest }] of Object.entries(lanes)) {
  test(type + ' · splice preserves exterior interpolation and metadata', () => {
    const meta = type === 'reverb' ? {reverb:{room:.75}} : type === 'lp' || type === 'hp' ? {q:1.75} : {};
    const before = {type, ...meta, points:[[0,min],[1,max],[3,min],[8,max]]};
    const copy = structuredClone(before);
    const curve = {type,points:[[2,rest],[3.75,max],[4,min]]};
    const edited = spliceCurve(before,curve,[2,4],8,135);
    assert.deepEqual(before,copy);
    assert.deepEqual({...edited,points:null}, {...before,points:null});
    for (let b=-1; b<=9; b+=.125) {
      if (b>2 && b<4) continue;
      near(automationAt(edited.points,b,type), automationAt(before.points,b,type));
    }
    near(automationAt(edited.points,3.75,type),max);
    const cropped = cropCurve(type,before.points,[2,4]);
    near(cropped[0][1], automationAt(before.points,2,type));
    near(cropped.at(-1)[1], automationAt(before.points,4,type));
    for (const n of [0,.001,.1,.25,.5,.75,1]) near(proportion(type,valueAt(type,n)),n);
    const fresh = spliceCurve(null,curve,[2,4],8,135);
    for (const b of [0,1.99,4.01,8]) near(automationAt(fresh.points,b,type),rest);
    assert.deepEqual(spliceCurve(edited,curve,[2,4],8,135),edited);
  });
}

test('presets keep the first matching lane in place and preserve unrelated and stacked lanes', () => {
  const lanes = [{type:'hp', points:[[0,100]]},{type:'pan',points:[[0,.25],[8,.5]]},{type:'pan',points:[[0,.1]]}];
  const arr = {bars:8, tracks:[{id:'pad', automation:lanes},{id:'vocal'}]};
  const edited = changeMovement(arr, 'pad', movement('onda',2,3.25));
  assert.equal(edited.tracks[0].automation[0], lanes[0]);
  assert.equal(edited.tracks[0].automation[2], lanes[2]);
  assert.equal(edited.tracks[1],arr.tracks[1]);
  const pts = edited.tracks[0].automation[1].points;
  near(automationAt(pts,1),.28125);
  near(automationAt(pts,2.5),.55);
  near(automationAt(pts,7),.46875);
  assert.deepEqual(changeMovement(arr,'pad',movement('apri',0,8)).tracks[0].automation.at(-1),movement('apri',0,8));
});

test('reject invalid replacements, extending a V5 window and any locked track in a group', () => {
  const curve = movement('apri',2,4);
  const old = {type:'lp',v5_window:true,points:[[3,100],[6,22000]]};
  assert.throws(() => spliceCurve(old,curve,[2,4],8),/V5/);
  assert.equal(spliceCurve(old,movement('apri',3,4),[3,4],8).v5_window,true);
  for (const points of [[],[[2,0]],[[1,100]],[[4,22001]],[[4,NaN]],[[Infinity,100]]])
    assert.throws(() => spliceCurve(null,{type:'lp',points},[2,4],8),RangeError);
  const arr = {bars:8,tracks:[{id:'a'},{id:'b'}],meta:{roccia_locks:{b:['automation']}}};
  assert.throws(() => checkMovement(arr,['a','b'],curve,[2,4]),/protette/);
  assert.throws(() => changeMovement(arr,'b',curve),/protette/);
  assert.equal(arr.tracks[0].automation,undefined);
  arr.meta.roccia_locks.b = ['gain','eq'];
  for (const type of ['lp','hp','volume']) {
    assert.throws(() => changeMovement(arr,'b',{type,points:[[0,lanes[type].rest],[8,lanes[type].rest]]}),/protette/);
  }
  assert.doesNotThrow(() => changeMovement(arr,'b',movement('onda',0,8)));
});

test('gesture takes follow transport, retain plateaus and stop on a wrap even after suspended frames', () => {
  const take = beginTake([4,8],.5,2);
  assert.equal(take.tick(4,.25,1),false);
  for (let b=4.125;b<5;b+=.125) take.tick(b,.5,1);
  take.tick(5,.25,1);
  take.tick(5.005,.3,1);
  assert.equal(take.tick(6,.25,3),true);
  assert.deepEqual(take.points,[[4,.5],[4.875,.5],[5,.25],[8,.25]]);
  const fallback = beginTake([1,2],0,1);
  fallback.tick(1.95,1);
  assert.equal(fallback.tick(1.02,0),true);
  assert.deepEqual(fallback.points.at(-1),[2,0]);
});

test('CC learning filters pedal, system messages and invalid MIDI', () => {
  const valid = {channel:16,controller:74,value:127};
  assert.equal(midiLearnable(valid),true);
  for (const p of [{controller:64},{controller:120},{channel:17},{value:128},{value:-1}])
    assert.equal(midiLearnable({...valid,...p}),false);
});
