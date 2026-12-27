import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { automationAt } from '../../../src/roccia_music/studio/web/js/audio.js';
import { analyzeSpace, spaceDraft } from '../../../src/roccia_music/studio/web/js/spazio-misura.js';
import { openSpace } from '../../../src/roccia_music/studio/web/js/spazio-voce.js';
import { installDom } from './dom-stub.mjs';

const rate=48000;
function tone(hz,from=0,to=4,amp=.24) {
  const x=Float32Array.from({length:rate*4},(_,i)=>i>=from*rate && i<to*rate ? amp*Math.sin(2*Math.PI*hz*i/rate) : 0);
  const inverse=x.map(v=>-v);
  return {sampleRate:rate,numberOfChannels:2,length:x.length,duration:4,getChannelData:i=>i ? inverse : x};
}

const stem=(id,bus='music',extra={})=>({id,bus,stem:id+'.wav',parts:[{from:0,to:4,length_bars:4}],...extra});
const volume=t=>t.automation.find(a=>a.type==='volume').points;
const range=[1,3];
function fixture() {
  const arr={bpm:240,bars:4,tracks:[
    stem('lead','voce',{role:'lead'}),
    stem('pad','music',{automation:[{type:'pan',points:[[0,.1]]},{type:'volume',points:[[0,1],[1.7,-2],[4,-1]]}]}),
    stem('chords','keys'),stem('kick','drums'),stem('sub','music',{role:'bass'}),
    stem('muted','music',{mute:true}),stem('low'),stem('high'),stem('quiet'),stem('late'),
    stem('locked'),stem('fixed'),stem('stacked','music',{automation:[{type:'volume',points:[[0,0]]},{type:'volume',points:[[0,0]]}]}),
  ],meta:{roccia_locks:{locked:['gain'],fixed:['automation']}}};
  const voice=tone(1750,1.35,2.1);
  const common=tone(1750);
  const samples={lead:voice,pad:common,chords:tone(1750,1.65,2.9),low:tone(137),high:tone(2750),quiet:tone(1750,0,4,.0002),late:tone(1750,2.5,4)};
  const calls=[];
  const audio={sample:async ref=>{calls.push(ref); return samples[ref.split('.')[0]] || common;}};
  return {model:buildModel(arr),range,signal:new AbortController().signal,audio,calls};
}

test('simultaneous presence by band and channel, with drum/sub, mute and lock exclusions',async()=>{
  const options=fixture();
  const report=await analyzeSpace(options);
  assert.deepEqual(report.rows.map(t=>t.id),['pad','chords']);
  assert.ok(report.skipped.some(t=>t.includes('locked')));
  assert.ok(report.skipped.some(t=>t.includes('fixed')));
  assert.ok(report.skipped.some(t=>t.includes('stacked')));
  for (const id of ['locked','fixed','kick','sub','muted','stacked']) assert.ok(!options.calls.includes(id+'.wav'));
  const [a,b]=report.rows;
  assert.equal(a.runs.length,1);
  assert.ok(Math.abs(a.runs[0].start-1.35)<1e-6);
  assert.ok(Math.abs(a.runs[0].end-2.1)<1e-6);
  assert.ok(Math.abs(b.runs[0].duration-.45)<1e-6);
});

test('one bounded editable volume lane preserves existing slopes, all other parameters, dry sources and exterior',async()=>{
  const options=fixture(), {model}=options;
  const snapshot=structuredClone(model.arr);
  const report=await analyzeSpace(options);
  const {arr,changed}=spaceDraft(model,report,1,new Set(['pad']));
  assert.deepEqual(model.arr,snapshot);
  assert.equal(changed.length,1);
  assert.deepEqual(arr.tracks[0],snapshot.tracks[0]);
  assert.deepEqual(arr.tracks.slice(2),snapshot.tracks.slice(2));
  assert.deepEqual(arr.tracks[1].automation[0],snapshot.tracks[1].automation[0]);
  assert.equal(arr.tracks[1].automation.length,2);
  const from=volume(snapshot.tracks[1]),to=volume(arr.tracks[1]);
  for (let i=0;i<=400;i++) {
    const t=i*.01;
    const delta=automationAt(from,t)-automationAt(to,t);
    assert.ok(delta>=-1e-8 && delta<=2.500001);
    if (t<=1.3 || t>=2.27) assert.ok(Math.abs(delta)<1e-9);
    if (t>=1.35 && t<=2.1) assert.ok(delta>2.2);
  }
  assert.equal(changed[0].voice,'lead');
  assert.deepEqual(changed[0].range,range);
  assert.ok(to.every((p,i)=>!i || to[i-1][0]<p[0]));
  const next=buildModel(arr);
  const repeated=await analyzeSpace({...options,model:next});
  const again=spaceDraft(next,repeated,1,new Set(['pad']));
  assert.equal(again.changed.length,0);
  assert.equal(again.arr,arr);
  const softer=spaceDraft(next,repeated,.5,new Set(['pad']));
  assert.ok(Math.abs(softer.changed[0].db-changed[0].db/2)<.01);
  assert.equal(softer.arr.meta.voice_space.moves.length,1);
  assert.ok(Math.abs(automationAt(from,1.7)-automationAt(volume(softer.arr.tracks[1]),1.7)-softer.changed[0].db)<.01);
});

