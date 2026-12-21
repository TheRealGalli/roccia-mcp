import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { initKnobs } from '../../../src/roccia_music/studio/web/js/manopole.js';

function setup(t) {
  const dom = installDom();
  dom.els.basso.innerHTML = '<div class="hud-manopole" hidden></div><div class="presa-voce"></div>';
  const strip = dom.els.basso.querySelector('.hud-manopole');
  const arr = {
    bars:8, bpm:120, master:{lufs:-10,glue:{ratio:2}},
    tracks:[
      {id:'one',bus:'voce',stem:'a.wav',gain_db:-4,pan:.1,parts:[{from:0,to:8}],
        automation:[{type:'hp',points:[[0,100],[8,220]]}]},
      {id:'two',role:'double',bus:'vocals',stem:'b.wav',gain_db:-9,pan:-.1,parts:[{from:0,to:8}]},
      {id:'pad',bus:'music',stem:'pad.wav',parts:[]},
    ],
  };
  const rows = [
    {slot:1,trackId:'one',y:420,panY:410,h:64,panX:1120},
    {slot:2,trackId:'two',y:490,panY:478,h:64,panX:1120},
  ];
  const live = [], undo = [];
  store._reset();
  store.set({model:buildModel(arr),view:'tela'});
  store.services.audio = {setLive:(...args)=>live.push(args)};
  store.services.actions = {apply(label,fn) {
    undo.push(store.state.model.arr);
    store.set({model:buildModel(fn(store.state.model.arr))});
  }};
  const stop = initKnobs(store);
  t.after(() => {stop();store._reset();dom.stop();});
  assert.equal(strip.hidden,true);
  store.emit('voiceRows',rows);
  assert.equal(strip.hidden,false);
  return {strip,arr,rows,live,undo,stop};
}

test('one read-only monitor for either lane or both, no pan or master controls',t=>{
  const {strip,stop,rows,arr,live,undo}=setup(t);
  assert.equal(initKnobs(store),stop);
  for (const active of [rows,[{slot:1},rows[1]],rows.slice(0,1)]) {
    store.emit('voiceRows',active);
    assert.equal(strip.hidden,false);
    assert.equal(strip.children.length,2);
    assert.equal(strip.children[1].className,'gain-ascolto');
    assert.equal(strip.children[0],store.services.voiceMonitor(false));
    assert.equal(strip.children[0].className,'voice-monitor');
  }
  assert.deepEqual(store.state.model.arr,arr);
  assert.deepEqual(live,[]);
  assert.deepEqual(undo,[]);
});

test('recording uses its own monitor and cleans up when closed',t=>{
  const {strip,stop}=setup(t);
  assert.ok(store.services.voiceMonitor(true));
  assert.notEqual(store.services.voiceMonitor(false),store.services.voiceMonitor(true));
  store.set({view:'scolpisci'});
  assert.equal(strip.hidden,true);
  store.set({view:'tela'});
  assert.equal(strip.hidden,false);
  store.set({voiceRec:{phase:'recording'}});
  assert.equal(strip.hidden,true);
  store.set({voiceRec:null});
  assert.equal(strip.hidden,false);
  store.emit('voiceRows',[{slot:1}]);
  assert.equal(strip.hidden,true);
  stop();
  assert.equal(store.services.voiceMonitor,undefined);
});

test('headphone mix is visible, independent of arrangement volume and resets on new sources',t=>{
  const {strip,arr,live,undo}=setup(t);
  const mixes=[];
  store.services.audio.setMonitorMix=values=>mixes.push(values);
  const [base,lead,doubles,auto]=strip.children[1].children;
  for (const [box,db] of [[base,-9],[lead,3.5],[doubles,-2]]) {
    assert.equal(box.hidden,false);
    const input=box.children[2];
    input.value=String(db);
    input.dispatch('input');
  }
  assert.deepEqual(mixes.at(-1),[-9,3.5,-2]);
  assert.equal(lead.children[1].textContent,'+3,5 dB');
  store.set({model:buildModel(structuredClone(arr))});
  assert.deepEqual(mixes.at(-1),[-9,3.5,-2]);
  assert.equal(arr.tracks[0].gain_db,-4);
  assert.deepEqual([live,undo],[[],[]]);
  const next=structuredClone(arr);
  next.tracks[0].stem='retake.wav';
  store.set({model:buildModel(next)});
  assert.deepEqual(mixes.at(-1),[-9,0,-2]);
  doubles.children[1].dispatch('click');
  assert.deepEqual(mixes.at(-1),[-9,0,0]);
  base.children[1].dispatch('click');
  assert.deepEqual(mixes.at(-1),[0,0,0]);
  assert.equal(auto.className,'gain-auto');
  assert.equal(strip.children[1].children.length,4);
});

