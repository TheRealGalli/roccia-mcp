import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';
import { matchRows, melodicParts, contextualSwap, bestExcerpt } from '../../../src/roccia_music/studio/web/js/affinita.js';
import { spectrumBands, relief, settings, pickBand } from '../../../src/roccia_music/studio/web/js/frequenze.js';
import { voiceInk, voiceSpectrum } from '../../../src/roccia_music/studio/web/js/spettro-voce.js';
import { trimPCM, trimStem } from '../../../src/roccia_music/studio/web/js/scolpisci.js';
import { chainLines, renderLines } from '../../../src/roccia_music/studio/web/js/catena-suono.js';

test('808 keeps quiet upper registers small yet draggable and responds to a different source',()=>{
  const left=new Float32Array(2048).fill(-Infinity);
  const L={x0:0,x1:1000,cy:250,hh:200,labels:600};
  function shape(){
    const detail=new Float32Array(20);
    const levels=spectrumBands({left,right:left,binHz:10},detail);
    return relief(L,levels,settings([]),0,0,detail,true);
  }
  left[8]=-10;
  left[850]=-50;
  const bass=shape();
  const peak=(mesh,j)=>Math.max(...mesh.cols.slice(j+1,j+6).map(c=>L.cy-c[0].y));
  assert.ok(peak(bass,18)<peak(bass,0)*.15);
  assert.equal(pickBand(bass,{x:bass.cols[21][0].x,y:L.cy+12}),3);
  left[850]=-10;
  assert.ok(peak(shape(),18)>peak(bass,18)*6);
});

test('recorded voice bands distinguish three registers and flag a clipped sample in either channel',()=>{
  for (const [i,f] of [85,900,10500].entries()){
    const data=voiceSpectrum(new Float32Array(1),48000,4800);
    const x=Float32Array.from({length:4800},(_,k)=>.6*Math.sin(2*Math.PI*k*f/48000));
    data.add(0,x,0,x.length,0);
    assert.equal(data.bands.indexOf(Math.max(...data.bands)),i);
    assert.notEqual(voiceInk(data.bands,0,data.peaks[0]),'#FF454F');
    data.add(1,[-1],0,1,0);
    assert.equal(voiceInk(data.bands,0,data.peaks[0]),'#FF454F');
  }
});

test('horizontal edge trim is reversible, stereo, bounded, and fades only the cut side',()=>{
  const ctx={createBuffer(numberOfChannels,length,sampleRate){
    const data=Array.from({length:numberOfChannels},()=>new Float32Array(length));
    return {numberOfChannels,length,sampleRate,getChannelData:i=>data[i]};
  }};
  const src=ctx.createBuffer(2,100,1000);
  src.getChannelData(0).set(Array.from({length:100},(_,k)=>k));
  src.getChannelData(1).fill(-1);
  assert.equal(trimPCM(ctx,src,'start',0),src);
  const head=trimPCM(ctx,src,'start',.2);
  assert.equal(head.length,80);
  assert.equal(Math.abs(head.getChannelData(1)[0]),0);
  assert.equal(head.getChannelData(0)[5],25);
  assert.equal(head.getChannelData(0).at(-1),99);
  const tail=trimPCM(ctx,src,'end',1);
  assert.equal(tail.length,12);
  assert.equal(tail.getChannelData(1)[0],-1);
  assert.equal(tail.getChannelData(0).at(-1),0);
  assert.equal(src.getChannelData(0).at(-1),99);
});

test('a tuned synth takes the scored melody with exact timing while the original stem stays intact',()=>{
  const track={id:'lead',stem:'parts/lead_h1.wav',bus:'music',parts:[{from:0,to:4}],automation:[{type:'volume',points:[[0,-3]]}]};
  const m=buildModel({bpm:120,bars:4,tracks:[track,{...track,id:'voice',bus:'voce'}],sounds:{}});
  const score=new Map([['lead',{ppq:96,notes:[{start:12,stop:48,note:67,velocity:96},{start:12,stop:72,note:71,velocity:80}]}]]);
  const notes=melodicParts(score,m);
  const lead={category:'synth',role:'lead',root_midi:60,ref:'parts/synth.wav'};
  assert.deepEqual([...notes.keys()],['lead']);
  assert.ok(!matchRows(m).accepts(lead));
  assert.equal(matchRows(m,{notes}).choose(lead).id,'lead');
  const next=contextualSwap(m,'lead',lead,{root_midi:60},notes);
  const row=buildModel(next.arr).byId.get('lead');
  assert.equal(row.ref,lead.ref);
  assert.deepEqual(row.events.map(e=>[e.note,e.step,e.max_s,e.vel]),[[67,.5,.1875,96/127],[71,.5,.3125,80/127]]);
  assert.deepEqual(row.automation,track.automation);
  assert.equal(next.arr.meta.roccia_midi.lead.stem,track.stem);
  assert.equal(m.byId.get('lead').kind,'stem');
});

