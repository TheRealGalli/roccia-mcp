import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actions, masterRecord, shutdown} from '../../../src/roccia_music/studio/web/js/app.js';
import {store} from '../../../src/roccia_music/studio/web/js/store.js';
import {initFolder, beatRequest} from '../../../src/roccia_music/studio/web/js/folder.js';
import {ideas} from '../../../src/roccia_music/studio/web/js/intro.js';

const p='progetti/aurora', schema='roccia.project/1';
const live=rev=>({nome:'live',file:'arrangements/live.json',rev:String(rev),modificato:100});
const v=nome=>({nome,file:'arrangements/'+nome+'.json',modificato:90});
const draft=(revision,hits)=>({
  title:'Aurora',schema:'roccia.arrangement/1',bpm:120,bars:4,
  tracks:[{id:'basso',sound:'sub',bus:'bass',parts:[{hits}]}],
  sounds:{sub:{file:'parts/low.wav',root_midi:36}},
  meta:{roccia_live:{revision,message:'Parte '+revision}}
});

function setup(t) {
  store._reset();
  t.after(()=>{shutdown();store._reset();});
  const project={p,progetto:{title:'Aurora',schema},versioni:[],ultima:null};
  const calls=[], files={};
  store.services.api={
    requests:async()=>({richieste:[]}),
    listProjects:async()=>({progetti:[{p,schema,versioni:project.versioni.length,live:project.live}]}),
    getProject:async path=>{assert.equal(path,p);return structuredClone(project);},
    readJSON:async(file,path)=>{assert.equal(path,p);calls.push(file);return structuredClone(files[file]);},
    saveVersion:async()=>assert.fail('Live is not a saved version'),
    watchProject:path=>calls.push(path),
  };
  store.services.audio={stop:()=>calls.push('stop'),load:m=>calls.push('playable '+m.version)};
  const update=(rev,hits)=>{
    project.live=live(rev);
    files[project.live.file]=draft(rev,hits);
  };
  const save=(name,arr)=>{
    project.versioni.push(v(name));
    project.ultima=name;
    files[v(name).file]={...arr,meta:{}};
    project.live=null;
  };
  return {project,files,calls,update,save};
}

test('home shows a clickable project manifest before a score, without exposing arbitrary folders',async t=>{
  let refresh,click;
  const store={state:{folder:{configurata:true,esiste:true},projects:[{p,schema,titolo:'Aurora',versioni:0},{p:'tmp',versioni:0}]},services:{},on:(_,fn)=>refresh=fn};
  const el={querySelector:s=>s.includes('canvas')?null:{},contains:()=>true,addEventListener:(name,fn)=>{if(name==='click')click=fn;}};
  let opened;
  const page=initFolder({store,el,actions:{openProject:async path=>{opened=path;}}});
  t.after(()=>page.hide());
  page.showProjects();
  assert.match(el.innerHTML,/data-az="segui" data-p="progetti\/aurora"/);
  assert.match(el.innerHTML,/IN ATTESA/);
  assert.doesNotMatch(el.innerHTML,/data-p="tmp"/);
  await click({target:{closest:()=>({dataset:{az:'segui',p}})}});
  assert.equal(opened,p);
  store.state.projects[0].live=live(1);
  refresh(['projects']);
  assert.match(el.innerHTML,/● LIVE AI/);
  assert.match(beatRequest(ideas[0]),/project_new.*studio_live.*expected_revision=0.*action="commit"/);
});

test('same file, same mtime, new revision: matching note diffs without stopping transport, then editable v1',async t=>{
  const {project,files,calls,update,save}=setup(t);
  await actions.refreshAI();
  assert.equal(store.state.projects.length,1);
  await actions.openProject(p);
  assert.equal(store.state.model,null);
  update(1,[[0,0,.8,36]]);
  await actions.refreshAI();
  assert.equal(store.state.version,'live');
  assert.equal(store.state.model.byId.get('basso').events[0].note,36);
  assert.equal(store.state.diff.tracks.basso.isNew,true);
  assert.equal(store.state.project.versioni.length,0);
  assert.equal(masterRecord(project,'live'),null);
  assert.equal(actions.apply('gain',()=>assert.fail('immutable')),null);
  assert.equal(await actions.save(),null);
  assert.equal(await actions.finalRender(),null);
  await actions.addVoice();
  assert.equal(store.state.voiceDrafts.length,0);
  store.set({playing:true});
  update(2,[[0,0,.8,36],[2,4.5,.9,42,3]]);
  await actions.refreshAI();
  assert.equal(store.state.mode,'anteprima');
  assert.equal(store.state.model.byId.get('basso').events.length,2);
  assert.deepEqual(store.state.diff.tracks.basso.added,[{bar:2,step:4.5,vel:.9,note:42}]);
  await actions.refreshAI();
  assert.equal(calls.filter(x=>x===project.live.file).length,2);
  save('v1',files[project.live.file]);
  await actions.refreshAI();
  assert.equal(store.state.version,'v1');
  assert.equal(store.state.diff,null);
  assert.equal(calls.filter(x=>x==='stop').length,1);
  assert.equal(store.state.playing,true);
  assert.equal(actions.apply('titolo',a=>{a.title='Edit';}).title,'Edit');
});

