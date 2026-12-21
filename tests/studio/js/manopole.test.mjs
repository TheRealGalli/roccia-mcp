import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { initKnobs } from '../../../src/roccia_music/studio/web/js/manopole.js';

function setup(t) {
  const dom = installDom();
  dom.els.basso.innerHTML = '<div class="hud-manopole" hidden></div>';
  const strip = dom.els.basso.querySelector('.hud-manopole');
  const arr = {
    bars:8, bpm:120, master:{lufs:-10,glue:{ratio:2}},
    tracks:[
      {id:'one',bus:'voce',stem:'a.wav',gain_db:-4,pan:.1,parts:[{from:0,to:8}],
        automation:[{type:'hp',points:[[0,100],[8,220]]}]},
      {id:'two',bus:'vocals',stem:'b.wav',gain_db:-9,pan:-.1,parts:[{from:0,to:8}]},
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
  const root = document.body.children.at(-1);
  const control = key => strip.children.find(node => node.dataset.knob === key);
  assert.equal(strip.hidden,true);
  store.emit('voiceRows',rows);
  assert.equal(strip.hidden,false);
  return {strip,root,arr,rows,control,live,undo,stop};
}

const pointer = (button,type,clientY) => button.dispatch('pointer'+type,{clientY,pointerId:1});
test('only independent pan knobs and a voice monitor in the transport',t=>{
  const {strip,stop,rows}=setup(t);
  assert.equal(initKnobs(store),stop);
  assert.deepEqual(strip.children.map(n=>n.dataset.knob).filter(Boolean),['pan','pan']);
  assert.equal(strip.children[0],store.services.voiceMonitor(false));
  store.emit('voiceRows',[{slot:1},rows[1]]);
  assert.equal(strip.children.length,2);
  store.set({view:'ruota'});
  assert.equal(strip.hidden,true);
  store.set({view:'tela'});
  assert.equal(strip.hidden,false);
  store.set({voiceRec:{phase:'recording'}});
  assert.equal(strip.hidden,true);
  store.set({voiceRec:null});
  store.emit('voiceRows',[{slot:1}]);
  assert.equal(strip.hidden,true);
});

test('one undo after pan, leaves backing, automation, master and other voice intact',t=>{
  const {arr,control,live,undo}=setup(t);
  const pan=control('pan');
  pointer(pan,'down',100);
  pointer(pan,'move',90);
  pointer(pan,'move',72);
  assert.equal(undo.length,0);
  assert.equal(live.at(-1)[0],'one');
  const value=live.at(-1)[1].pan;
  assert.ok(value>.1);
  pointer(pan,'up',72);
  assert.deepEqual(undo,[arr]);
  assert.deepEqual(live.at(-1),['one',null]);
  assert.deepEqual(store.state.model.arr,{...arr,tracks:[{...arr.tracks[0],pan:value},...arr.tracks.slice(1)]});
});

test('click, return to origin, Escape, pointer cancellation or context change preserve curves', t => {
  const {control,arr,live,undo} = setup(t);
  const hp = control('pan');
  pointer(hp,'down',100);
  pointer(hp,'up',100);
  assert.equal(live.length,0);
  for (const reason of ['origin','Escape','cancel','lost','view']) {
    pointer(hp,'down',100);
    pointer(hp,'move',70);
    assert.ok(live.at(-1)[1].pan > .1);
    if (reason==='origin') pointer(hp,'move',100);
    if (reason==='Escape') hp.dispatch('keydown',{key:'Escape'});
    if (reason==='cancel') pointer(hp,'cancel',70);
    if (reason==='lost') hp.dispatch('lostpointercapture',{pointerId:1});
    if (reason==='view') store.set({view:'ruota'});
    pointer(hp,'up',100);
    assert.equal(undo.length,0);
    assert.deepEqual(live.slice(-1),[['one',null]]);
    assert.deepEqual(store.state.model.arr,arr);
  }
});

test('pan is independent, keyboard repeats commit once, master stays intact', t => {
  const {strip,arr,live,undo} = setup(t);
  const pan = strip.children[2];
  for (let i=0;i<2;i++) pan.dispatch('keydown',{key:'ArrowRight'});
  assert.equal(undo.length,0);
  pan.dispatch('keyup',{key:'ArrowRight'});
  assert.equal(undo.length,1);
  assert.deepEqual(live,[['two',{pan:-.09}],['two',{pan:-.08}],['two',null]]);
  assert.deepEqual(store.state.model.arr.tracks,[arr.tracks[0],{...arr.tracks[1],pan:-.08},arr.tracks[2]]);
  assert.deepEqual(store.state.model.arr.master,arr.master);
});

test('changing lanes during drag restores the first voice without committing',t=>{
  const {control,rows,live,undo}=setup(t);
  const pan=control('pan');
  pointer(pan,'down',100);
  pointer(pan,'move',147);
  store.emit('voiceRows',[rows[1]]);
  assert.deepEqual(live.at(-1),['one',null]);
  pointer(pan,'up',147);
  assert.equal(undo.length,0);
});