test('deduct Auto reserve, reject printed mixes, prevent overwriting hand-edited points or previous overlapping ranges',async()=>{
  const opts=fixture();
  const monitor={auto:true,first_mix:{settings:{duck_db:1.8}}};
  const report=await analyzeSpace({...opts,monitor});
  const {arr,changed}=spaceDraft(opts.model,report,1);
  assert.ok(changed.every(r=>r.db<=.7));
  const short=await analyzeSpace({...opts,range:[1,2],model:buildModel(arr)});
  assert.equal(short.rows.length,0);
  volume(arr.tracks[1])[2][1]=-10;
  const manual=await analyzeSpace({...opts,model:buildModel(arr)});
  assert.deepEqual(manual.rows.map(t=>t.id),['chords']);
  assert.ok(manual.skipped.some(s=>s.includes('pad')));
  await assert.rejects(analyzeSpace({...opts,monitor:{auto:true}}),/Auto/);
  await assert.rejects(analyzeSpace({...opts,monitor:{incorporato:true}}),/incorporato/);
  await assert.rejects(analyzeSpace({...opts,signal:AbortSignal.abort()}),/abort/i);
});

test('a shifted, trimmed take follows the actual source offset and muted intervals never trigger ducking',async()=>{
  const opts=fixture();
  const arr=opts.model.arr;
  arr.tracks[0].parts=[{from:2,to:3,offset_s:1.25,length_bars:1}];
  arr.tracks[0].automation=[{type:'volume',points:[[0,-80],[2.5,-80],[2.51,0]]}];
  const report=await analyzeSpace({...opts,model:buildModel(arr)});
  assert.deepEqual(report.rows.map(t=>t.id),['pad','chords','late']);
  assert.ok(report.rows.every(row=>row.runs[0].start>=2.5 && row.runs[0].end<=2.86));
});

test('preview borrows the transport, A/B is reversible, Apply is one command, stale projects cannot commit',async()=>{
  const {model,audio}=fixture();
  installDom();
  const create=document.createElement;
  document.querySelector=()=>null;
  const state={model,project:{p:'progetti/demo'},version:'v2',selection:{tracks:['lead'],bars:range},loop:[0,1],playing:false};
  const commits=[],previews=[],origins=[];
  const services={audio,actions:{apply:(label,fn)=>commits.push(fn(model.arr)),toast(){}}};
  const handlers={};
  const store={services,state,on:(key,fn)=>{handlers[key]=fn;return ()=>delete handlers[key];}};
  Object.assign(audio,{stop:()=>{state.playing=false;},position:()=>.4,seek:t=>origins.push(t),
    setLoop:loop=>{state.loop=loop;},update:m=>previews.push(m),play:()=>{state.playing=true;}});
  document.createElement=tag=>{
    const el=create(tag);
    el.setAttribute=()=>{};
    el.append=(...items)=>items.forEach(item=>el.appendChild(item));
    if(tag==='dialog') {
      el.showModal=()=>{el.open=true;};
      el.close=()=>{el.open=false;el.onclose();};
      const query=el.querySelector.bind(el);
      el.querySelector=sel=>{
        const item=query(sel);
        if (!item) return item;
        item.setAttribute=()=>{};
        if (sel==='input[type=range]' && !item.value) item.value='70';
        return item;
      };
    }
    return el;
  };
  const dialog=await openSpace(store);
  const get=sel=>dialog.querySelector('.sv-'+sel);
  assert.ok(get('play').onclick,dialog.querySelector('.vc-status').textContent);
  await get('play').onclick();
  assert.ok(previews.at(-1).arr.meta.voice_space);
  get('before').onclick();
  assert.deepEqual(previews.at(-1).arr,model.arr);
  get('save').onclick();
  assert.equal(commits.length,0);
  get('after').onclick();
  get('save').onclick();
  assert.equal(commits.length,1);
  assert.equal(commits[0].meta.voice_space.moves.length,2);
  assert.equal(previews.at(-1),model);
  assert.deepEqual(state.loop,[0,1]);
  assert.deepEqual(origins,[.4]);
  const stale=await openSpace(store);
  await stale.querySelector('.sv-play').onclick();
  const prior=previews.length;
  state.version='v3';
  handlers.change();
  stale.querySelector('.sv-save').onclick();
  assert.equal(commits.length,1);
  assert.equal(stale.open,false);
  assert.equal(previews.length,prior);
  assert.deepEqual(state.loop,[0,1]);
});

test('a selected muted voice is not silently replaced, and hard panning separates concurrent tones',async()=>{
  const opts=fixture(), arr=opts.model.arr;
  arr.tracks.push(stem('voce-2','voce',{mute:true}));
  arr.tracks[0].pan=-1;
  arr.tracks[1].pan=1;
  arr.tracks[1].automation=[];
  const model=buildModel(arr);
  await assert.rejects(analyzeSpace({...opts,model,selection:{tracks:['voce-2']}}),/Attiva/);
  const report=await analyzeSpace({...opts,model});
  assert.deepEqual(report.rows.map(t=>t.id),['chords']);
});

test('a pitched event is measured at its played note and keeps the programmed velocity and notes',async()=>{
  const opts=fixture(), arr=opts.model.arr;
  arr.sounds={keys:{file:'keys.wav',root_midi:60}};
  arr.tracks.push({id:'synth',sound:'keys',bus:'music',parts:[{hits:[[1,0,1,72]]}]});
  const sample=opts.audio.sample, source=tone(875);
  opts.audio.sample=ref=>ref==='keys.wav' ? source : sample(ref);
  const model=buildModel(arr);
  const report=await analyzeSpace({...opts,model});
  assert.ok(report.rows.some(t=>t.id==='synth'));
  const {arr:next}=spaceDraft(model,report,.7);
  assert.deepEqual(next.tracks.at(-1).parts,arr.tracks.at(-1).parts);
  assert.equal(next.tracks.at(-1).automation[0].type,'volume');
  arr.tracks.at(-1).parts[0].hits[0][3]=60;
  const lower=await analyzeSpace({...opts,model:buildModel(arr)});
  assert.ok(!lower.rows.some(t=>t.id==='synth'));
});
