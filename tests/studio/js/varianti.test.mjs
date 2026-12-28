import test from 'node:test';
import assert from 'node:assert/strict';
import {variantOf, groupsFor, binRows, nextAfterRemoval} from '../../../src/roccia_music/studio/web/js/varianti.js';

function row(n,id,revision) {
  return {nome:'v'+n,titolo:'Titolo '+n,variant:{id,revision,title:'Variante '+id}};
}

test('group by stable variant and revision, independent of global filename, current and sort order',()=>{
  const rows=[row(9,3,1),row(7,3,2),row(2,2,1),row(11,2,2)];
  const names=rows.map(r=>r.nome);
  const groups=groupsFor(rows,'v9');
  assert.deepEqual(groups.map(g=>g.row.nome),['v9','v11']);
  assert.deepEqual(groups[0].items.map(r=>r.nome),['v7','v9']);
  assert.deepEqual(groupsFor(rows).map(g=>g.row.nome),['v7','v11']);
  assert.deepEqual(names,rows.map(r=>r.nome));
  assert.equal(nextAfterRemoval(rows,rows[0]),rows[1]);
  assert.equal(nextAfterRemoval([rows[0]],rows[0]),undefined);
});

test('legacy, malformed and trashed rows retain the technical file key',()=>{
  assert.deepEqual(variantOf({nome:'v4',titolo:'A',variant:{id:-1,revision:0}}),{id:4,revision:1,title:'A'});
  assert.equal(variantOf({nome:'live'}),null);
  const old=row(8,3,1);
  assert.deepEqual(binRows({cestino:['v8','v9'],trashed_versions:[old,row(10,4,1)]}),[old,{nome:'v9'}]);
  assert.deepEqual(binRows({cestino:['v3']}),[{nome:'v3'}]);
  assert.deepEqual(groupsFor([{nome:'mix'}, {nome:'v5'}]).map(g=>g.row.nome),['v5','mix']);
});
