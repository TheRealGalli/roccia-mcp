import test from 'node:test';
import assert from 'node:assert/strict';
import {handheld} from '../../../src/roccia_music/studio/web/js/entry.js';
import {createPlayer,scratchGrain} from '../../../scripts/showcase/loops.js';

test('iPad with desktop UA stays in the showcase, a regular Mac can edit',()=>{
  const mac={platform:'MacIntel',userAgent:'Mozilla/5.0 (Macintosh)'};
  const fine=()=>({matches:false});
  assert.equal(handheld({...mac,maxTouchPoints:5},fine),true);
  assert.equal(handheld({...mac,maxTouchPoints:0},fine),false);
  assert.equal(handheld({userAgent:'Android'},fine),true);
  assert.equal(handheld({},()=>({matches:true})),true);
});

test('one timeline for direct switches, scroll crossfade and cancellation of stale decodes',async t=>{
  const starts=[],states=[];
  let now=25, unlock;
  class AudioContext {
    get currentTime(){return now;}
    resume(){}
    close(){}
    createGain(){return {connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}}};}
    createAnalyser(){return {connect(){}};}
    createBufferSource(){return {stop(){},connect(x){return x;},start(at,offset){starts.push([this.buffer,offset]);}};}
    decodeAudioData(bytes){return bytes;}
  }
  const doc=globalThis.document, fetch=globalThis.fetch, audio=globalThis.AudioContext;
  globalThis.document={getElementById(){return null;}};
  globalThis.AudioContext=AudioContext;
  const delayed=new Promise(r=>unlock=r);
  globalThis.fetch=async file=>({ok:true,arrayBuffer:()=>file.endsWith('4.mp3')?delayed:file});
  const player=createPlayer(state=>states.push(state));
  t.after(()=>{player.close();globalThis.AudioContext=audio;globalThis.document=doc;globalThis.fetch=fetch;});
  await player.play(0);
  now+=22.5;
  await player.play(1);
  assert.deepEqual(starts.at(-1),['demo/cenere-2.mp3',2.5]);
  now+=.5;
  await player.play(2,true);
  assert.equal(states.at(-1),'playing');
  assert.deepEqual(starts.at(-1),['demo/cenere-3.mp3',3]);
  await player.play(0,true); // queued fling, cancelled by pause

  player.pause();
  now+=12;
  await player.play(5,true);
  assert.equal(states.at(-1),'paused');
  const loading=player.play(3);
  await player.play(4);
  unlock('delayed');
  await loading;
  assert.deepEqual(starts.at(-1),['demo/cenere-5.mp3',3]);
  assert.equal(starts.length,4);
  const clip='data:audio/mpeg;base64,SUQz';
  globalThis.document={getElementById:()=>({textContent:JSON.stringify({'cenere-6.mp3':clip})})};
  globalThis.fetch=async()=>{throw Error('Standalone playback must not fetch');};
  const offline=createPlayer(state=>states.push(state));
  t.after(()=>offline.close());
  await offline.play(5);
  assert.equal(states.at(-1),'playing');
  assert.deepEqual([...new Uint8Array(starts.at(-1)[0])],[73,68,51]);
});

test('scroll scratch follows the drag direction, wraps and fades at both ends',()=>{
  const input=Float32Array.from({length:213},(_,i)=>Math.sin(i*.18));
  const l=new Float32Array(400), r=new Float32Array(400);
  scratchGrain(input,l,0,-1);
  scratchGrain(input,r,0,1);
  assert.notDeepEqual(l,r);
  for(const sample of [l,r]) {
    assert(sample.every(x=>Math.abs(x)<=1));
    assert(Math.abs(sample[0])+Math.abs(sample.at(-1))<.001);
    assert(Math.max(...sample)>.6);
  }
});
