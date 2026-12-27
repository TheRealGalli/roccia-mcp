import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from '../../../src/roccia_music/studio/web/js/store.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { createVoiceLanes } from '../../../src/roccia_music/studio/web/js/tela-voce.js';
import { fitCam, telaLayout } from '../../../src/roccia_music/studio/web/js/vista-geo.js';
import tela from '../../../src/roccia_music/studio/web/js/tela.js';

function dense() {
  const hits=Array.from({length:128},(_,i)=>[Math.floor(i/4),4*(i%4),.75]);
  return buildModel({bars:32,tracks:Array.from({length:8},(_,i)=>({
    id:'s'+i,bus:'music',sound:'sample',parts:[{hits}],
  }))});
}

function view(t,model=dense()) {
  store._reset();
  const old=globalThis.document;
  const stats={images:0,captures:0,copies:0,hits:0,rects:0};
  globalThis.document={
    fonts:{status:'loaded'},
    createElement(tag) {
      assert.equal(tag,'canvas');
      stats.images++;
      return {getContext:()=>({drawImage(){stats.captures++;}})};
    },
  };
  const canvas={width:1200,height:740};
  const G={
    canvas,w:canvas.width,h:canvas.height,
    ctx:{save(){},restore(){},setTransform(){},drawImage(){stats.copies++;}},
    hit(){stats.hits++;},rect(){stats.rects++;},clear(){},glyph(){},text(){},line(){},
  };
  store.set({model,project:{p:'session'},playing:true});
  tela.mount({store,G});
  t.after(()=>{
    tela.unmount();
    store._reset();
    if (old===undefined) delete globalThis.document;
    else globalThis.document=old;
  });
  return {canvas,stats};
}

test('a dense Tela draws the score once, keeping the playhead, edits and voice lanes live', t=>{
  const {stats}=view(t);
  tela.frame(null,0);
  assert.equal(stats.hits,1024);
  assert.equal(stats.captures,1);
  for(let i=0;i<30;i++) tela.frame(0,.016);
  assert.equal(stats.hits,1024+30*8);
  assert.equal(stats.copies,30);
  const changes=[
    {mute:['s0']}, {solo:['s1']}, {loop:[1,3]},
    {selection:{hits:[{track:'s1',bar:0,step:0}]}},
    {diff:{tracks:{s1:{isNew:true}}}},
    {model:dense()}, {voiceDrafts:[{slot:1,from:0}]},
  ];
  for(const [i,change] of changes.entries()) {
    store.set(change);
    tela.frame(null,0);
    assert.equal(stats.captures,2+i);
    tela.frame(null,0);
    assert.equal(stats.copies,31+i);
  }
  const rects=stats.rects;
  tela.frame(null,0);
  assert(stats.rects>rects,'the draft still paints over the cached notes');
  assert.equal(stats.images,1);
  tela.resize();
  tela.frame(null,0);
  assert.equal(stats.captures,changes.length+2);
});

test('small arrangements and oversized canvases do not allocate a bitmap', t=>{
  const {canvas,stats}=view(t,buildModel({bars:4,tracks:[]}));
  tela.frame(null,0);
  assert.equal(stats.images,0);
  canvas.width=4096;
  canvas.height=2160;
  store.set({model:dense()});
  tela.frame(null,0);
  tela.frame(null,0);
  assert.equal(stats.images,0);
  assert.equal(stats.hits,2048);
});

test('remounts share a dry waveform scan, retry failures and respect replacement audio at the same path', async()=>{
  const model=buildModel({bars:8,tracks:[{id:'voce',bus:'voce',stem:'v.wav',parts:[{from:0,to:1}]}]});
  const L=telaLayout(model,1200,740);
  const ctx={L,cam:fitCam(L.total),st:{},state:()=>({alpha:1})};
  const G={line(){},text(){},rect(){}};
  let reads=0;
  function buffer() {
    return {duration:1,length:1000,sampleRate:1000,numberOfChannels:1,
      getChannelData(){reads++;return new Float32Array(1000);}};
  }
  let decoded=buffer();
  const services={audio:{sample:async()=>decoded,sampleCached:()=>decoded}};
  function mount() {
    const done=Promise.withResolvers();
    createVoiceLanes(done.resolve)(G,ctx,model,services,null);
    return done.promise;
  }
  await Promise.all([mount(),mount()]);
  await mount();
  assert.equal(reads,1);
  decoded=buffer();
  await mount();
  assert.equal(reads,2);
  decoded=buffer();
  const read=decoded.getChannelData;
  decoded.getChannelData=()=>{throw Error('not ready');};
  await mount();
  decoded.getChannelData=read;
  await mount();
  assert.equal(reads,3);
});
