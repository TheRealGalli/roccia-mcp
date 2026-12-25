import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemoAPI, demoArrangement, demoSample} from '../../../src/roccia_music/studio/web/js/demo-project.js';
import {store} from '../../../src/roccia_music/studio/web/js/store.js';
import {buildModel} from '../../../src/roccia_music/studio/web/js/model.js';
import {parseWav} from '../../../src/roccia_music/studio/web/js/wav.js';
import {actions, masterRecord, shutdown, versionToOpen} from '../../../src/roccia_music/studio/web/js/app.js';
import {palette} from '../../../src/roccia_music/studio/web/js/orchestra.js';

const model = stage=>buildModel(demoArrangement(stage));

test('the demo grows an eight-bar Studio score one section at a time',()=>{
  let previous = [];
  for (const [step,count] of [['project',0],['kick',1],['bass',2],['music',3],['full',6]]) {
    const m = model(step);
    assert.deepEqual(m.warnings,[]);
    assert.equal(m.bpm,136);
    assert.equal(m.bars,8);
    assert.equal(m.durationS,8*m.barS);
    assert.equal(m.tracks.length,count);
    assert.deepEqual(m.tracks.slice(0,previous.length),previous);
    for (const tr of m.tracks) {
      assert.ok(tr.events.length>0);
      assert.ok(tr.events.every(e=>e.t>=0 && e.t<m.durationS));
    }
    previous=m.tracks;
  }
  const [kick,bass,chord] = previous;
  assert.equal(kick.events.length,32);
  assert.ok(!bass.events.some(e=>kick.events.some(k=>k.t===e.t)));
  assert.equal(chord.events.filter(e=>e.t===0).length,4);
});

test('each tour step is playable, all instruments change together on the same timeline',()=>{
  const first = model('full'), second = model('constellation');
  for (const stage of createDemoAPI().demo.stageNames) assert.equal(model(stage).durationS,first.durationS);
  assert.deepEqual(model('library'),first);
  assert.deepEqual(model('finale'),second);
  for (const track of first.tracks) {
    const other = second.byId.get(track.id);
    assert.deepEqual(other.events,track.events);
    assert.notEqual(track.ref,other.ref);
    const a=demoSample(track.ref), b=demoSample(other.ref);
    assert.notDeepEqual(a,b);
    for (const wav of [a,b]) {
      const {sampleRate,channels} = parseWav(wav);
      assert.equal(sampleRate,44100);
      for (const channel of channels) {
        assert.ok(channel.some(value=>Math.abs(value)>.1));
        assert.ok(channel.every(value=>Number.isFinite(value)));
      }
    }
  }
});

test('a fresh demo never reuses scores or mutates a reference outside its sound bank',()=>{
  const one=demoArrangement('full');
  one.tracks[0].parts[0].hits.length=0;
  assert.equal(model('full').tracks[0].events.length,32);
  assert.throws(()=>demoSample('library/my-own-project.wav'));
  assert.throws(()=>demoArrangement('unknown'));
});

test('Studio can follow the live score and open the two independent versions in both directions',async()=>{
  const api=createDemoAPI(),p=api.demo.project;
  const logs=[];
  const unsubscribe=api.watch(paths=>logs.push(paths));
  assert.equal((await api.listProjects()).progetti[0].p,p);
  let previousRev;
  for (const [i,name] of ['project','kick','bass','music','full','library','constellation'].entries()) {
    const version=api.demo.stage(name);
    const proj=await api.getProject(p);
    assert.equal(versionToOpen(proj,version),version);
    assert.equal(api.demo.current(),name);
    const record = proj.live || proj.versioni.find(v=>v.nome===version);
    const arr=await api.readJSON(record.file,p);
    assert.equal(arr.tracks.length,i<4?i:6);
    assert.deepEqual((await api.validate(p,arr)).errori,[]);
    if (i<4) {
      assert.equal(record.nome,'live');
      assert.notEqual(record.rev,previousRev);
      previousRev=record.rev;
      assert.deepEqual(logs.at(-1),[p+'/arrangements/live.json']);
    } else {
      assert.equal(record.nome,i<6?'v1':'v2');
      assert.equal(record.render,null);
    }
  }
  const notified=logs.length;
  assert.equal(api.demo.stage('music',false),'live');
  assert.equal(logs.length,notified);
  unsubscribe();
  assert.equal(api.demo.stage('full'),'v1');
  assert.equal(logs.length,notified);
  assert.equal((await api.getProject(p)).versioni.length,2);
});

