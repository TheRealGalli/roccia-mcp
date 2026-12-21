import test from 'node:test';
import assert from 'node:assert/strict';
import { firstMeter, measureExisting, backingTap } from '../../../src/roccia_music/studio/web/js/primo-mix.js';
import { voiceSpectrum } from '../../../src/roccia_music/studio/web/js/spettro-voce.js';

const sr=24000, hop=.05, size=sr*hop;
function take(amp,base=.18,hz=590,n=24) {
  const meter=firstMeter(n,sr,hop);
  const s=voiceSpectrum(new Float32Array(n),sr,hop);
  for (let k=0;k<n;k++) {
    const x=Float32Array.from({length:size},(_,i)=>k<3 ? 0 : amp*Math.sin(2*Math.PI*hz*i/sr));
    s.add(0,x,0,size,k);
    meter.add(0,x,0,size,k);
    meter.backing(k*hop+.01,(k<3 ? 1 : base)**2);
  }
  return meter.finish(s);
}

test('simultaneous windows only, adaptive EQ and conservative gain for quiet and loud leads',()=>{
  const r=take(.05);
  assert.equal(r.base_db,-14.9);
  assert.equal(r.active_s,r.paired_s);
  assert.ok(r.settings.eq.some(([hz,g])=>hz===590 && g<0));
  assert.ok(r.settings.voice_trim_db>0 && r.settings.voice_trim_db<=9);
  assert.ok(r.settings.base_trim_db<0 && r.settings.base_trim_db>=-18);
  const loud=take(.7,.1,220);
  assert.ok(loud.settings.voice_trim_db<0);
  assert.ok(!loud.settings.eq.some(([hz])=>hz===590));
  assert.ok(loud.settings.compressor.threshold_db>r.settings.compressor.threshold_db);
});
test('silence, very short, absent beat and clipping never trigger a blind gain boost',()=>{
  for (const r of [take(0),take(.0005),take(.8,.3,590,5)]) assert.equal(r.settings,undefined);
  const dry=take(.03,0);
  assert.equal(dry.base_db,null);
  assert.equal(dry.settings.voice_trim_db,0);
  const clip=take(1,1,1200);
  assert.equal(clip.clipped,true);
  assert.ok(clip.settings.voice_trim_db<=0 && clip.settings.master_trim_db<0);
});
test('existing takes use the audible part only and keep source PCM unchanged',async()=>{
  const buffer=data=>({length:data.length,sampleRate:sr,numberOfChannels:1,duration:data.length/sr,getChannelData:()=>data});
  const data=Float32Array.from({length:sr*2},(_,i)=>i<sr ? 1 : .15*Math.sin(i*.18));
  const voice={buffer:buffer(data),db:-3,clips:[{start:12,end:13,offset:1,gain:1}]};
  const backing=buffer(new Float32Array(sr).fill(.25));
  const before=data.slice();
  const report=await measureExisting(voice,backing,12,new AbortController().signal,voiceSpectrum);
  assert.equal(report.paired_s,1);
  assert.equal(report.clipped,false);
  assert.equal(report.track_db,-3);
  assert.deepEqual(data,before);
});
test('stereo backing tap keeps opposite phases, is passive and detaches precisely',()=>{
  const connections=new Set(['output']);
  const output={connect:x=>connections.add(x),disconnect:x=>connections.delete(x)};
  let index=0;
  const ctx={sampleRate:48000,createChannelSplitter:()=>({connect(){},disconnect(){}}),
    createAnalyser(){const value=index++ ? -.3 : .3;return {getFloatTimeDomainData:x=>x.fill(value)};}};
  const tap=backingTap(ctx,[output]);
  let value;
  tap.read({backing:(t,p)=>value=[t,p]},1);
  assert.ok(value[0]>.95 && value[0]<1 && Math.abs(value[1]-.09)<.00001);
  tap.close();
  assert.deepEqual([...connections],['output']);
});

test('quick backing follows note timing, trim, pan, pitch and automation without an offline render',async()=>{
  const {sampleBacking}=await import('../../../src/roccia_music/studio/web/js/bilancia.js');
  const {buildModel}=await import('../../../src/roccia_music/studio/web/js/model.js');
  const m=buildModel({bpm:120,bars:4,sounds:{pad:{file:'test',root_midi:48}},
    tracks:[{id:'pad',sound:'pad',bus:'music',pan:-1,gain_db:-3,parts:[{hits:[[1,0,1,60]]}],
      automation:[{type:'volume',points:[[0,-3],[3,-3]]}]}]});
  const data=new Float32Array(sr).fill(.25);
  const a={sample:async()=>({duration:1,numberOfChannels:1,sampleRate:sr,getChannelData:()=>data})};
  const b=await sampleBacking(m,m.tracks,a,'p',1,3,new AbortController().signal,()=>{});
  assert.equal(b.getChannelData(0)[0],0);
  assert.ok(Math.abs(b.getChannelData(0)[6200]-.25*10**(-6/20))<.0001);
  assert.equal(b.getChannelData(0)[9300],0);
  assert.equal(b.getChannelData(1)[6200],0);
});
