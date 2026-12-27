import test from 'node:test';
import assert from 'node:assert/strict';
import { busTargets } from '../../../src/roccia_music/studio/web/js/compressione.js';
import { busSettings,createBus } from '../../../src/roccia_music/studio/web/js/bus-compressor.js';
import { versionPrint } from '../../../src/roccia_music/studio/web/js/mix-auto.js';

test('sum scope identifies hidden and protected rows, including one surviving member of a saved bus',()=>{
  const tracks=[{id:'one',bus:'music'},{id:'two',bus:'music'},{id:'three',bus:'fx'},{id:'four',bus:'bass'}];
  const arr={tracks,buses:{fx:{compressor:{ratio:4}}},meta:{roccia_locks:{two:['inserts']}}};
  const groups=busTargets(arr,[tracks[0],tracks[2],tracks[3]]);
  assert.deepEqual(groups,[
    {name:'music',members:['one','two'],others:['two'],saved:undefined,locked:['two']},
    {name:'fx',members:['three'],others:[],saved:{ratio:4},locked:[]},
  ]);
});

test('preview never recompresses a printed vocal bus',()=>{
  const tracks=[{id:'v',bus:'voce',stem:'lead.wav',role:'lead'}];
  const arr={tracks,meta:{auto_master:{id:'v',stem:'lead.wav'}}};
  const model={arr,bpm:120,version:'v2'};
  const render={stems:{voce:'stems/voce.wav'}};
  assert.ok(versionPrint(model,render));
  arr.buses={voce:{compressor:{}}};
  assert.equal(versionPrint(model,render),null);
});

test('fallback honours cancel during loading and dry preview after parameter edits',async()=>{
  const node=()=>({out:new Set(),connect(dest){this.out.add(dest);},gain:{},
    disconnect(dest){if(dest) assert.ok(this.out.delete(dest)); else this.out.clear();}});
  const ctx={createGain:node,createDynamicsCompressor:()=>({...node(),ratio:{},knee:{},threshold:{},attack:{},release:{}})};
  const master=node();
  let warnings=0;
  const bus=createBus(ctx,master,()=>warnings++);
  const loading=bus.update({});
  bus.update(null);
  await loading;
  assert.equal(warnings,0);
  assert.deepEqual([...bus.input.out],[master]);
  await bus.update({ratio:3});
  const [comp]=bus.input.out;
  assert.equal(comp.ratio.value,3);
  assert.equal(warnings,1);
  bus.update({ratio:4});
  assert.equal(comp.ratio.value,4);
  assert.equal([...comp.out][0].out.has(master),true);
  bus.update({ratio:1});
  assert.equal(comp.out.size,0);
  assert.deepEqual([...bus.input.out],[master]);
  assert.deepEqual(busSettings({ratio:90,attack_ms:NaN}),{ratio:20,attack_ms:20,threshold_db:-18,release_ms:120});
});
