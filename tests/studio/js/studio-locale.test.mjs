import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ApiError,folderApi} from '../../../src/roccia_music/studio/web/js/api.js';
import {mixOptions,monitorNotice} from '../../../src/roccia_music/studio/web/js/mix-finale.js';
import {bindReviews} from '../../../src/roccia_music/studio/web/js/studio-locale.js';

const project='progetti/test', v={nome:'v1',file:'arrangements/v1.json'};
const bytes='{"title":"Test"}\n';
const sha256=createHash('sha256').update(bytes).digest('hex');
const preview_id='a'.repeat(24);
function setup(){
  const job={id:'j-01',tipo:'prove-master',p:project,stato:'in coda'};
  const sent=[];
  const api={
    readFile:async()=>new TextEncoder().encode(bytes).buffer,
    masterAuditions:async()=>({source_bytes_sha256:sha256}),
    jobs:async()=>({lavori:[{...job,stato:'fatto',risultato:{version:'v1',saved:false,preview_id}}]})
  };
  bindReviews(api,ApiError,{pause:async()=>{},post:async (path,body)=>{
    sent.push({path,body});
    if(path==='/api/diagnosi') return {version:'v1',sha256};
    return job;
  }});
  return {api,sent,job};
}
test('direct master and mix review use the bytes actually opened in the editor',async()=>{
  const {api,sent,job}=setup();
  const view=await api.readScore(project,v);
  assert.deepEqual(view.arr,{title:'Test'});
  await assert.rejects(api.reviewMix(project,v.nome),{status:409});
  view.pin();
  assert.equal((await api.reviewMix(project,'v1')).sha256,sha256);
  assert.deepEqual(sent[0],{path:'/api/diagnosi',body:{p:project,versione:'v1',sha256}});
  assert.equal((await api.prepareMaster(project,'v1',[2,4])).preview_id,preview_id);
  assert.deepEqual(sent[1].body,{p:project,version:'v1',source_bytes_sha256:sha256,from_bar:2,to_bar:4});
  api.jobs=async()=>({lavori:[{...job,stato:'fatto',risultato:{version:'v2',preview_id,saved:true}}]});
  assert.equal((await api.saveMaster(project,'v1',preview_id,'potente')).version,'v2');
  assert.deepEqual(sent[2].body,{p:project,version:'v1',source_bytes_sha256:sha256,preview_id,choice:'potente',save:true});
  await api.renderSelected(project,'v1');
  assert.deepEqual(sent[3],{path:'/api/render',body:{p:project,versione:'v1',source_bytes_sha256:sha256}});
  assert.throws(()=>api.renderSelected(project,'live'),{status:409});
});
test('a different workspace, missing job or stale response cannot reissue a save',async()=>{
  const {api,sent}=setup();
  const saved=await api.readScore(project,v);
  saved.pin();
  api.jobs=async()=>({lavori:[]});
  await assert.rejects(api.saveMaster(project,'v1',preview_id,'definito'),{status:0});
  assert.equal(sent.length,1);
  const review=api.reviewMix(project,'v1');
  api.resetReviews();
  await assert.rejects(review,{status:409});
  assert.throws(saved.pin,{status:409});
  await assert.rejects(api.prepareMaster(project,'v1'),{status:409});
  assert.equal(sent.length,2);
});
test('folder only reads a matching, bounded published report, and has no direct write API',async()=>{
  const dir=items=>({kind:'directory',async getDirectoryHandle(k){return this.getFileHandle(k);},
    async getFileHandle(k){if(!(k in items))throw new DOMException('missing','NotFoundError');return items[k];}});
  let score=bytes;
  const reports={};
  const album=dir({arrangements:dir({'v1.json':{getFile:()=>new Blob([score])}}),'.studio':dir({diagnosi:dir(reports)})});
  const api=folderApi(dir({progetti:dir({test:album})}));
  (await api.readScore(project,v)).pin();
  assert.equal(api.prepareMaster,undefined);
  assert.equal(api.saveMaster,undefined);
  assert.equal(api.renderSelected,undefined);
  assert.equal(await api.reviewMix(project,'v1'),null);
  const report={version:'v1',sha256:'b'.repeat(64)};
  reports['v1.json']={getFile:()=>new Blob([JSON.stringify(report)])};
  assert.equal(await api.reviewMix(project,'v1'),null);
  report.sha256=sha256;
  assert.deepEqual(await api.reviewMix(project,'v1'),report);
  score+=' ';
  await assert.rejects(api.reviewMix(project,'v1'),{status:409});
  reports['v1.json']={getFile:()=>({size:3000000})};
  await assert.rejects(api.reviewMix(project,'v1'),{status:422});
});
test('full export is offered for a reviewed profile, with monitor and save choices respected',()=>{
  let monitor={auto:false,gain_db:{base:0}};
  const store={services:{api:{mode:'server',prepareMaster(){},caps:{render:true}},monitorState:()=>monitor},
    state:{version:'v2',project:{versioni:[{nome:'v2'}]},model:{arr:{meta:{roccia_master_profile:{id:'potente'}}}}}};
  assert.equal(mixOptions(store).ready,true);
  for (monitor of [{auto:true},{auto:false,incorporato:true},{gain_db:{base:2}},
      {auto:true,incorporato:true,modifica_db:[0,-1,0]}]){
    assert.ok(monitorNotice(store));
    assert.equal(mixOptions(store).ready,false);
  }
  monitor={auto:true,incorporato:true,modifica_db:[0,0,0]};
  assert.equal(mixOptions(store).ready,true);
  store.state.dirty=true;
  assert.equal(mixOptions(store).ready,false);
  store.state.dirty=false;
  store.state.project.versioni[0].render={mix:'a.wav',report:'report.json'};
  assert.equal(mixOptions(store).ready,false);
  assert.equal(mixOptions(store).printed,true);
});

