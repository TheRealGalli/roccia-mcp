import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-stub.mjs';
import { tuneKey,tuneVoice } from '../../../src/roccia_music/studio/web/js/voice-pitch.js';
import { openVoiceTune } from '../../../src/roccia_music/studio/web/js/voice-tune.js';
import { takePCM,voiceTimeline } from '../../../src/roccia_music/studio/web/js/take-montage.js';
import { voiceTakes } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { encodeWav,parseWav } from '../../../src/roccia_music/studio/web/js/wav.js';

const sr=24000;
const tone=(rate,hz)=>Float32Array.from({length:rate},(_,i)=>.3*Math.sin(i/rate*2*Math.PI*hz));
const buffer=ch=>({sampleRate:sr,numberOfChannels:1,length:ch.length,duration:ch.length/sr,getChannelData:()=>ch});
function frequency(x,rate) {
  const edges=[];
  for (let i=Math.floor(x.length*.1);i<x.length*.9;i++) if (x[i]>0 && x[i-1]<=0) edges.push(i);
  return rate*(edges.length-1)/(edges.at(-1)-edges[0]);
}
const hard={amount:1,naturalness:0,retune_ms:0};

test('correct pitches in a selected scale, preserving stereo timing, polarity and source samples',async()=>{
  for (const rate of [8000,16000,22050,44100,48000,96000]) {
    const x=tone(rate,224), y=x.map(v=>-v);
    const {channels:[a,b],seconds}=await tuneVoice([x,y],rate,hard);
    assert.ok(Math.abs(frequency(a,rate)-220)<.08);
    assert.ok(seconds>.9 && seconds<1);
    assert.deepEqual(x,tone(rate,224));
    assert.deepEqual(a.slice(0,rate*.02),x.slice(0,rate*.02));
    assert.ok(a.every((v,i)=>v===-b[i]));
  }
  assert.deepEqual(tuneKey('Bb min'),{key:'A#',scale:'minor'});
  assert.deepEqual(tuneKey('C♯ major'),{key:'C#',scale:'major'});
  assert.deepEqual(tuneKey(null),{key:'C',scale:'chromatic'});
  const x=tone(sr,229);
  const {channels:[a]}=await tuneVoice([x],sr,{...hard,key:'C',scale:'major'});
  const {channels:[b]}=await tuneVoice([x],sr,{...hard,key:'C',scale:'minor'});
  assert.ok(Math.abs(frequency(a,sr)-220)<.1);
  assert.ok(Math.abs(frequency(b,sr)-233.08)<.1);
});

test('naturalness and retune speed independently restore movement to a vibrato',async()=>{
  const x=tone(sr,220);
  let phase=0;
  for (let i=0;i<sr;i++) {
    phase+=2*Math.PI*(220+4*Math.sin(i/sr*2*Math.PI*5))/sr;
    x[i]=.3*Math.sin(phase);
  }
  const drift=ch=>{
    const f=[];
    for (let j=2;j<18;j++) f.push(frequency(ch.slice(j*sr/20,(j+1)*sr/20),sr));
    return Math.max(...f)-Math.min(...f);
  };
  const measure=async values=>drift((await tuneVoice([x],sr,{...hard,...values})).channels[0]);
  const locked=await measure({});
  assert.ok(locked<1);
  assert.ok(await measure({naturalness:1})>locked+3);
  assert.ok(await measure({retune_ms:200})>locked+3);
});

test('silence, noise, brief transients and disabled correction remain untouched',async()=>{
  let seed=5;
  const noise=Float32Array.from({length:sr},()=>((seed=seed*16807%2147483647)/2147483647-.5)*.8);
  for (const x of [new Float32Array(sr),noise,tone(sr,224).slice(0,1600)]) {
    const result=await tuneVoice([x],sr,hard);
    assert.equal(result.seconds,0);
    assert.deepEqual(result.channels[0],x);
  }
  const x=tone(sr,223);
  assert.deepEqual((await tuneVoice([x],sr,{amount:0})).channels[0],x);
  await assert.rejects(tuneVoice([x],sr,{retune_ms:Infinity}),/Parametri/);
  await assert.rejects(tuneVoice([x],sr,hard,AbortSignal.abort()),/abort/i);
});

