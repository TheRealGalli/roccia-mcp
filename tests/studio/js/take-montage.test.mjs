import test from 'node:test';
import assert from 'node:assert/strict';
import { takePCM, spliceTake, saveMontage } from '../../../src/roccia_music/studio/web/js/take-montage.js';
import { editTake } from '../../../src/roccia_music/studio/web/js/take-edit.js';
import { voiceTakes, setVoiceTake, voiceSlot } from '../../../src/roccia_music/studio/web/js/linee-voce.js';
import { buildModel } from '../../../src/roccia_music/studio/web/js/model.js';

const base={stem:'parts/voce.wav',parts:[{from:2,to:4,length_bars:2}]};
const donor={stem:'parts/doppia.wav',parts:[{from:1,to:3,length_bars:2}]};
const song=()=>setVoiceTake({bpm:240,bars:6,tracks:[{id:'voce',bus:'voce',role:'lead',pan:.3,...base}]},'voce',null,donor);
const samples=(x,n=2000)=>new Float32Array(n).fill(x);
const buffer=(ch)=>({duration:ch.length/1000,length:ch.length,sampleRate:1000,numberOfChannels:1,getChannelData:()=>ch});

test('timeline includes silence, repeated parts, gain and the offset into a donor file',()=>{
  const take={...base,parts:[{from:1,to:5,length_bars:2,gain_db:-6}]};
  const source=samples(1); source.fill(.25,1000);
  const [ch]=takePCM(take,buffer(source),{barS:1,bars:6},0,6);
  assert.equal(ch[0],0);
  assert.equal(ch[5000],0);
  assert.ok(Math.abs(ch[1300]-.501187)<1e-5);
  assert.equal(ch[1600],ch[3600]);
  assert.equal(ch[1600],ch[2600]*4);
  const [slice]=takePCM(take,buffer(source),{barS:1,bars:6},2.4,3.4);
  assert.deepEqual(slice,ch.slice(2400,3400));
});

test('comp a stereo fragment into a mono line, preserve timing, splice edges and source PCM',()=>{
  const ch=samples(.5);
  const step={action:'replace',from:2.5,to:3};
  const pcm=spliceTake([ch],[samples(.25,500),samples(-.25,500)],step,1000,2);
  assert.equal(pcm[0][500],.5);
  assert.equal(pcm[0][750],.25);
  assert.equal(pcm[1][750],-.25);
  assert.equal(pcm[1][999],.5);
  const [cut]=spliceTake(pcm,null,{...step,action:'cut'},1000,2);
  const [keep]=spliceTake(pcm,null,{...step,action:'keep'},1000,2);
  assert.equal(cut[750],0);
  assert.equal(cut[1100],.5);
  assert.equal(keep[750],.25);
  assert.equal(keep[1100],0);
  assert.equal(ch[750],.5);
  assert.equal(pcm[0][750],.25);
  assert.throws(()=>spliceTake(pcm,[samples(0,500)],step,1000,2),/Nessuna voce/);
  assert.throws(()=>spliceTake(pcm,null,{...step,from:1},1000,2),/intervallo/);
});

test('a saved montage is an independent take and moving a lead to doubles updates its role',()=>{
  const arr=song();
  const recipe={base,steps:[{action:'replace',from:2.25,to:2.8,source:donor}],parts:base.parts,bpm:240};
  const edited=saveMontage(arr,'voce','parts/new.wav',recipe);
  const reloaded=JSON.parse(JSON.stringify(edited));
  assert.deepEqual(voiceTakes(reloaded,'voce').slice(0,2),[base,donor]);
  assert.deepEqual(voiceTakes(arr,'voce'),[base,donor]);
  assert.deepEqual(reloaded.meta.voice_edits['parts/new.wav'],recipe);
  assert.equal(edited.tracks[0].pan,.3);
  const moved=editTake(reloaded,'voce',2,null,2);
  assert.equal(voiceSlot(moved.arr.tracks.at(-1)),2);
  assert.equal(voiceSlot(moved.arr.tracks[0]),1);
});

test('cutting the left edge reads the later samples from the same original',()=>{
  const pcm=samples(.1);
  pcm.fill(.8,1000);
  const [ch]=takePCM({parts:[{from:3,to:3.5,offset_s:1,length_bars:.5}]},buffer(pcm),{barS:1,bars:6},3,4);
  assert.ok(Math.abs(ch[50]-.8)<1e-5);
  assert.equal(ch[600],0);
});
