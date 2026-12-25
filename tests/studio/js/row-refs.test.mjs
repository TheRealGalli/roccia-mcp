import test from 'node:test';
import assert from 'node:assert/strict';
import {studioRows,rowText,rowLabel} from '../../../src/roccia_music/studio/web/js/row-refs.js';
import {buildModel} from '../../../src/roccia_music/studio/web/js/model.js';
import {demoArrangement} from '../../../src/roccia_music/studio/web/js/demo-project.js';

test('chat uses Tela order even if bass occurs first in the arrangement',()=>{
  const arr=demoArrangement('full');
  arr.tracks.unshift(...arr.tracks.splice(arr.tracks.findIndex(t=>t.id==='bass'),1));
  const model=buildModel(arr);
  assert.equal(model.tracks[0].id,'bass');
  assert.equal(studioRows(model)[3].tracks[0].id,'bass');
  assert.equal(rowLabel(107),'107');
  const current={model,project:{p:'/private/progetti/ombra'},version:'v2'};
  assert.match(rowText(current,4),/"ombra" · v2\n#04 bass · ID "bass"/);
  assert.doesNotMatch(rowText(current,4),/private|kick|\.wav/);
  assert.equal(rowText(current,7),'');
  assert.equal(rowText(current).split('\n').filter(l=>l.startsWith('#')).length,6);
  assert.match(rowText({...current,dirty:true},1),/non salvate/);
  assert.match(rowText({...current,demo:true},2),/temporaneo/);
  arr.meta={...arr.meta,roccia_live:{revision:7}};
  assert.match(rowText({...current,version:'live'},3),/live · revisione 7/);
});

test('one vocal lane can identify multiple tracks and the selected take without exposing paths',()=>{
  const arr=demoArrangement('comp');
  arr.tracks.push({id:'coro',stem:'private/print.wav',bus:'fx',role:'vocal_fx',parts:[]});
  const model=buildModel(arr);
  const rows=studioRows(model);
  assert.equal(rows.length,8);
  assert.equal(rows[6].tracks[0].take,3);
  assert.equal(rows[7].label,'Doppie');
  assert.deepEqual(rows[7].tracks.map(t=>t.id),['voce-2','coro']);
  const text=rowText({model,version:'v5',project:{p:'prova'}},8);
  assert.match(text,/#08 Doppie .*voce-2.*take [12]\/2.*coro/);
  assert.doesNotMatch(text,/private|\.wav/);
  assert.deepEqual(studioRows(null),[]);
});