test('a single trimmed part retains offset and gain, while a loop can be tuned once only',()=>{
  const data=tone(sr,224), buf=buffer(data), model={barS:1,bars:6};
  const take={parts:[{from:2,to:2.5,gain_db:-2,length_bars:.5,offset_s:.2}]};
  const single=voiceTimeline(take,buf,model);
  assert.deepEqual(single.parts,take.parts);
  assert.equal(single.flat,false);
  const slice=single.range(2.1,2.4);
  assert.deepEqual(slice.dry[0],data.slice(sr*.3,sr*.6));
  const [altered]=slice.replace([new Float32Array(slice.dry[0].length)]);
  assert.deepEqual(altered.slice(0,sr*.3),data.slice(0,sr*.3));
  assert.deepEqual(altered.slice(sr*.6),data.slice(sr*.6));
  assert.throws(()=>single.range(1,2.2),/frase/);
  const loop={parts:[{from:1,to:4,length_bars:1,gain_db:-4}]};
  const timeline=voiceTimeline(loop,buf,model);
  assert.equal(timeline.flat,true);
  const [pcm]=timeline.range(2,3).replace([new Float32Array(sr)]);
  const [heard]=takePCM({parts:timeline.parts},buffer(pcm),model,0,6);
  const [dry]=takePCM(loop,buf,model,0,6);
  assert.deepEqual(heard.slice(0,sr*2),dry.slice(0,sr*2));
  assert.ok(heard.slice(sr*2,sr*3).every(v=>v===0));
  assert.deepEqual(heard.slice(sr*3),dry.slice(sr*3));
  assert.deepEqual(data,tone(sr,224));
});

async function setup({outside=false}={}) {
  installDom();
  const create=document.createElement;
  document.createElement=tag=>{
    const dialog=create(tag);
    dialog.setAttribute=()=>{};
    dialog.showModal=()=>{ dialog.open=true; };
    dialog.close=()=>{dialog.open=false; dialog.onclose();};
    return dialog;
  };
  const arr={bpm:240,bars:5,key:'A minor',tracks:[{id:'voce',bus:'voce',role:'lead',stem:'parts/dry.wav',pan:-.1,
    parts:[{from:2,to:3,length_bars:1}]}]};
  const model=buildModel(arr);
  const state={project:{p:'progetti/demo'},version:'v2',model};
  const previews=[],commits=[],files=[];
  const samples=tone(sr,224);
  const audio={stop(){},unlock(){},ctx:{
    currentTime:0,
    createBuffer:(n,length,rate)=>({duration:length/rate,copyToChannel:ch=>previews.push(ch.slice())}),
    createBufferSource:()=>({connect(){},start(){},stop(){}}),
    createGain:()=>({gain:{setValueAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}}),
  }};
  const api={
    readSound:async()=>encodeWav([samples],sr,32),
    saveProcessed:async(p,name,wav,ref,params)=>{ files.push({p,name,wav,ref,params}); return {file:'parts/edited.wav'}; },
  };
  const actions={apply:(_,fn)=>commits.push(fn(arr))};
  const store={state,services:{api,audio,actions},on:()=>()=>{},emit(){}};
  const dialog=await openVoiceTune(store,'voce',outside ? [0,1] : [2.25,2.75]);
  const get=cls=>dialog.querySelector('.'+cls);
  for (const [name,val] of [['amount',100],['naturalness',0],['retune_ms',0]]) get('vt-'+name).value=String(val);
  return {dialog,get,previews,commits,files,store,samples};
}

