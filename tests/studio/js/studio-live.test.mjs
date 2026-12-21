import test from 'node:test';
import assert from 'node:assert/strict';
import { actions, masterRecord } from '../../../src/roccia_music/studio/web/js/app.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { scrub } from '../../../src/roccia_music/studio/web/js/vinile.js';
import { monitorMix } from '../../../src/roccia_music/studio/web/js/spettro-voce.js';
import { phraseAutomation } from '../../../src/roccia_music/studio/web/js/auto-voce.js';

test('one live trace distinguishes overlapping sources, then folds into its centre line', t=>{
  globalThis.window={devicePixelRatio:2};
  t.after(()=>delete globalThis.window);
  let dots=[];
  const ctx={setTransform(){},clearRect(){dots=[];},beginPath(){},fill(){},
    arc(x,y){dots.push({x,y,ink:this.fillStyle});}};
  const canvas={clientWidth:420,clientHeight:44,getContext:()=>ctx};
  const ink=()=>new Set(dots.map(p=>p.ink));
  const size=()=>Math.max(...dots.map(p=>Math.abs(p.y-22)));
  monitorMix(canvas,true,()=>[1,1,1],null,0);
  assert.deepEqual(ink(),new Set(['#54212a','#ff5766','#62b8f2','#64db92']));
  const peak=size();
  monitorMix(canvas,false,null,null,30);
  assert.equal(size(),peak);
  monitorMix(canvas,false,null,null,390);
  assert.ok(size()>0 && size()<peak);
  monitorMix(canvas,false,null,null,750);
  assert.equal(size(),0);
  assert.equal(dots.length,105);
  monitorMix(canvas,true,()=>[1,0,0],null,800);
  assert.deepEqual(ink(),new Set(['#54212a','#62b8f2']));
  monitorMix(canvas,true,()=>[0,0,0],{slot:2,data:{head:1,peaks:[.7]}},840);
  assert.ok(ink().has('#64db92'));
});

test('record requires a complete mix and wraps scrub angles at the seam',()=>{
  const v={nome:'v20',render:{mix:'mix.wav'}}, p={versioni:[v]};
  assert.equal(masterRecord(p,'v20'),null);
  v.render.report='report.json';
  assert.equal(masterRecord(p,'v20'),v);
  assert.equal(masterRecord(p,'v21'),null);
  p.finale='v20';
  assert.equal(masterRecord(p,'v21'),null);
  assert.equal(masterRecord(p,'v20'),v);
  assert.ok(Math.abs(scrub(50,Math.PI-.1,-Math.PI+.1,100)-50-10/Math.PI)<1e-8);
  assert.equal(scrub(2,0,-1,100),0);
  assert.equal(scrub(98,0,1,100),100);
});

test('the final action copies the current session to a prompt without rendering',async t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  let copied;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{writeText:async text=>{copied=text;}}}});
  t.after(()=>{
    if (before) Object.defineProperty(globalThis,'navigator',before);
    else delete globalThis.navigator;
    store._reset();
  });
  store._reset();
  store.set({project:{p:'progetti/p'},version:'v20',model:{}});
  store.services.monitorState=()=>({auto:true,gain_db:{base:-12}});
  await actions.finalRender();
  assert.match(copied,/progetti\/p\/arrangements\/v20.json/);
  assert.match(copied,/"base":-12/);
  assert.match(copied,/respiri/);
});

test('live tempo throws alternate sides and stop closes future sends',()=>{
  const param=()=>({events:[],setValueAtTime(v,t){this.events.push([v,t]);},
    linearRampToValueAtTime(v,t){this.events.push([v,t]);},cancelScheduledValues(){this.events=[];}});
  const taps=[],trim=param();
  const a=phraseAutomation({bpm:120,edits:[
    {op:'throw',seconds:[1,1.2],grid:'1/8d',repeats:2,pan:.5,feedback:.4},
    {op:'gain',seconds:[2,2.1],db:-10}
  ]},trim,(delay,pan)=>{const send=param(); taps.push({delay,pan,send}); return send;});
  assert.deepEqual(taps.map(t=>[t.delay,t.pan]),[[.375,.5],[.75,-.5]]);
  a.schedule({c0:10,s0:1.1,s1:2.5});
  assert.ok(taps[0].send.events[0][0]>taps[1].send.events[0][0]);
  assert.ok(trim.events.some(([v])=>v<.4));
  a.cancel(10.2);
  assert.deepEqual(trim.events,[[1,10.2]]);
  for (const t of taps) assert.deepEqual(t.send.events,[[0,10.2]]);
});

test('explicit branch opens by number, while restore follows the newest saved arrangement',async()=>{
  const {versionToOpen}=await import('../../../src/roccia_music/studio/web/js/app.js');
  const p={ultima:'v23',versioni:[{nome:'v21'},{nome:'v23'}]};
  assert.equal(versionToOpen(p,'v21'),'v21');
  assert.equal(versionToOpen(p,'v21',true),'v23');
  assert.equal(versionToOpen(p,'v12'),'v23');
});

test('swapping or layering a sound carries its editable shape and independent manual processing',async()=>{
  const {edit}=await import('../../../src/roccia_music/studio/web/js/model.js');
  const a={sounds:{bass:'old'},tracks:[{id:'bass',sound:'bass',inserts:[{effect:'gain',db:1}]}],
    meta:{roccia_vertices:{bass:{ref:'old',points:[1,2]}},roccia_sculpt:{bass:{air:2}}}};
  const b=edit.setSounds(a,[{id:'bass',ref:'replacement'}]);
  assert.equal(b.meta.roccia_vertices.bass.ref,'replacement');
  const c=edit.layerSound(b,'bass','layer');
  assert.deepEqual(c.tracks[1].inserts,a.tracks[0].inserts);
  assert.equal(c.meta.roccia_vertices['bass+2'].ref,'layer');
  c.meta.roccia_sculpt['bass+2'].air=4;
  assert.equal(c.meta.roccia_sculpt.bass.air,2);
  assert.equal(a.meta.roccia_vertices.bass.ref,'old');
});
