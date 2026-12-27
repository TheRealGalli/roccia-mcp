import test from 'node:test';
import assert from 'node:assert/strict';
import { createMixLive } from '../../../src/roccia_music/studio/web/js/mix-live.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { installDom } from './dom-stub.mjs';

function setup(t, count=46, targets=null, panel=null, spectral=true) {
  store._reset();
  const live = [], undo = [], modes = [], loc = {};
  const arr = {
    bpm:120,bars:8,
    sounds:{a:{file:'pack:core/drums/kick/k1'},b:{file:'pack:core/drums/snare/s1'}},
    tracks:Array.from({length:count}, (_,i) => ({
      id:'track'+i, bus:'drums', sound:i%2 ? 'b':'a', pan:i===1 ? 1:0,
      eq:i===0 ? [[137,-2,1.3]] : [], gain_db:-i,
      parts:[{from:0,to:8,hits:[[0,0,1]]}],
    })),
  };
  store.set({model:buildModel(arr),playing:true,mode:'render'});
  store.services.audio = {
    setMode(mode) { modes.push(mode); store.set({mode}); },
    setLive(id,patch,replace) { live.push({id,patch,replace}); },
  };
  store.services.actions = {
    apply(label,fn) {
      undo.push(store.state.model.arr);
      store.set({model:buildModel(fn(structuredClone(store.state.model.arr))),dirty:true});
    },
  };
  const G = {
    w:1400,h:900,clear() {},line() {},rect() {},ring() {},
    text(x,y,text) {
      if (text==='BASSI') loc.band = {x,y};
      if (text.includes('VOLUME')) loc.fader = {x:x-12,y};
    },
    glyph(x,y,mark) { if (mark === '●') loc.vertex ??= {x,y}; },
  };
  const mix = createMixLive({G,store,panel,opts:{spectral}},targets);
  mix.frame(.25);
  t.after(() => { mix.unmount(); store._reset(); });
  const point = (type,p,x=0,y=0) => mix.pointer({type,x:p.x+x,y:p.y+y});
  return {arr,live,undo,modes,loc,mix,point,G};
}

test('46 tracks: EQ and fader bursts coalesce, stale frames and unchanged snapshots cost no writes', t => {
  const {live,undo,modes,loc,mix,point} = setup(t);
  const {band,fader} = loc;
  point('down',band);
  for (let i=1;i<=64;i++) point('move',band,0,i);
  assert.equal(live.length,0);
  mix.frame(.25);
  assert.deepEqual(modes,[]); // setLive owns the temporary switch
  assert.equal(live.length,46);
  assert.ok(live.every(({patch,replace}) => replace && patch.eq.at(-1)[1]===-5.5));
  assert.deepEqual(live[0].patch.eq,[[137,-2,1.3],[85,-5.5,.73]]);
  point('move',band,0,32);
  point('move',band,0,64);
  mix.frame(.25);
  point('up',band,0,64);
  assert.equal(live.length,46);
  point('down',fader);
  for (let i=1;i<=50;i++) point('move',fader,i,-i);
  assert.equal(live.length,46);
  mix.frame(.25);
  assert.equal(live.length,92);
  for (let i=0;i<46;i++) {
    assert.equal(live[i+46].patch.eq,live[i].patch.eq);
    assert.equal(live[i+46].patch.gain_db,5-i);
    assert.ok(!('gain_db' in live[i].patch));
  }
  point('up',fader,50,-50);
  assert.equal(undo.length,0);
  assert.ok(mix.key({key:'Escape'}));
  assert.equal(live.length,138);
  assert.ok(live.slice(-46).every(v=>v.patch===null));
  assert.deepEqual(modes,[]);
  assert.equal(mix.pending,false);
});

test('group: pan clamping avoids a repeat write and cancellation restores the previous EQ', t => {
  const {live,undo,loc,mix,point} = setup(t,5,['track1','track3']);
  const {band,fader} = loc;
  point('down',band);
  point('move',band,0,26);
  point('up',band,0,26);
  assert.deepEqual(live.map(v=>v.id),['track1','track3']);
  point('down',fader);
  point('move',fader,30);
  mix.frame(.25);
  assert.equal(live.length,4);
  point('move',fader,60);
  mix.frame(.25);
  assert.equal(live.length,5);
  assert.equal(live.at(-1).id,'track3');
  point('move',fader,120);
  point('cancel',fader);
  assert.equal(live.length,7);
  for (const {patch} of live.slice(-2)) assert.deepEqual(patch,{eq:[[85,-2,.73]]});
  assert.equal(mix.key({key:'Tab'}),true);
  assert.equal(undo.length,1);
  assert.equal(store.state.model.tracks[1].pan,1);
  assert.equal(store.state.model.tracks[3].pan,0);
  assert.deepEqual(store.state.model.tracks[2].eq,[]);
});