test('A/B and saved WAV use the same exact phrase, recipe and source rate · original remains selectable',async()=>{
  const {dialog,get,previews,commits,files,samples}=await setup();
  assert.equal(get('vt-from').value,'2.25');
  assert.equal(get('vt-to').value,'2.75');
  assert.equal(get('vt-key').value,'A');
  assert.equal(get('vt-scale').value,'minor');
  assert.ok(get('vc-apply').disabled);
  await get('vt-before').onclick();
  await get('vt-after').onclick();
  assert.equal(previews.length,2,get('vc-status').textContent);
  assert.deepEqual(previews[0],samples.slice(sr/4,3*sr/4));
  assert.ok(Math.abs(frequency(previews[1],sr)-220)<.1);
  assert.equal(files.length,0);
  assert.equal(get('vc-apply').disabled,false);
  await get('vc-apply').onclick();
  assert.equal(dialog.open,false);
  assert.equal(files.length,1);
  assert.equal(files[0].ref,'parts/dry.wav');
  const {sampleRate,channels:[x]}=parseWav(files[0].wav);
  assert.equal(sampleRate,sr);
  assert.deepEqual(x.slice(sr/4,3*sr/4),previews[1]);
  assert.deepEqual(x.slice(0,sr/4),samples.slice(0,sr/4));
  assert.deepEqual(x.slice(3*sr/4),samples.slice(3*sr/4));
  assert.equal(commits.length,1);
  const edited=commits[0];
  assert.deepEqual(voiceTakes(edited,'voce').map(t=>t.stem),['parts/dry.wav','parts/edited.wav']);
  assert.equal(edited.tracks[0].pan,-.1);
  const recipe=edited.meta.voice_edits['parts/edited.wav'];
  assert.deepEqual(recipe,files[0].params.montaggio);
  assert.deepEqual(recipe.steps[0],{action:'pitch_correct',from:2.25,to:2.75,key:'A',scale:'minor',...hard});
});

test('changed settings invalidate the preview and an external project change blocks saving',async()=>{
  const {dialog,get,store,commits,files}=await setup();
  await get('vt-after').onclick();
  get('vt-from').value='2.5';
  dialog.querySelector('fieldset').oninput({target:get('vt-from')});
  assert.equal(get('vc-apply').disabled,true);
  await get('vc-apply').onclick();
  assert.equal(files.length,0);
  await get('vt-after').onclick();
  store.state.version='v3';
  await get('vc-apply').onclick();
  assert.match(get('vc-status').textContent,/cambiato/);
  assert.equal(files.length,0);
  assert.equal(commits.length,0);
  dialog.close();
});

test('a range outside this take requires choosing a new one and a source lock prevents writing a WAV',async()=>{
  const {dialog,get,store,files}=await setup({outside:true});
  await get('vt-after').onclick();
  assert.ok(get('vc-apply').disabled);
  get('vt-all').onclick();
  await get('vt-after').onclick();
  assert.equal(get('vc-apply').disabled,false);
  store.state.model.arr.meta={roccia_locks:{voce:['source']}};
  await get('vc-apply').onclick();
  assert.match(get('vc-status').textContent,/bloccato/);
  assert.equal(files.length,0);
  dialog.close();
});

test('Auto remeasures the corrected take against a simultaneous music bus, leaving the backing file alone',async()=>{
  const {get,store,commits,files}=await setup();
  const events=[];
  store.emit=(name,value)=>events.push({name,value});
  const arr=store.state.model.arr;
  arr.tracks.push({id:'synth',bus:'music',stem:'parts/synth.wav',parts:[{from:2,to:3,length_bars:1}]});
  store.services.audio.sample=async ref=>buffer(ref==='parts/edited.wav' ?
    parseWav(files[0].wav).channels[0] : tone(sr,137));
  get('vt-mix').checked=true;
  await get('vt-after').onclick();
  await get('vc-apply').onclick();
  const report=events.find(e=>e.name==='firstMix')?.value;
  assert.equal(report?.stem,'parts/edited.wav',JSON.stringify(events));
  assert.ok(report.settings.duck_db>0);
  assert.deepEqual(commits[0].meta.first_mix['parts/edited.wav'],report);
  assert.deepEqual(commits[0].tracks[1],arr.tracks[1]);
  assert.equal(files.length,1);
});
