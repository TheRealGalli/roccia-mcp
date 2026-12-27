import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { decodeEffect, openEffects } from '../../../src/roccia_music/studio/web/js/confronto-effetti.js';

function wav(frames=4800) {
  const size=6*frames, raw=new ArrayBuffer(44+size), data=new DataView(raw);
  for (const [k,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
    new Uint8Array(raw,k,s.length).set(new TextEncoder().encode(s));
  for (const [k,n] of [[4,36+size],[16,16],[24,48000],[28,288000],[40,size]]) data.setUint32(k,n,true);
  for (const [k,n] of [[20,1],[22,2],[32,6],[34,24]]) data.setUint16(k,n,true);
  return raw;
}
const decodeAudioData=async raw=>{
  const length=(raw.byteLength-44)/6;
  const data=[0,1].map(()=>new Float32Array(length).fill(.25));
  return {length,sampleRate:48000,numberOfChannels:2,getChannelData:i=>data[i]};
};

test('WAV format and length checks precede playback, and the loop has soft edges',async()=>{
  const b=await decodeEffect({decodeAudioData},wav());
  for(const ch of [0,1]){
    const x=b.getChannelData(ch);
    assert.deepEqual([x[0],x[200],x.at(-1)],[0,.25,0]);
  }
  await assert.rejects(decodeEffect({decodeAudioData},wav().slice(0,-1)));
  const bad=wav();
  new Uint8Array(bad)[34]=16;
  await assert.rejects(decodeEffect({decodeAudioData},bad));
  await assert.rejects(decodeEffect({decodeAudioData:()=>decodeAudioData(wav(2000))},wav()));
});

function setup(t,count=2){
  const dom=installDom();
  dom.El.prototype.append=dom.El.prototype.appendChild;
  dom.El.prototype.showModal=function(){this.open=true;};
  dom.El.prototype.close=function(){this.open=false;};
  document.querySelector=()=>null;
  globalThis.cancelAnimationFrame=clearTimeout;
  t.after(()=>dom.stop());
  const state={project:{p:'brano'},version:'v2',model:{},playing:true};
  const clips=['A','B1','B2','B3'].slice(0,count).map(id=>({id,label:id+' prova'}));
  const report={base:'v2',scope:'source',track:'lead',clips};
  const starts=[],stops=[],levels=[],loads=[];
  const ctx={state:'running',currentTime:0,decodeAudioData,
    createBufferSource:()=>({connect:g=>g,start(...args){assert.ok(this.loop);starts.push(args);},stop:time=>stops.push(time)}),
    createGain:()=>{
      const i=levels.length;
      levels.push(0);
      return {connect(){},gain:{cancelScheduledValues(){},setValueAtTime(){},linearRampToValueAtTime:x=>levels[i]=x}};
    }};
  const api={effectAudio:async(r,c)=>{assert.equal(r,report);assert.ok(clips.includes(c));loads.push(c.id);return wav();}};
  const audio={ctx,stop(){state.playing=false;}};
  let change;
  const store={state,services:{api,audio},on:(_,fn)=>{change=fn; return ()=>{change=null;};}};
  const dialog=openEffects(store,report);
  const elements=node=>[node,...node.children.flatMap(elements)];
  const all=css=>elements(dialog).filter(n=>n.className===css);
  return {dialog,play:all('ce-play')[0],choices:all('ce-clip'),state,starts,stops,levels,loads,ctx,audio,change};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

for(const n of [2,3,4]) test(n+' clips start together, switch by gain only and stop on transport or project changes',async t=>{
  const x=setup(t,n);
  await tick();
  assert.equal(x.loads.length,n);
  assert.equal(x.starts.length,0);
  await x.play.onclick();
  assert.equal(x.state.playing,false);
  assert.equal(x.starts.length,n);
  assert.ok(x.starts.every(args=>args[0]===x.starts[0][0]));
  assert.equal(x.levels[0],1);
  x.ctx.currentTime=.055;
  await x.choices.at(-1).onclick();
  assert.equal(x.starts.length,n);
  assert.equal(x.levels[0],0);
  assert.equal(x.levels.at(-1),1);
  x.state.playing=true;
  x.change();
  assert.equal(x.stops.length,n);
  await x.play.onclick();
  assert.equal(x.starts.length,2*n);
  x.state.project={p:'nuovo'};
  x.change();
  assert.equal(x.stops.length,2*n);
  assert.equal(x.dialog.open,false);
});
test('closing during audio unlock cannot start an orphan loop',async t=>{
  const x=setup(t);
  await tick();
  let resolve;
  x.audio.unlock=()=>new Promise(r=>{resolve=r;});
  const pending=x.play.onclick();
  x.dialog.oncancel({preventDefault(){}});
  resolve();
  await pending;
  assert.equal(x.starts.length,0);
});
