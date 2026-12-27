import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { orchestra, palette } from '../../../src/roccia_music/studio/web/js/orchestra.js';
import { openAlternatives } from '../../../src/roccia_music/studio/web/js/alternative.js';
import { instrumentFromVersion, setProtections, startingRange, trialPlan } from '../../../src/roccia_music/studio/web/js/alternative-plan.js';
import { installDom } from './dom-stub.mjs';

const catalog=[
  {ref:'kick-a',category:'drums',role:'kick'},
  {ref:'kick-b',category:'drums',role:'kick'},
  {ref:'private',category:'drums',role:'kick',upload:true},
  {ref:'hat',category:'drums',role:'hat'},
];
function song() {
  const arr={
    bars:8,bpm:100,sounds:{one:{file:'kick-a',role:'kick',gain_db:1.5}},
    tracks:[
      {id:'kick',bus:'drums',sound:'one',parts:[{hits:[[1,7.99,.9],[1,8,.7],[2,0,1]]}],inserts:[{effect:'gain'}]},
      {id:'other',bus:'drums',sound:'one',parts:[{hits:[[0,0,.7]]}]},
      {id:'voce',bus:'voice',stem:'rec.wav',parts:[{from:0,to:8}]}
    ],
    meta:{roccia_locks:{kick:['gain'],other:['source']},roccia_rack:{kick:{locked:['gain']}}},
  };
  const model=buildModel(arr);
  const engine=orchestra(model,palette(catalog));
  return {model,engine,choice:engine.instrument('kick','kick-b')};
}

test('borrow only compatible instruments by ID from other versions, keeping the score and mix',()=>{
  const {model,engine}=song();
  const original=structuredClone(model.arr);
  const donor=structuredClone(model.arr);
  donor.tracks[0].parts=[];
  donor.tracks[0].inserts=[];
  donor.sounds.one.gain_db=6;
  for (const ref of ['private','hat','kick-a','missing']) {
    donor.sounds.one.file=ref;
    assert.equal(instrumentFromVersion(engine,donor,model.byId.get('kick')),null);
  }
  donor.sounds.one.file='kick-b';
  assert.equal(instrumentFromVersion(engine,donor,model.byId.get('other')),null);
  assert.equal(instrumentFromVersion(engine,donor,model.byId.get('voce')),null);
  const choice=instrumentFromVersion(engine,donor,model.byId.get('kick'));
  const {arr}=trialPlan(model,new Map([['kick',choice]]),[0,8]);
  const result=buildModel(arr);
  assert.equal(result.byId.get('kick').ref,'kick-b');
  assert.equal(result.byId.get('kick').sound_gain_db,1.5);
  assert.deepEqual(result.byId.get('kick').inserts,original.tracks[0].inserts);
  assert.deepEqual(result.byId.get('kick').parts,original.tracks[0].parts);
  assert.equal(result.byId.get('other').ref,'kick-a');
  assert.deepEqual(model.arr,original);
});

test('half-open cuts inherit protections and preserve exact microtiming',()=>{
  const {model,choice}=song();
  const picks=new Map([['kick',choice]]);
  const {arr,parents}=trialPlan(model,picks,[1.5,2]);
  const result=buildModel(arr);
  assert.equal(parents.get('kick-2'),'kick');
  assert.deepEqual(result.byId.get('kick-2').parts[0].hits,[[1,8,.7]]);
  assert.deepEqual(result.byId.get('kick').parts[0].hits,[[1,7.99,.9],[2,0,1]]);
  assert.deepEqual(arr.meta.roccia_locks['kick-2'],['gain']);
  assert.deepEqual(arr.meta.roccia_rack['kick-2'],{locked:['gain']});
  const newLocks=setProtections(arr,new Map([['kick',['source','gain']],['other',[]]]),parents);
  assert.deepEqual(newLocks.meta.roccia_locks,{'kick-2':['source','gain'],kick:['source','gain']});
  assert.deepEqual(arr.meta.roccia_locks.other,['source']);
  assert.throws(()=>trialPlan(model,picks,[3,4]),/Nessun attacco/);
  assert.throws(()=>trialPlan(model,picks,[7,6]),/battute/);
  model.arr.meta.roccia_locks.kick.push('timing');
  assert.throws(()=>trialPlan(model,picks,[1,2]),/protetti/);
  assert.deepEqual(startingRange({scope:'zona',bars:[1.5,2]},8,[1,7]),[1.5,2]);
  assert.deepEqual(startingRange({scope:'riga'},8,[1,7]),[1,7]);
  assert.deepEqual(startingRange({hits:[{bar:1,step:8}]},8),[1.46875,1.53125]);
});

