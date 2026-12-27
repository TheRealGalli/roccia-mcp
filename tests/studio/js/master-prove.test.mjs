import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkMasters, checkTrialAudio, masterPlayer, masterRequest
} from '../../../src/roccia_music/studio/web/js/master-prove.js';

const project={p:'/Users/producer/projects/Luce'};
const manifest=()=>({
  schema:'roccia.masters/1',version:'v2',preview_id:'a'.repeat(24),source_hash:'b'.repeat(64),
  window:{start_s:8,end_s:10,from_bar:4,to_bar:5},
  candidates:['potente','naturale','definito'].map(id=>({
    id,file:id+'.wav',name:'ignore this',reasons:['reasoning for the UI only'],
    metrics:{lufs:-10,true_peak_db:-1,trim_db:-2,warnings:[],blocked:[]},
  })),
});

test('native master request uses only the project name and the exact selected interval',()=>{
  const text=masterRequest(project,'v2',[4.25,4.875]);
  assert.match(text,/"Luce"/);
  assert.match(text,/"from_bar":4.25,"to_bar":4.875,"save":false/);
  assert.match(text,/studio_inspect.*studio_diagnose.*plugin e suoni locali/);
  assert.match(text,/studio_masters/);
  assert.match(text,/roccia_monitor.*non impressi nel mix/);
  assert.doesNotMatch(text,/differisce dalla versione/);
  assert.match(masterRequest(project,'v2',null,null,null,true),/differisce dalla versione/);
  assert.doesNotMatch(text,/\/Users|\.wav|preview_id/);
  assert.doesNotMatch(masterRequest(project,'v2'),/from_bar|to_bar/);
  for(const range of [[1,-1],[0,0],[1],[NaN,2]]) assert.throws(()=>masterRequest(project,'v2',range));
  assert.throws(()=>masterRequest(project,'v2/../../private'));
});

test('profile order and name stay fixed, selection pins the reviewed trial and omits the interval',()=>{
  const report=manifest();
  const checked=checkMasters(report,'v2');
  assert.equal(checked.frames,96000);
  assert.deepEqual(checked.items.map(r=>r.name),['Naturale','Definito','Potente']);
  const text=masterRequest(project,'v2',[1,3],report,1);
  assert.match(text,/Ho scelto Definito/);
  assert.ok(text.includes(JSON.stringify({version:'v2',preview_id:report.preview_id,choice:'definito',save:true})));
  assert.doesNotMatch(text,/ignore|reasoning|from_bar|to_bar|\.wav/);
  report.candidates[2].metrics.blocked=['above_ceiling'];
  assert.throws(()=>masterRequest(project,'v2',null,report,1));
  assert.throws(()=>masterRequest(project,'v2',null,report,3));
  assert.throws(()=>masterRequest(project,'v1',null,report,0));
});

test('reject an unsafe path, mismatched source, duplicate profile, missing checks and invalid duration',()=>{
  for(const mutate of [
    m=>m.schema='v0',m=>m.preview_id='../../bad',m=>m.source_hash='ff',
    m=>m.version='v1',m=>m.window.end_s=39,m=>m.window.end_s=8.99,m=>m.window.from_bar=-1,
    m=>m.candidates.pop(),m=>m.candidates[2]=m.candidates[0],m=>m.candidates[0].file='../potente.wav',
    m=>m.candidates[1].metrics.lufs=NaN,m=>m.candidates[0].metrics.blocked=null,
  ]) {
    const report=manifest();
    mutate(report);
    assert.throws(()=>checkMasters(report,'v2'));
  }
});