test('single: Tab before the next frame keeps the latest wide edit and existing vertex filters exactly once', t => {
  const {live,undo,loc,mix,point} = setup(t,4,['track0']);
  const {vertex,band} = loc;
  point('down',vertex);
  point('move',vertex,8,-20);
  point('up',vertex,8,-20);
  assert.equal(live.length,1);
  const filters = live[0].patch.eq.slice(1);
  assert.equal(filters.length,2);
  point('down',band);
  point('move',band,0,26);
  mix.frame(.25);
  assert.deepEqual(live.at(-1).patch.eq,[[137,-2,1.3],[85,-2,.73],...filters]);
  point('move',band,0,37);
  assert.equal(mix.key({key:'Tab'}),true);
  assert.equal(undo.length,1);
  const kept = store.state.model.arr;
  assert.deepEqual(kept.tracks[0].eq,[[137,-2,1.3],[85,-3,.73],...filters]);
  assert.deepEqual(kept.meta.roccia_vertices.track0.filters,filters);
  assert.deepEqual(kept.tracks.slice(1),undo[0].tracks.slice(1));
  assert.equal(live.at(-1).patch,null);
  mix.frame(.25);
  point('down',band);
  point('move',band,0,-15);
  point('up',band,0,-15);
  assert.deepEqual(live.at(-1).patch.eq,[[137,-2,1.3],[85,-2,.73],...filters]);
  assert.ok(mix.key({key:'Escape'}));
  assert.equal(undo.length,1);
});

test('neutral before first frame, cancellation and unmount do not leak a queued edit', t => {
  const {live,modes,undo,loc,mix,point} = setup(t,3);
  const {fader} = loc;
  point('down',fader);
  point('move',fader,0,36);
  point('move',fader);
  mix.frame(.25);
  point('up',fader);
  assert.equal(mix.pending,false);
  point('down',fader);
  point('move',fader,0,36);
  point('cancel',fader);
  point('down',fader);
  point('move',fader,0,36);
  mix.unmount();
  assert.deepEqual(live,[]);
  assert.deepEqual(modes,[]);
  assert.deepEqual(undo,[]);
});

function meterPanel(t) {
  const dom = installDom();
  t.after(() => dom.stop());
  dom.El.prototype.append = function(...children) {
    for (const child of children) { child.remove(); this.appendChild(child); }
  };
  dom.El.prototype.setAttribute = function(k,v) { this[k] = v; };
  const panel = dom.els.pannello;
  panel.replaceChildren = () => { panel.innerHTML = ''; };
  panel.querySelector = s => panel.children[0].children[s.endsWith('strong') ? 1:0];
  return panel;
}

test('estimated LUFS are labelled when the live observer stalls and replaced on recovery', t=>{
  const panel=meterPanel(t);
  const {mix}=setup(t,1,null,panel);
  const unit=panel.querySelector('header strong');
  const reading=panel.children[1].children[3];
  const pcm=Float32Array.from({length:48000},(_,i)=>.25*Math.sin(i*Math.PI/24));
  const observer={values:[-14.2],close() {}};
  store.services.audio.meterTracks=()=>observer;
  store.services.audio.sampleCached=()=>({numberOfChannels:1,duration:1,length:pcm.length,
    sampleRate:48000,getChannelData:()=>pcm});
  store.set({mode:'anteprima'});
  function frame() { mix.resize(); mix.frame(.25); }
  frame();
  assert.equal(unit.textContent,'LUFS-M');
  assert.equal(reading.textContent,'−14,2');
  observer.stale=true;
  frame();
  assert.equal(unit.textContent,'LUFS-M · STIMA');
  assert.match(reading.textContent,/^−[0-9]+,[0-9]$/);
  assert.notEqual(reading.textContent,'−14,2');
  store.set({playing:false});
  frame();
  observer.stale=false;
  observer.values=[-32.5];
  store.set({playing:true});
  frame();
  assert.equal(unit.textContent,'LUFS-M');
  assert.equal(reading.textContent,'−32,5');
});

test('meter changes touch only crossed thresholds, then clear when paused', t => {
  const panel=meterPanel(t);
  const {mix} = setup(t,1,null,panel);
  const lights = panel.children[1].children[2].children;
  let writes = 0, closed = 0;
  for (const light of lights) for (const key of ['add','remove']) {
    const change = light.classList[key];
    light.classList[key] = cls => { writes++; change(cls); };
  }
  const meter = { close() { closed++; } };
  store.services.audio.meterTracks = () => meter;
  store.set({mode:'anteprima'});
  function update(level) {
    meter.values = [level];
    mix.resize();
    mix.frame(1);
    return lights.filter(light => light.classList.contains('on')).length;
  }
  assert.equal(update(-21),6);
  assert.equal(writes,6);
  assert.equal(update(-20),6);
  assert.equal(writes,6);
  assert.equal(update(-28),4);
  assert.equal(writes,8);
  store.set({playing:false});
  assert.equal(update(-15),0);
  assert.equal(writes,12);
  assert.equal(closed,1);
});