test('the real Costellazione library can find, audition and load every part of both arrangements',async()=>{
  const api=createDemoAPI(), p=api.demo.project;
  await api.refreshLibrary(['motore/libreria.json']);
  const {punti,totale}=await api.soundMap();
  const bank=palette(punti,api.soundInfo);
  assert.equal(bank.seeds.length,totale);
  assert.equal(bank.pools.size,3);
  assert.ok((await api.searchSounds('cassa')).totale>1);
  api.demo.stage('constellation');
  for (const v of (await api.getProject(p)).versioni) {
    const arr=await api.readJSON(v.file,p);
    for (const {file:ref} of Object.values(arr.sounds)) {
      const row=api.soundInfo(ref);
      assert.ok(bank.byRef.has(ref));
      assert.ok((await api.similar(ref)).simili.length>0);
      assert.deepEqual(await api.readSound(ref,p),await api.readFile(row.file));
    }
  }
  await assert.rejects(api.readFile('../file',p),{status:400});
  await assert.rejects(api.readSound('pack:other/missing.wav',p),{status:404});
});

test('saveVersion, requests and state stay local to each Studio and no manual save is lost',async()=>{
  const api=createDemoAPI(), separate=createDemoAPI(), p=api.demo.project;
  await api.init();
  assert.equal(api.first.cartella.esiste,true);
  await assert.rejects(api.setupFolder({azione:'usa'}),{status:409});
  api.demo.stage('full');
  const arr=await api.readJSON('arrangements/v1.json',p);
  arr.tracks[0].gain_db=-13;
  const {nome,file}=await api.saveVersion(p,{da:'v1',arrangement:arr,modifiche:['Abbassa cassa']});
  assert.equal(nome,'v2');
  arr.tracks.length=0;
  assert.equal(api.demo.stage('constellation'),'v3');
  assert.equal((await api.readJSON(file,p)).tracks[0].gain_db,-13);
  assert.equal((await api.readJSON('arrangements/v1.json',p)).tracks[0].gain_db,-5);
  await api.addRequest({progetto:p,testo:'Modifica accordi'});
  await api.putState({progetto:p,versione:nome});
  assert.equal((await api.requests()).richieste.length,1);
  assert.equal((await api.getState()).versione,'v2');
  assert.deepEqual(await separate.getState(),{});
  assert.deepEqual(await separate.requests(),{richieste:[]});
  assert.equal((await separate.getProject(p)).versioni.length,0);
  await assert.rejects(separate.readJSON(file,p),{status:404});
});

test('only the final version exposes a playable stereo vinyl master, with repeatable reads',async()=>{
  const api=createDemoAPI(), p=api.demo.project;
  const v=api.demo.stage('versions');
  assert.equal(masterRecord(await api.getProject(p),v),null);
  api.demo.stage('master');
  const proj=await api.getProject(p);
  assert.equal(masterRecord(proj,'v1'),null);
  const rec=masterRecord(proj,v);
  const bytes=await api.readFile(rec.render.mix,p);
  const wav=parseWav(bytes);
  assert.equal(wav.channels.length,2);
  assert.equal(wav.channels[0].length,Math.round(wav.sampleRate*model('full').durationS));
  for (const channel of wav.channels) {
    assert.ok(channel.some(x=>Math.abs(x)>.3));
    assert.ok(channel.every(x=>Math.abs(x)<.92));
  }
  assert.notDeepEqual(wav.channels[0],wav.channels[1]);
  new Uint8Array(bytes).fill(0);
  assert.equal(parseWav(await api.readFile(rec.render.mix,p)).sampleRate,44100);
  api.demo.stage('mix');
  assert.equal(masterRecord(await api.getProject(p),v),null);
});

test('the actual Studio opens the project, follows live note changes and edits a numbered score',async t=>{
  store._reset();
  t.after(()=>{shutdown();store._reset();});
  const api=createDemoAPI();
  store.services.api=api;
  store.services.audio={stop(){},load(){}};
  await actions.refreshAI();
  await actions.openProject(api.demo.project);
  assert.equal(store.state.version,'live');
  assert.equal(store.state.model.tracks.length,0);
  for (const [stage,id] of [['kick','kick'],['bass','bass'],['music','chord']]) {
    api.demo.stage(stage,false);
    await actions.refreshAI();
    assert.equal(store.state.diff.tracks[id].isNew,true);
    assert.ok(store.state.model.byId.get(id).events.length);
  }
  api.demo.stage('full',false);
  await actions.refreshAI();
  assert.equal(store.state.version,'v1');
  assert.equal(store.state.model.tracks.length,6);
  assert.equal(store.state.project.live,null);
  await actions.openProject(api.demo.project,api.demo.stage('constellation',false));
  assert.equal(store.state.version,'v2');
  await actions.addVoice();
  assert.equal(store.state.voiceDrafts.length,1);
  assert.equal(store.state.voiceRec,null);
});
