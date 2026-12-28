import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, diffModels, edit, previewModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { planSound, planStem, eventRules } from '../../../src/roccia_music/studio/web/js/audio.js';
import { assertLocks } from '../../../src/roccia_music/studio/web/js/protezioni.js';

test('sample release changes only the cut envelope and invalidates preview plans', () => {
  const song = { bpm:120, bars:5, sounds:{test:{file:'dc.wav'}}, meta:{roccia_locks:{test:['timing']}},
    tracks:[{ id:'test', sound:'test', bus:'music', parts:[
      {hits:[[0,0,1,null,2]]}, {hits:[[1,0,1]], max_s:.25}, {hits:[[2,0,1],[2,2,1]], choke:true},
    ] }] };
  const model = buildModel(song);
  function plan(m) {
    const t = m.tracks[0];
    return planSound(t.events, {bufDur:4, rules:e=>eventRules(t,e,m.arr.tracks[0],m.stepS)});
  }
  const original = plan(model);
  assert.deepEqual(original.map(h=>h.fade), [.004,.004,.004,0]);
  const changed = {...song, tracks:[{...song.tracks[0], release_ms:100}]};
  const next = previewModel(changed, model);
  const hits = plan(next);
  assert.deepEqual(hits.map(h=>h.fade), [.1,.1,.1,0]);
  assert.deepEqual(hits.map((h,i)=>({...h,fade:original[i].fade})), original);
  assert.deepEqual(diffModels(model,next).tracks.test.params, ['release_ms']);
  assert.throws(()=>assertLocks(song,changed), /timing/);
  assert.doesNotThrow(()=>assertLocks(song,edit.setTrackParam(song,'test','release_ms',4)));
  for (const ms of [3.99, 251, '40', true, NaN]) assert.throws(()=>edit.setTrackParam(song,'test','release_ms',ms));
  const short = planSound([{t:0,max_s:.02,release_ms:250}],{bufDur:1})[0];
  assert.equal(short.fade,short.dur);
  assert.equal(planStem([{t:0,cutAt:.5,gain:1}],1)[0].fade,.004);
});