test('Auto uses a specific lead only, exposes live trims for MCP, bypasses and clears on retake',t=>{
  const {strip,arr}=setup(t);
  const calls=[];
  store.services.audio.setMonitorMix=(...args)=>calls.push(args);
  const [base,lead,,auto]=strip.children[1].children;
  base.children[2].value='-5';
  base.children[2].dispatch('input');
  const result={id:'one',stem:'a.wav',base_db:-15,settings:{base_trim_db:-10,voice_trim_db:2,
    hp_hz:65,master_trim_db:-1,compressor:{ratio:2}}};
  store.emit('firstMix',{...result,id:'two',stem:'b.wav'});
  assert.equal(store.services.monitorState().auto,false);
  store.emit('firstMix',result);
  assert.deepEqual(calls.at(-1),[[-10,2,0],result]);
  lead.children[2].value='3';
  lead.children[2].dispatch('input');
  assert.equal(store.services.monitorState().gain_db.voce,3);
  auto.dispatch('click');
  assert.deepEqual(calls.at(-1),[[-5,0,0],null]);
  auto.dispatch('click');
  assert.deepEqual(calls.at(-1),[[-10,2,0],result]);
  const next=structuredClone(arr);
  next.tracks[0].stem='new.wav';
  store.set({model:buildModel(next)});
  assert.equal(store.services.monitorState().first_mix,null);
  assert.deepEqual(calls.at(-1),[[-5,0,0],null]);
  store.services.resetMonitorMix();
  assert.deepEqual(calls.at(-1),[[0,0,0],null]);
});

test('reset forgets Auto after bypass and invalidates a previous temporary pause',t=>{
  const {strip}=setup(t);
  const [,,,auto]=strip.children[1].children;
  const report={id:'one',stem:'a.wav',base_db:-15,settings:{base_trim_db:-10,voice_trim_db:2,
    hp_hz:65,master_trim_db:-1,compressor:{ratio:2}}};
  store.emit('firstMix',report);
  auto.dispatch('click');
  assert.equal(store.services.monitorState().first_mix,null);
  store.services.resetMonitorMix();
  assert.equal(store.services.monitorState().first_mix,null);
  store.emit('firstMix',report);
  const resume=store.services.pauseMonitorMix();
  store.services.resetMonitorMix();
  resume();
  assert.deepEqual(store.services.monitorState(),{auto:false,first_mix:null,solo_ascolto:true,gain_db:{base:0,voce:0,doppie:0}});
});

test('AI mix reopens on its reference and survives a beat edit, manual bypass and return',t=>{
  const {strip,arr}=setup(t);
  const calls=[];
  store.services.audio.setMonitorMix=(...args)=>calls.push(args);
  const [base,lead,,auto]=strip.children[1].children;
  arr.meta={production:{from:'v19',voice:'a.wav',monitor_reference_db:{base:-12,voce:2}}};
  const before=structuredClone(arr);
  store.set({model:buildModel(arr)});
  assert.equal(base.children[1].textContent,'-12 dB');
  assert.equal(lead.children[1].textContent,'+2 dB');
  const layer=calls.at(-1)[2];
  assert.ok(layer);
  assert.equal(calls.at(-1)[3],true);
  assert.equal(store.services.monitorState().incorporato,true);
  base.children[2].value='-14';
  base.children[2].dispatch('input');
  assert.deepEqual(store.services.monitorState().modifica_db,[-2,0,0]);
  auto.dispatch('click');
  assert.deepEqual(calls.at(-1),[[0,0,0],null,layer,false]);
  const next=structuredClone(arr);
  next.tracks.at(-1).stem='new.wav';
  store.set({model:buildModel(next)});
  assert.equal(store.services.monitorState().auto,false);
  auto.dispatch('click');
  assert.deepEqual(calls.at(-1),[[-14,2,0],null,layer,true]);
  assert.deepEqual(arr,before);
});
