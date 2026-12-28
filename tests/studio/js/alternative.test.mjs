import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { orchestra, palette } from '../../../src/roccia_music/studio/web/js/orchestra.js';
import { soundPreferences } from '../../../src/roccia_music/studio/web/js/preferenze-suoni.js';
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

async function setup({items=catalog,demo=false,initialize}={}) {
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
  const services={audio,api:{demo,async soundMap(){return {punti:items};}},actions};
  const store={state,services,on(){return ()=>{};}};
  const preferences=soundPreferences(store);
  initialize?.(preferences);
  openAlternatives(store);
  await Promise.resolve();
  const dialog=document.body.children[0];
  const flatten=el=>[el,...el.children.flatMap(flatten)];
  const click=name=>flatten(dialog).find(e=>e.textContent===name).onclick();
  const control=label=>flatten(dialog).find(e=>e['aria-label']===label);
  return {audio,updates,commits,plays,dialog,click,state,store,control,preferences};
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
  const decodes=[];
  audio.prepareHover=()=>new Promise(resolve=>decodes.push(resolve));
  click('Proponi');
  const pending=click('B · Prova');
  dialog.oncancel({preventDefault(){}});
  for (const resolve of decodes) resolve(true);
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

const items=[...catalog,{ref:'kick-c',category:'drums',role:'kick'}];

test('one-click B, explicit stars and recent recalls keep suggestions neutral and preserve playback',async ()=>{
  const {control,click,preferences,plays,updates}=await setup({items,initialize(prefs){
    prefs.toggle('kick-c');
    prefs.remember('kick-c');
  }});
  const star=control('Preferito B · kick');
  const select=control('Timbro B · kick');
  assert.equal(star.disabled,true);
  click('Proponi');
  assert.equal(select.value,'kick-b');
  assert.equal(star.disabled,true);
  await click('B · Prova');
  assert.equal(star.disabled,false);
  const count=updates.length;
  click('Preferiti');
  assert.equal(select.value,'kick-b');
  assert.equal(updates.length,count);
  await control('Ascolta il timbro successivo · kick').onclick();
  assert.equal(select.value,'kick-c');
  assert.equal(star['aria-pressed'],'true');
  assert.equal(plays.length,1);
  star.onclick();
  assert.equal(preferences.favorite('kick-c'),false);
  assert.equal(control('Preferiti').disabled,true);
  assert.equal(select.value,'kick-c');
  click('Recenti');
  click('Suggeriti');
  await control('Ascolta il timbro precedente · kick').onclick();
  assert.equal(select.value,'kick-b');
  star.onclick();
  assert.equal(preferences.favorite('kick-b'),true);
  assert.deepEqual(preferences.refs('recent',['kick-b','kick-c']),['kick-c']);
  assert.equal(plays.length,1);
});

test('recent list changes only on a successful exact arrangement commit',async ()=>{
  const {control,click,store,state,preferences}=await setup();
  await control('Ascolta il timbro successivo · kick').onclick();
  store.services.actions.apply=()=>null;
  click('Applica B');
  assert.deepEqual(preferences.refs('recent',['kick-b']),[]);
  store.services.actions.apply=(_,fn)=>state.model=buildModel(fn());
  click('Applica B');
  assert.deepEqual(preferences.refs('recent',['kick-b']),['kick-b']);
});

test('rapid skips retire late sample loads, stale and closed choices cannot persist',async ()=>{
  const {control,click,audio,updates,state,preferences,commits}=await setup({items});
  const step=control('Ascolta il timbro successivo · kick');
  const star=control('Preferito B · kick');
  let done;
  audio.prepareHover=ref=>ref==='kick-b' ? new Promise(resolve=>{done=resolve;}) : true;
  const first=step.onclick();
  star.onclick();
  assert.equal(preferences.favorite('kick-b'),false);
  await step.onclick();
  done(true);
  await first;
  assert.equal(updates.length,1);
  assert.equal(updates[0][0].byId.get('kick-2').ref,'kick-c');
  state.version='v3';
  star.onclick();
  click('Applica B');
  assert.equal(commits.length,0);
  assert.deepEqual(preferences.refs('favorites',['kick-b','kick-c']),[]);
  assert.deepEqual(preferences.refs('recent',['kick-b','kick-c']),[]);
});

test('demo keeps A/B available without writing preference or recent data',async ()=>{
  const {control,click,store,state,preferences}=await setup({demo:true});
  assert.equal(control('Preferito B · kick'),undefined);
  assert.equal(control('Recenti'),undefined);
  await control('Ascolta il timbro successivo · kick').onclick();
  store.services.actions.apply=(_,fn)=>state.model=buildModel(fn());
  click('Applica B');
  assert.deepEqual(preferences.refs('recent',['kick-b']),[]);
});

test('recall crosses shortlist boundary in saved order without bypassing fit, privacy, duplicates or locks',()=>{
  const {model}=song();
  const extra=Array.from({length:90},(_,i)=>({ref:'extra-'+i,role:'kick',category:'drums'}));
  const engine=orchestra(model,palette([...catalog,...extra]),null,null,null,'simili');
  const top=engine.ranked('kick');
  assert.ok(!top.some(x=>x.d.item.ref==='kick-b'));
  const refs=['kick-b','kick-a','private','hat','kick-b','missing','extra-0'];
  assert.deepEqual(engine.recall('kick',refs).map(x=>x.d.item.ref),['kick-b','extra-0']);
  assert.deepEqual(engine.recall('other',refs),[]);
  assert.deepEqual(engine.ranked('kick'),top);
});

test('pause during a rapid audition cancels the queued playback and leaves no stale favorite',async ()=>{
  const {control,click,audio,plays,state,preferences}=await setup({items});
  const step=control('Ascolta il timbro successivo · kick');
  await step.onclick();
  assert.equal(state.playing,true);
  let resolve;
  audio.prepareHover=ref=>ref==='kick-c' ? new Promise(done=>{resolve=done;}) : true;
  const waiting=step.onclick();
  click('Pausa');
  resolve(true);
  await waiting;
  control('Preferito B · kick').onclick();
  assert.equal(state.playing,false);
  assert.equal(plays.length,1);
  assert.equal(preferences.favorite('kick-c'),false);
});

test('a reverse arrival and an ordinary attack on the same boundary belong to adjacent sections',()=>{
  const {model,choice}=song();
  const arr=structuredClone(model.arr);
  const track=arr.tracks[0];
  track.align_end=true;
  track.parts=[{hits:[[1,0,1],[2,0,.8]]},{align_end:false,hits:[[1,0,.7],[2,0,.6]]}];
  const base=buildModel(arr);
  const {arr:trial}=trialPlan(base,new Map([['kick',choice]]),[1,2]);
  assert.deepEqual(trial.tracks[0].parts.map(p=>p.hits),[[[1,0,1]],[[2,0,.6]]]);
  assert.deepEqual(trial.tracks[1].parts.map(p=>p.hits),[[[2,0,.8]],[[1,0,.7]]]);
  assert.deepEqual(base.arr,arr);
});