test('preview decoding accepts only the expected stereo 24-bit PCM frame count',()=>{
  const frames=48000;
  const bytes=6*frames;
  const data=new ArrayBuffer(44+bytes), v=new DataView(data);
  for(const [k,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
    new Uint8Array(data,k,s.length).set(new TextEncoder().encode(s));
  }
  for(const [k,n] of [[4,36+bytes],[16,16],[24,48000],[28,288000],[40,bytes]]) v.setUint32(k,n,true);
  for(const [k,n] of [[20,1],[22,2],[32,6],[34,24]]) v.setUint16(k,n,true);
  assert.equal(checkTrialAudio(data,frames),data);
  assert.throws(()=>checkTrialAudio(data,frames-1));
  assert.throws(()=>checkTrialAudio(data.slice(0,-1),frames));
  for(const index of [0,4,8,12,16,20,22,24,28,32,34,36,40]) {
    const bad=data.slice();
    new Uint8Array(bad)[index]^=1;
    assert.throws(()=>checkTrialAudio(bad,frames));
  }
});

test('three phase-aligned sources, switching without re-cueing, scrub, pause and loop',()=>{
  const starts=[], stops=[], gains=[];
  const ctx={
    currentTime:0,
    createBufferSource:()=>({
      connect:g=>g, start:(...args)=>starts.push(args), stop:t=>stops.push(t),
    }),
    createGain:()=>{
      const index=gains.length;
      gains.push(0);
      return {gain:{setValueAtTime(){},cancelScheduledValues(){},linearRampToValueAtTime(v){gains[index]=v;}},connect(){}};
    }
  };
  const b={length:96000,sampleRate:48000,numberOfChannels:2};
  assert.throws(()=>masterPlayer(ctx,[b,b,{...b,length:b.length+1}]));
  const player=masterPlayer(ctx,[b,b,b]);
  player.play();
  assert.equal(starts.length,3);
  assert.deepEqual(starts[1],starts[0]);
  assert.deepEqual(starts[2],starts[0]);
  assert.deepEqual(gains,[1,0,0]);
  ctx.currentTime=starts[0][0]+2.5;
  player.select(2);
  assert.equal(starts.length,3);
  assert.deepEqual(gains,[0,0,1]);
  assert.equal(player.position(),.5);
  player.pause();
  assert.equal(stops.length,3);
  ctx.currentTime=10;
  assert.equal(player.position(),.5);
  player.seek(1.75);
  player.play();
  assert.deepEqual(starts.slice(3).map(([,s])=>s),[1.75,1.75,1.75]);
  assert.deepEqual(gains.slice(3),[0,0,1]);
  player.seek(1);
  assert.deepEqual(starts.slice(6).map(([,s])=>s),[1,1,1]);
  player.pause();
  assert.equal(starts.length,stops.length);
});

test('folder adapter serves the newest complete preview for these exact score bytes',async()=>{
  const {createHash}=await import('node:crypto');
  const {folderMasters}=await import('../../../src/roccia_music/studio/web/js/master-files.js');
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const p='progetti/test', root=p+'/auditions/masters/', score=p+'/arrangements/v2.json';
  const files=new Map([[score,new Blob(['{}'])]]);
  const dirs=['a','b','c'].map(c=>c.repeat(24));
  const adapter={
    list:async path=>{ assert.equal(path,root); return dirs.map(name=>({kind:'directory',name})); },
    getFile:async path=>{ assert.ok(files.has(path),path); return files.get(path); }
  };
  for (const [i,id] of dirs.entries()) {
    const report={...manifest(),preview_id:id,created_at:'2026-01-0'+(i+1),source_bytes_sha256:hash('{}')};
    for (const row of report.candidates) {
      const bytes=new Uint8Array(100).fill(i);
      files.set(root+id+'/'+row.file,new Blob([bytes]));
      row.wav_sha256=hash(bytes);
    }
    files.set(root+id+'/manifest.json',new Blob([JSON.stringify(report)]));
  }
  files.delete(root+dirs[2]+'/naturale.wav');
  const read=(...args)=>folderMasters(adapter,p,'v2',...args);
  assert.equal((await read()).preview_id,dirs[1]);
  assert.equal(new Uint8Array(await read(dirs[1],'potente'))[0],1);
  files.set(root+dirs[1]+'/potente.wav',new Blob([new Uint8Array(100)]));
  await assert.rejects(read(dirs[1],'potente'),/Prova cambiata/);
  await assert.rejects(read(dirs[1],'../potente'),/Prova cambiata/);
  files.set(score,new Blob(['{}\n']));
  assert.equal(await read(),null);
  await assert.rejects(read(dirs[0],'naturale'),/Prova cambiata/);
});
