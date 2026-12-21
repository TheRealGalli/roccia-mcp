import test from 'node:test';
import assert from 'node:assert/strict';
import { actions } from '../../../src/roccia_music/studio/web/js/app.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { setVoiceTake } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import tela from '../../../src/roccia_music/studio/web/js/tela.js';
import * as V from '../../../src/roccia_music/studio/web/js/vista-geo.js';

function setup(t) {
  store._reset();
  t.after(() => store._reset());
  const arr = { bpm:96, bars:8, tracks:[{ id:'voce', bus:'voce', stem:'parts/first.wav',
    parts:[{from:2,to:3,length_bars:1}] }] };
  const writes = [];
  const project = {p:'song',versioni:[{nome:'v1'}]};
  store.services.actions = actions;
  store.services.api = {
    async saveVersion(p, body) {
      writes.push(structuredClone(body));
      return {nome:'v'+(writes.length+1), file:'arrangements/v'+(writes.length+1)+'.json'};
    },
    async getProject() {return project;},
  };
  store.set({project, version:'v1', model:buildModel(arr,{project:'song',version:'v1'})});
  return writes;
}

test('dragging a voice saves at release and a retake, undo, redo and lane move keep separate offsets', async t => {
  const writes = setup(t);
  const G = new Proxy({w:1200,h:740}, {get:(obj,key)=>obj[key] ?? (()=>0)});
  tela.mount({store,G});
  t.after(()=>tela.unmount());
  const m = store.state.model;
  const L = V.telaLayout(m,G.w,G.h);
  const x = L.gridL + L.gridW*2.25/8, y = L.rows[0].y;
  const send = (type,dx,shift=false)=>tela.pointer({type,x:x+dx,y,shift});
  tela.frame(null,0);
  send('down',0);
  send('move',L.gridW/16);
  tela.frame(null,0);
  assert.equal(writes.length,0);
  send('up',L.gridW/16);
  await actions.voiceSaved();
  assert.equal(writes[0].arrangement.tracks[0].parts[0].from,2.5);
  assert.equal(store.state.dirty,false);
  actions.apply('record',a=>setVoiceTake(a,'voce',null,{stem:'parts/other.wav',parts:[{from:1,to:2,length_bars:1}]}));
  await actions.voiceSaved();
  tela.frame(null,0);
  const dx = -L.gridW/8;
  send('down',dx,true);
  send('move',dx+37,true);
  send('up',dx+37,true);
  await actions.voiceSaved();
  const takes = () => writes.at(-1).arrangement.meta.voice_takes.voce;
  assert.equal(takes()[1].parts[0].from,1+0.037/2.5);
  assert.equal(takes()[0].parts[0].from,2.5);
  actions.undo();
  await actions.voiceSaved();
  assert.equal(takes()[1].parts[0].from,1);
  actions.redo();
  await actions.voiceSaved();
  assert.equal(takes()[1].parts[0].from,1+0.037/2.5);
  assert.ok(actions.chooseVoiceTake('voce',0));
  await actions.voiceSaved();
  assert.equal(writes.at(-1).arrangement.tracks[0].parts[0].from,2.5);
  assert.ok(actions.moveVoiceTake('voce',1));
  await actions.voiceSaved();
  const loaded = buildModel(writes.at(-1).arrangement);
  assert.equal(loaded.byId.get('voce-2').loops[0].t,2.537);
  assert.equal(loaded.byId.get('voce').loops[0].t,6.25);
  assert.ok(actions.deleteVoiceTake('voce-2',0));
  await actions.voiceSaved();
  assert.equal(writes.at(-1).arrangement.tracks.length,1);
});

test('queued saves use the latest position, do not mark later mix edits saved and handle disk errors', async t => {
  const writes = setup(t);
  const move = from => actions.apply('move', a=>{ a.tracks[0].parts = [{from,to:from+1}]; });
  const api = store.services.api;
  const save = api.saveVersion;
  let finish;
  api.saveVersion = (...args) => new Promise(resolve=>{finish=()=>resolve(save(...args));});
  move(1);
  await Promise.resolve();
  move(3);
  move(4);
  api.saveVersion = save;
  finish();
  actions.apply('volume',a=>{a.tracks[0].gain_db = -3;});
  await actions.voiceSaved();
  assert.deepEqual(writes.map(w=>[w.da,w.arrangement.tracks[0].parts[0].from]),[['v1',1],['v2',4]]);
  assert.equal(store.state.dirty,true);
  assert.equal(store.state.model.arr.tracks[0].gain_db,-3);
  api.saveVersion = async()=>{throw new Error('disk full');};
  move(5);
  assert.equal(await actions.voiceSaved(),null);
  assert.equal(store.state.version,'v3');
  assert.equal(store.state.dirty,true);
});

test('clip edges trim the source in place, the bin removes only on release and undo restores the clip', async t=>{
  const writes=setup(t);
  const G=new Proxy({w:1200,h:740},{get:(obj,key)=>obj[key] ?? (()=>0)});
  const canvas={style:{}};
  tela.mount({store,G,canvas});
  t.after(()=>tela.unmount());
  const L=V.telaLayout(store.state.model,G.w,G.h);
  const y=L.rows[0].y;
  const x=b=>L.gridL+L.gridW*b/8;
  const send=(type,b,raw={})=>tela.pointer({type,x:x(b),y,raw});
  const part=()=>writes.at(-1).arrangement.tracks[0].parts[0];
  tela.frame(null,0);
  send('move',2.45);
  assert.equal(canvas.style.cursor,'grab');
  send('move',2.01);
  assert.equal(canvas.style.cursor,'ew-resize');
  send('down',2.01);send('move',2.26);send('up',2.26);
  await actions.voiceSaved();
  assert.equal(part().from,2.25);
  assert.equal(part().offset_s,.625);
  assert.equal(part().to,3);
  tela.frame(null,0);
  send('down',2.99);send('move',2.74);send('up',2.74);
  await actions.voiceSaved();
  assert.equal(part().to,2.75);
  assert.equal(part().offset_s,.625);
  tela.frame(null,0);
  const bin={getBoundingClientRect:()=>({left:25,right:55,top:y-15,bottom:y+15}),classList:{toggle(){},remove(){}}};
  store.services.voiceBins=new Map([[1,bin]]);
  const drop={clientX:40,clientY:y};
  send('down',2.5);send('move',-1,drop);send('up',-1,{...drop,type:'pointercancel'});
  assert.equal(writes.length,2);
  send('down',2.5);send('move',-1,drop);send('up',-1,drop);
  await actions.voiceSaved();
  assert.equal(writes.at(-1).arrangement.tracks.length,0);
  actions.undo();
  await actions.voiceSaved();
  assert.equal(part().offset_s,.625);
  assert.equal(writes.at(-1).arrangement.tracks[0].stem,'parts/first.wav');
});

test('one occurrence can be edited without moving neighbouring repeats',async()=>{
  const {changeClip}=await import('../../../src/roccia_music/studio/web/js/tela-voce.js');
  const arr={tracks:[{id:'d',stem:'d.wav',parts:[{from:0,to:6,length_bars:2,gain_db:-2}]}]};
  const region={id:'d',index:0,track:{ref:'d.wav'},from:2,until:4,mode:'left'};
  changeClip(arr,region,{from:2.5,to:4,skip:1});
  assert.deepEqual(arr.tracks[0].parts.map(p=>[p.from,p.to,p.offset_s||0,p.gain_db]),
    [[0,2,0,-2],[2.5,4,1,-2],[4,6,0,-2]]);
});