test('folder effect comparisons pin project, version, bounded paths and the exact published audio',async()=>{
  const files={};
  const dir=items=>({kind:'directory',async getDirectoryHandle(k){return this.getFileHandle(k);},
    async getFileHandle(k){if(!(k in items))throw new DOMException('missing','NotFoundError');return items[k];}});
  let score=bytes;
  const album=dir({arrangements:dir({'v1.json':{getFile:()=>new Blob([score])}}),auditions:dir(files)});
  const api=folderApi(dir({progetti:dir({test:album})}));
  (await api.readScore(project,v)).pin();
  assert.equal(await api.latestEffects(project,'v1'),null);
  const wav=new Uint8Array(100);
  const sum=createHash('sha256').update(wav).digest('hex');
  const group={schema:'roccia.audition/1',folder:'ab-xyz',base:'v1',track:'voice',scope:'source',
    source_bytes_sha256:sha256,clips:[{id:'A',label:'Originale',sha256:sum},{id:'B2',label:'Vocoder',sha256:sum}]};
  const file={getFile:()=>new Blob([wav])};
  files['ab-xyz']=dir({'A.wav':file,'B2.wav':file});
  files['latest-v1.json']={getFile:()=>new Blob([JSON.stringify(group)])};
  const batch=await api.latestEffects(project,'v1');
  assert.equal(batch.clips[1].id,'B2');
  assert.equal((await api.effectAudio(batch,batch.clips[1])).byteLength,100);
  await assert.rejects(api.effectAudio(batch,{id:'../test'}),{status:422});
  wav[1]=1;
  await assert.rejects(api.effectAudio(batch,batch.clips[0]),{status:422});
  wav[1]=0;
  group.folder='ab-../other';
  await assert.rejects(api.latestEffects(project,'v1'),{status:422});
  group.folder='ab-xyz';
  group.clips[1].id='A';
  await assert.rejects(api.latestEffects(project,'v1'),{status:422});
  score+=' ';
  await assert.rejects(api.effectAudio(batch,batch.clips[0]),{status:409});
  api.resetReviews();
  await assert.rejects(api.effectAudio(batch,batch.clips[1]),{status:409});
});
