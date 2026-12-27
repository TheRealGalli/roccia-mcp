import test from 'node:test';
import assert from 'node:assert/strict';
import { draftWriter } from '../../../src/roccia_music/studio/web/js/bozza.js';
import { buildModel, shareParts } from '../../../src/roccia_music/studio/web/js/model.js';

test('a slow draft write retains only the latest edit and orders cleanup after the write',async()=>{
  let saved=null,release,started;
  const first=new Promise(ok=>started=ok), wait=new Promise(ok=>release=ok),writes=[],errors=[];
  const slot={read:async()=>null,write:async(prev,value)=>{
    assert.equal(prev,saved?.id??null);
    if(!writes.length){started();await wait;}
    saved=value;
    writes.push(value?.arrangement.n??null);
  }};
  const writer=draftWriter(slot,'v1',10,e=>errors.push(e));
  writer.schedule(()=>({n:1,tracks:[]}));
  const writing=writer.flush();
  await first;
  for(let n=2;n<=100;n++) writer.schedule(()=>({n,tracks:[]}));
  release();
  await writing;
  assert.deepEqual(writes,[1,100]);
  const reopened=draftWriter({...slot,read:async()=>saved},'v1',10,e=>errors.push(e));
  assert.equal((await reopened.ready).arrangement.n,100);
  await reopened.clear();
  assert.deepEqual(writes,[1,100,null]);
  assert.deepEqual(errors,[]);
});

test('a stale draft is neither restored nor cleared when the underlying version changes',async()=>{
  const errors=[];
  let writes=0;
  const slot={read:async()=>({schema:'roccia.studio.draft/1',versione:'v1',modificato:10,id:'older',arrangement:{tracks:[]}}),
    write:async()=>writes++};
  const writer=draftWriter(slot,'v1',20,e=>errors.push(e));
  assert.equal(await writer.ready,null);
  await writer.clear();
  assert.equal(writes,0);
  assert.equal(errors.length,1);
});

test('a filter edit shares notes with history but changes to timing and note defaults invalidate the events',()=>{
  const arr={bpm:90,bars:2,tracks:[{id:'pad',note:60,parts:[{hits:[[1,0,1]]}]}]};
  const previous=buildModel(arr);
  const changed=structuredClone(arr);
  changed.tracks[0].inserts=[{effect:'gain',params:{db:-2}}];
  const model=buildModel(shareParts(changed,previous),{previous});
  assert.equal(model.tracks[0].events,previous.tracks[0].events);
  assert.equal(model.tracks[0].active,previous.tracks[0].active);
  assert.equal(arr.tracks[0].inserts,undefined);
  for(const edit of [a=>a.bpm=123,a=>a.bars=3,a=>a.tracks[0].note=54,a=>a.tracks[0].parts[0].hits[0][1]=5]){
    const next=structuredClone(changed);
    edit(next);
    const updated=buildModel(shareParts(next,model),{previous:model});
    assert.notEqual(updated.tracks[0].events,model.tracks[0].events);
    assert.deepEqual(updated,buildModel(next));
  }
});
