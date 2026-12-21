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
    assert.equal(strip.children.length,1);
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