async function setup() {
  const {El}=installDom();
  El.prototype.setAttribute=function(k,v){ this[k]=v; };
  El.prototype.showModal=function(){ this.open=true; };
  El.prototype.close=function(){ this.open=false; };
  Object.defineProperty(El.prototype,'valueAsNumber',{get(){ return Number(this.value); }});
  document.querySelector=()=>null;
  const {model}=song();
  const state={model,project:{p:'mock'},version:'v2',loop:[0,1],playing:false,
    selection:{tracks:['kick'],scope:'zona',bars:[1.5,2]}};
  let pos=.5;
  const updates=[],commits=[],plays=[];
  const audio={
    update(m,parents){ updates.push([m,parents]); },
    setLoop(l){ state.loop=l; },
    position(){ return pos; },
    play(t){ plays.push(t); pos=t; state.playing=true; },
    stop(){ state.playing=false; },
    seek(t){ pos=t; },
    async prepareHover(){ return true; },
  };
  const actions={apply(name,change,options){ commits.push([name,change(),options]); }};
  const services={audio,api:{async soundMap(){return {punti:catalog};}},actions};
  openAlternatives({state,services,on(){return ()=>{};}});
  await Promise.resolve();
  const dialog=document.body.children[0];
  const flatten=el=>[el,...el.children.flatMap(flatten)];
  const click=name=>flatten(dialog).find(e=>e.textContent===name).onclick();
  return {audio,updates,commits,plays,dialog,click,state};
}

test('A/B in one running loop, cancellation restores audio, original position and loop',async ()=>{
  const {audio,updates,plays,click,dialog,state,commits}=await setup();
  click('Proponi');
  await click('B · Prova');
  assert.equal(updates.at(-1)[0].byId.get('kick-2').ref,'kick-b');
  assert.equal(updates.at(-1)[1].get('kick-2'),'kick');
  assert.deepEqual(state.loop,[1.5,2]);
  await click('A · Originale');
  assert.equal(updates.at(-1)[0].byId.get('kick').ref,'kick-a');
  await click('B · Prova');
  assert.deepEqual(plays,[state.model.barS*1.5]);
  dialog.oncancel({preventDefault(){}});
  assert.equal(updates.at(-1)[0],state.model);
  assert.deepEqual(state.loop,[0,1]);
  assert.equal(state.playing,false);
  assert.equal(audio.position(),.5);
  assert.equal(commits.length,0);
});

test('B needs an audition and commits a single undoable edit with split parents',async ()=>{
  const {click,commits}=await setup();
  click('Proponi');
  click('Applica B');
  assert.equal(commits.length,0);
  await click('B · Prova');
  click('Applica B');
  assert.equal(commits.length,1);
  assert.equal(commits[0][2].layers.get('kick-2'),'kick');
  assert.equal(buildModel(commits[0][1]).byId.get('kick-2').ref,'kick-b');
});

test('closing a dialog retires a pending local sample load',async ()=>{
  const {audio,updates,commits,dialog,click}=await setup();
  let resolve;
  audio.prepareHover=()=>new Promise(r=>resolve=r);
  click('Proponi');
  const pending=click('B · Prova');
  dialog.oncancel({preventDefault(){}});
  resolve(true);
  await pending;
  assert.equal(updates.length,0);
  assert.equal(commits.length,0);
});

test('mode changes reorder suggestions while leaving the exact audition ready for confirmation',async ()=>{
  const {click,dialog,commits,updates}=await setup();
  const flatten=el=>[el,...el.children.flatMap(flatten)];
  const active=()=>flatten(dialog).find(e=>e['aria-pressed']==='true').textContent;
  assert.equal(active(),'Compatibili');
  click('Inaspettati');
  assert.equal(active(),'Inaspettati');
  click('Proponi');
  await click('B · Prova');
  const heard=updates.at(-1)[0].arr;
  const count=updates.length;
  click('Simili');
  assert.equal(active(),'Simili');
  assert.equal(updates.length,count);
  assert.ok(flatten(dialog).find(e=>e.className==='alt-why').textContent);
  click('Applica B');
  assert.deepEqual(commits[0][1],heard);
});
