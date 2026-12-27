import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { orchestra, orchestraScope, palette } from '../../../src/roccia_music/studio/web/js/orchestra.js';

function setup() {
  const arr={bpm:96,bars:8,sections:{verse:[0,4],chorus:[4,8]},
    sounds:{kick:{file:'pack:core/drums/kick/base',role:'kick'}},
    tracks:[
      {id:'kick',sound:'kick',bus:'drums',parts:[{hits:[[1,0,1]]}]},
      {id:'muted',sound:'kick',bus:'drums',parts:[{hits:[[2,1,1]]}]},
      {id:'keys',stem:'parts/piano.wav',bus:'music',parts:[{from:0,to:8}]},
      {id:'lead',stem:'parts/record.wav',bus:'music',parts:[{from:0,to:8}]},
      {id:'unscored',stem:'parts/audio.wav',bus:'music',parts:[{from:0,to:8}]},
      {id:'voce',stem:'parts/voce.wav',bus:'voce',parts:[{from:0,to:8}]},
    ],meta:{voice_takes:{lead:['parts/record.wav']}}};
  const seed={ref:'seed',role:'kick',category:'drums'};
  const keys={ref:'bright',category:'keys',role:'keys',root_midi:60,bands:[-45,-20,-9,-10,-15,-18,-24]};
  const bank=palette([seed,keys,{...keys,ref:'private',upload:true},{...keys,ref:'unknown',music_use:'unknown'},
    {...keys,ref:'unpitched',root_midi:null},{...keys,ref:'room',kind:'ir'},{...keys,ref:'loop',kind:'loop'},
    {...seed,ref:'wrong',role:'hat'}]);
  const events=[{bar:4,step:3,vel:.85,note:62,max_s:.625}];
  const model=buildModel(arr);
  const notes=new Map(['keys','lead','voce'].map(id=>[id,events]));
  return {seed,keys,model,bank,notes};
}

test('orchestration converts only scored instruments, keeping shared originals and take metadata',()=>{
  const {model,bank,notes,seed,keys}=setup();
  const original=structuredClone(model.arr);
  const planner=orchestra(model,bank,notes);
  const plan=planner.plan(seed,{mute:['muted']});
  assert.deepEqual([...plan.choices.keys()],['kick','keys']);
  const draft=buildModel(plan.arr);
  assert.equal(draft.byId.get('kick').ref,seed.ref);
  assert.equal(draft.byId.get('keys').ref,keys.ref);
  assert.equal(draft.byId.get('muted').ref,model.byId.get('kick').ref);
  assert.deepEqual(draft.byId.get('keys').parts[0].hits,[[4,3,.85,62,4]]);
  assert.equal(plan.arr.meta.roccia_midi.keys.stem,'parts/piano.wav');
  assert.deepEqual(plan.arr.tracks.slice(3),original.tracks.slice(3));
  assert.deepEqual(plan.arr.meta.voice_takes,original.meta.voice_takes);
  assert.deepEqual(model.arr,original);
  assert.deepEqual(plan.arr,planner.plan(seed,{mute:['muted']}).arr);
});

test('solo, unpitched seeds, personal recordings and incompatible transients are respected',()=>{
  const {model,bank,notes,seed,keys}=setup();
  const planner=orchestra(model,bank,notes);
  assert.equal(planner.plan(seed,{solo:['keys']}),null);
  for (const ref of ['unpitched','unknown','wrong']) assert.equal(planner.plan(bank.byRef.get(ref).item),null);
  assert.equal(planner.plan({...seed,ref:'v',category:'vocal'}),null);
  assert.deepEqual([...planner.plan(keys,{solo:['keys']}).choices.keys()],['keys']);
});

test('the orange listening set takes precedence over edits and filters the candidate bank',()=>{
  const {model,bank,notes,seed,keys}=setup();
  const selection={scope:'riga',tracks:['kick']};
  const pinnedRows=['keys','voce','muted'];
  const ids=orchestraScope({pinnedRows,selection,mute:['muted']},model);
  assert.deepEqual([...ids],['keys','voce']);
  const planner=orchestra(model,bank,notes,ids);
  assert.ok(planner.accepts(keys));
  assert.ok(!planner.accepts(seed));
  assert.equal(planner.plan(seed),null);
  assert.deepEqual([...planner.plan(keys).choices.keys()],['keys']);
  assert.deepEqual([...orchestraScope({selection},model)],['kick']);
  assert.deepEqual([...orchestraScope({selection,solo:['keys']},model)],['keys']);
  assert.equal(orchestraScope({selection,mute:['kick']},model).size,0);
  assert.equal(orchestraScope({selection:{scope:'colpo',tracks:['kick'],hits:[{}]}},model),null);
  assert.equal(orchestraScope({},model),null);
});