test('Forma mirrors the stroke, applies instrument-specific effects and persists them together', t=>{
  const {mix,point,live,undo,loc}=setup(t,5,['track0','track1'],null,false);
  assert.ok(loc.band);
  const p={x:850,y:325};
  point('down',p);
  point('move',p,105,-62);
  point('up',p);
  assert.equal(live.length,2);
  assert.ok(live.every(({patch})=>patch.eq.length>=2 && patch.reverb>0 && patch.gain_db<0));
  assert.ok(live[0].patch.reverb<live[1].patch.reverb);
  point('down',p);
  point('move',p,0,45);
  point('cancel',p);
  assert.deepEqual(live.at(-1).patch,live[1].patch);
  assert.ok(mix.key({key:'Tab'}));
  assert.equal(undo.length,1);
  const next=store.state.model.arr;
  assert.deepEqual(next.tracks[0].eq,live[0].patch.eq);
  assert.equal(next.tracks[1].automation.find(a=>a.type==='reverb').points[0][1],live[1].patch.reverb);
  assert.deepEqual(next.tracks.slice(2),undo[0].tracks.slice(2));
  assert.deepEqual(Object.keys(next.meta.roccia_vertices),['track0','track1']);
});

test('live FFT, silence and pause share one editable axis without writing to the mix', t=>{
  const {mix,point,live,undo,G}=setup(t);
  const bins=new Float32Array(2048).fill(-Infinity);
  const dots=[];
  let reads=0;
  G.glyph=(x,y,ch)=>{ if (ch==='●') dots.push({x,y}); };
  store.services.audio.spectrum=()=>{
    reads++;
    return {left:bins,right:bins,binHz:12};
  };
  function draw() {
    dots.length=0;
    mix.resize();
    mix.frame(1);
    assert.equal(dots.length,24);
    return new Set(dots.map(p=>p.y)).size;
  }
  bins[9]=-16;
  assert.ok(draw()>1);
  bins[9]=-Infinity;
  assert.equal(draw(),1);
  bins[9]=-20;
  assert.ok(draw()>1);
  store.set({playing:false});
  assert.equal(draw(),1);
  assert.equal(reads,3);
  assert.deepEqual(live,[]);
  const target=dots[13];
  point('down',target);
  point('move',target,5,-25);
  assert.equal(draw(),2);
  assert.ok(live.length>0);
  point('up',target,5,-25);
  assert.equal(draw(),1);
  assert.ok(mix.pending);
  assert.ok(mix.key({key:'Escape'}));
  assert.equal(mix.pending,false);
  assert.deepEqual(undo,[]);
});

test('undo replays one preview gesture at a time without committing an arrangement', t => {
  const {live,undo,loc,mix,point} = setup(t);
  const stroke=(p,x,y)=>{
    point('down',p);
    for(let i=1;i<=12;i++) point('move',p,x*i/12,y*i/12);
    point('up',p,x,y);
  };
  stroke(loc.vertex,8,-20);
  const previous=live.slice(-46).map(v=>v.patch);
  stroke(loc.fader,0,50);
  assert.notDeepEqual(live.at(-1).patch,previous.at(-1));
  assert.equal(mix.undoTrial(),true);
  assert.deepEqual(live.slice(-46).map(v=>v.patch),previous);
  assert.equal(mix.pending,true);
  assert.equal(mix.key({key:'z',metaKey:true}),true);
  assert.equal(mix.pending,false);
  assert.ok(live.slice(-46).every(v=>v.patch===null));
  assert.equal(mix.undoTrial(),false);
  assert.deepEqual(undo,[]);
});

test('Protected mix channels keep their automation, gain and filters while neighbors are shaped',t=>{
  const {mix,point,live,undo}=setup(t,2,null,null,false);
  const a=structuredClone(store.state.model.arr);
  a.meta={roccia_locks:{track0:['automation','eq','gain','inserts']}};
  store.set({model:buildModel(a)});
  mix.frame(.25);
  const p={x:850,y:325};
  point('down',p);
  point('move',p,105,-62);
  point('up',p);
  assert.deepEqual(live.find(e=>e.id==='track0').patch,{});
  assert.ok(live.find(e=>e.id==='track1').patch.sculpt.length);
  mix.keep();
  assert.equal(undo.length,1);
  assert.deepEqual(store.state.model.arr.tracks[0],a.tracks[0]);
  assert.deepEqual(Object.keys(store.state.model.arr.meta.roccia_vertices),['track1']);
});

test('A fully gain-locked fader gesture creates no undo entry',t=>{
  const {mix,point,loc,undo}=setup(t,1);
  const a=structuredClone(store.state.model.arr);
  a.meta={roccia_locks:{track0:['gain']}};
  store.set({model:buildModel(a)});
  mix.frame(.25);
  const p=loc.fader;
  point('down',p);
  point('move',p,0,-80);
  point('up',p);
  mix.keep();
  assert.equal(undo.length,0);
  assert.equal(mix.pending,false);
});