test('dirty edits and recordings queue the latest AI changes, history stays pinned until rejoining',async t=>{
  const {project,files,update,save}=setup(t);
  save('v1',draft(0,[]));
  await actions.openProject(p);
  actions.apply('Titolo',a=>{a.title='Locale';});
  update(1,[[0,0,.8,36]]);
  await actions.refreshAI();
  assert.equal(store.state.model.title,'Locale');
  store.set({voiceRec:{phase:'recording'}});
  actions.undo();
  update(2,[[0,0,.8,37]]);
  await actions.refreshAI();
  assert.equal(store.state.version,'v1');
  store.set({voiceRec:null});
  await actions.refreshAI();
  assert.equal(store.state.model.byId.get('basso').events[0].note,37);
  await actions.openVersion('v1');
  update(3,[[0,0,.8,39]]);
  await actions.refreshAI();
  assert.equal(store.state.version,'v1');
  assert.equal(store.state.project.live.rev,'3');
  save('v2',files[project.live.file]);
  await actions.refreshAI();
  assert.equal(store.state.version,'v1');
  await actions.openVersion('v2');
  update(4,[[0,0,.6,43]]);
  await actions.refreshAI();
  assert.equal(store.state.version,'live');
  project.live=null;
  await actions.refreshAI();
  assert.equal(store.state.version,'v2');
});

test('discard returns an unsaved project to waiting, and a fresh draft is followed after reopening',async t=>{
  const {project,update}=setup(t);
  update(7,[]);
  await actions.openProject(p);
  assert.equal(store.state.version,'live');
  project.live=null;
  await actions.refreshAI();
  assert.equal(store.state.model,null);
  assert.equal(store.state.project.p,p);
  update(8,[[0,0,.7,40]]);
  await actions.refreshAI();
  assert.equal(store.state.version,'live');
});

test('Home stops playback, releases the project and ignores later live updates',async t=>{
  const {calls,update}=setup(t);
  update(1,[[0,0,.8,36]]);
  await actions.openProject(p);
  store.set({playing:true,loop:[0,2],mute:['a'],solo:['basso'],voiceDrafts:[{slot:1}]});
  actions.select({tracks:['basso']});
  calls.length=0;
  actions.showProjects();
  assert.ok(calls.includes('stop'));
  assert.ok(calls.includes(null),'detach project watcher');
  assert.equal(store.state.playing,false);
  for (const key of ['project','version','model','loop']) assert.equal(store.state[key],null);
  for (const key of ['solo','mute','voiceDrafts']) assert.deepEqual(store.state[key],[]);
  assert.deepEqual(store.state.selection.tracks,[]);
  update(2,[[0,0,.8,41]]);
  await actions.refreshAI();
  assert.equal(store.state.model,null);
  await actions.openProject(p);
  assert.equal(store.state.model.byId.get('basso').events[0].note,41);
  assert.equal(store.state.playing,false);
});

test('Home cancels a pending open even if the same project is selected again',async t=>{
  const {update}=setup(t);
  update(1,[]);
  await actions.openProject(p);
  const read=store.services.api.getProject;
  let finish;
  store.services.api.getProject=()=>new Promise(resolve=>{finish=resolve;});
  const pending=actions.openProject(p);
  actions.showProjects();
  finish(await read(p));
  await pending;
  assert.equal(store.state.project,null);
  assert.equal(store.state.model,null);
});

test('Home keeps a recording in its project until it has stopped',async t=>{
  const {calls,save}=setup(t);
  save('v1',draft(0,[]));
  await actions.openProject(p);
  store.set({voiceRec:{phase:'recording'}});
  calls.length=0;
  actions.showProjects();
  assert.equal(store.state.project.p,p);
  assert.deepEqual(calls,[]);
});