test('a sub-drop on the bass bus does not open unrelated effects for a bass selection',()=>{
  const {model}=setup();
  const drop={ref:'subdrop',role:'sub_drop',category:'fx'};
  const bass={ref:'low',role:'808',category:'bass',root_midi:36};
  const impact={ref:'impact',role:'impact',category:'fx'};
  const track={...model.byId.get('kick'),bus:'bass',id:'drop',ref:drop.ref};
  const planner=orchestra({...model,tracks:[track]},palette([drop,bass,impact]),null,new Set(['drop']));
  assert.ok(planner.accepts(bass));
  assert.ok(!planner.accepts(impact));
});

test('musical modes rank the full compatible bank before truncation, independent of catalog order',()=>{
  const {model,seed}=setup();
  const catalog=Array.from({length:105},(_,i)=>({...seed,ref:'k'+(200-i),aliases:['alias-'+i]}));
  const privateOne={...seed,ref:'hidden',upload:true};
  catalog.push(privateOne,{...seed,ref:'bad',role:'hat'});
  const pick=items=>orchestra(model,palette(items),null,new Set(['kick']),null,'simili');
  const engine=pick([...catalog,catalog[0]]), reversed=pick([...catalog].reverse());
  for (const mode of ['simili','compatibili','inaspettati']) {
    engine.setMode(mode);
    reversed.setMode(mode);
    const ranked=engine.ranked('kick');
    assert.equal(ranked.length,80);
    assert.deepEqual(ranked,reversed.ranked());
    assert.ok(ranked.every(c=>c.id==='kick' && Number.isFinite(c.score) && c.reason.length));
    const all=engine.ranked(null,null,200);
    assert.equal(all.length,105);
    assert.deepEqual(all.slice(0,80),ranked);
    const last=all.at(-1);
    const refs=new Set(['hidden','bad',last.d.item.aliases[0]]);
    assert.deepEqual(engine.ranked(null,refs,1),[last]);
    assert.deepEqual(engine.ranked(null,new Set()),[]);
    assert.deepEqual(engine.ranked('unknown'),[]);
  }
  assert.throws(()=>engine.setMode('other'),/Modalità/);
  assert.equal(engine.mode,'inaspettati');
  engine.setMode();
  assert.equal(engine.mode,null);
  assert.deepEqual(engine.rows[0].pool,orchestra(model,palette(catalog),null,new Set(['kick'])).rows[0].pool);
});

test('best track per sound, explicit anchor, protections and repeatable cast on selected ranges',()=>{
  const {model,seed}=setup();
  const arr=structuredClone(model.arr);
  const old=arr.tracks[0];
  arr.tracks.push({...old,id:'second'},{...old,id:'third'});
  arr.meta.roccia_locks={third:['source']};
  const source=buildModel(arr);
  const catalog=Array.from({length:8},(_,i)=>({...seed,ref:'k'+i}));
  const engine=orchestra(source,palette(catalog),null,new Set(['kick','second','third']),null,'compatibili',[[0,2],[5,7]]);
  const ranked=engine.ranked();
  assert.equal(ranked.length,catalog.length);
  assert.ok(ranked.every(r=>r.id!=='third'));
  for (const {d,id} of ranked) {
    const plan=engine.plan(d.item);
    assert.equal(plan.id,id);
    assert.equal(plan.choices.get(id).ref,d.item.ref);
    assert.ok(!plan.choices.has('third'));
    const other=id==='kick' ? 'second' : 'kick';
    const explicit=engine.plan(d.item,{selected:other,variation:3});
    assert.equal(explicit.id,other);
    assert.deepEqual(explicit.arr,engine.plan(d.item,{selected:other,variation:3}).arr);
    assert.equal(plan.choices.get(other).ref,engine.ranked(other).find(r=>r.d!==d).d.item.ref);
  }
  assert.deepEqual(source.arr,arr);
});