test('shouts take isolated existing attacks within the loop, preserving the rest',()=>{
  const hits=Array.from({length:16},(_,i)=>[i>>1,i%2*8,1]);
  const m=buildModel({bars:8,bpm:120,sounds:{clap:{file:'clap.wav'}},tracks:[{id:'clap',sound:'clap',bus:'drums',parts:[{hits}]}]});
  const shout={category:'vocal',role:'shout',ref:'shout.wav'};
  const swap=contextualSwap(m,'clap',shout,{},null,5,[2,7]);
  const next=buildModel(swap.arr);
  const accents=next.byId.get(swap.id).events;
  assert.ok(accents.length>1);
  assert.equal(accents.length+next.byId.get('clap').events.length,hits.length);
  assert.ok(accents.every((e,i)=>e.bar>=2 && e.bar<7 && (!i || e.t-accents[i-1].t>=4)));
  assert.equal(swap.parents.get(swap.id),'clap');
});

test('chain separates active EQ from render buses and stale baked effects',()=>{
  const strip={ref:'now',eq:[[85,2,1],[2100,-2,2]],send:0,gdb:0,pan:0,vol:1,pa:[1,1]};
  const lines=chainLines(strip,{ref:'old',strokes:[{trim:'start'}]});
  assert.deepEqual(lines.map(l=>l.name),['Bassi · EQ','Presenza · EQ','Livello']);
  const offline=renderLines({buses:{bass:{mono_below:150},music:{hp:300}}},['bass']);
  assert.deepEqual(offline.map(([key])=>key),['bass','Master']);
});

test('a late swell reaches a downbeat, and gated attacks before onset are ignored',()=>{
  const sound={category:'fx',role:'build',subcategory:'riser',ref:'pack:core/fx/riser/noise',duration_s:8};
  const m=buildModel({bars:16,bpm:120,sounds:{riser:{file:sound.ref,role:'build'},tss:{file:'hiss.wav',role:'fx'}},
    tracks:[{id:'riser',sound:'riser',bus:'fx',parts:[{hits:[[8,0,1]],align_end:true}]},
      {id:'tss',sound:'tss',bus:'fx',parts:[{hits:[[1,0,1],[2,0,1]],max_s:.26}]}]});
  const t=matchRows(m,{inContext:true}).choose(sound,null);
  assert.equal(t.id,'riser');
  const phrase=bestExcerpt(t,m,sound,null,0,8,.87);
  assert.ok(phrase.start<=8 && phrase.end>=16);
  assert.equal(bestExcerpt(m.byId.get('tss'),m,sound,null,0,8,.87),null);
});

test('solo and backing use the densest phrase, keeping a loop and the written melody',()=>{
  const events=[{t:0,vel:1},...Array.from({length:32},(_,i)=>({t:16+i*.5,note:60+i%6,vel:1}))];
  const sound={ref:'lead.wav',category:'synth',root_midi:60};
  const m={barS:2,bars:16}, row={events,bus:'music'};
  const phrase=bestExcerpt(row,m,sound,null,0,.5);
  assert.ok(phrase.start>15 && phrase.start<=16 && phrase.end>31.5);
  const loop=bestExcerpt(row,m,sound,[10,12],0,.5);
  assert.ok(loop.start>=20 && loop.end<=24);
});

test('a rising audition is playable even when the attack itself is under the floor',()=>{
  const row={bus:'music',events:[{t:0,vel:1}],automation:[{type:'volume',points:[[0,-70],[.25,-70],[.5,0]]}]};
  const sound={ref:'pad.wav',category:'synth'};
  assert.ok(bestExcerpt(row,{barS:2,bars:2},sound,null,0,1));
  assert.equal(bestExcerpt(row,{barS:2,bars:2},sound,null,0,.5),null);
});

test('a room impulse becomes a convolution on a real instrument',()=>{
  const m=buildModel({bars:4,bpm:120,sounds:{clap:{file:'clap.wav'}},tracks:[{id:'clap',sound:'clap',bus:'drums',parts:[{hits:[[0,0,1]]}]}]});
  const ir={ref:'room.wav',category:'ir'};
  const swap=contextualSwap(m,'clap',ir,{});
  assert.equal(swap.arr.tracks[0].automation[0].reverb.ir,ir.ref);
  assert.equal(buildModel(swap.arr).tracks[0].ref,'clap.wav');
  assert.equal(m.arr.tracks[0].automation,undefined);
});

test('trimming an aligned stem retains the timeline and fades both new boundaries',()=>{
  const ctx={createBuffer(numberOfChannels,length,sampleRate){
    const data=new Float32Array(length);
    return {numberOfChannels,length,sampleRate,getChannelData:()=>data};
  }};
  const src=ctx.createBuffer(1,1000,1000);
  src.getChannelData(0).fill(1);
  const head=trimStem(ctx,src,'start',.2);
  const out=trimStem(ctx,head,'end',.3).getChannelData(0);
  assert.equal(out.length,1000);
  assert.ok(out.slice(0,201).every(x=>x===0) && out.slice(699).every(x=>x===0));
  assert.ok(out[201]>0 && out[201]<1 && out[698]>0 && out[698]<1);
  assert.equal(out[500],1);
  assert.ok(src.getChannelData(0).every(x=>x===1));
});

test('lead and doubles keep distinct red and green palettes across frequency bands', () => {
  for (const bands of [null,[1,0,0],[0,1,0],[0,0,1]]) for (const peak of [.5,.9]) {
    const rgb = slot => voiceInk(bands,0,peak,slot).slice(1).match(/../g).map(s=>parseInt(s,16));
    const [r,g,b] = rgb(1), [dr,dg,db] = rgb(2);
    assert.ok(r>g && r>b && dg>dr && dg>db);
  }
});
