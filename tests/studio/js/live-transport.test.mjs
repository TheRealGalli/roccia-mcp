import test from 'node:test';
import assert from 'node:assert/strict';
import { folderApi, serverApi } from '../../../src/roccia_music/studio/web/js/api.js';
import { personalIndex } from '../../../src/roccia_music/studio/web/js/libreria-locale.js';

const dir = (items = {}) => ({
  kind:'directory', items,
  async *entries() { yield* Object.entries(items); },
  async getFileHandle(k) {
    if (!items[k]) throw new DOMException('missing','NotFoundError');
    return items[k];
  },
  async getDirectoryHandle(k) { return this.getFileHandle(k); },
});
const file = (value, lastModified=101) => ({
  kind:'file', async getFile() { return new File([JSON.stringify(value)],'score',{lastModified}); },
});
const settle = () => new Promise(resolve => setImmediate(resolve));
const personal = {
  ref:'../../suoni-miei/loops/aurora.wav', file:'suoni-miei/loops/aurora.wav',
  licence:'CC0-1.0', category:'fx', role:'impact', generated:true,
  mcp_ref:'user:cinema-1234567890abcdef/aurora.wav',
};
const catalogue = (...suoni) => ({schema:'roccia.library/1',suoni});

test('folder API follows project_new, same-size live edits, commit, discard and catalogue',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const projects=dir(), loops=dir();
  const api=folderApi(dir({progetti:projects,'suoni-miei':dir({loops})}));
  const events=[];
  const stop=api.watch((paths,info)=>events.push({paths,info}));
  t.after(stop);
  const poll=async()=>{
    t.mock.timers.tick(350);
    await settle();
    return events.splice(0).flatMap(e=>e.paths);
  };
  await settle();
  assert.ok(events.shift().info.reset);
  const p='progetti/aurora', livePath=p+'/arrangements/live.json';
  const scores=dir();
  projects.items.aurora=dir({'project.json':file({schema:'roccia.project/1',title:'Aurora'}),arrangements:scores});
  assert.deepEqual(await poll(),[p+'/project.json']);
  const [row]=(await api.listProjects()).progetti;
  assert.equal(row.schema,'roccia.project/1');
  assert.equal(row.versioni,0);
  assert.equal(row.live,null);
  await api.getProject(p);
  scores.items['live.json']=file({bpm:101});
  assert.ok((await poll()).includes(livePath));
  const project=await api.getProject(p);
  assert.deepEqual(project.live,(await api.listProjects()).progetti[0].live);
  assert.equal(project.live.render,null);
  assert.equal(project.ultima,null);
  assert.deepEqual(project.versioni,[]);
  await assert.rejects(api.saveVersion(p,{da:'live',arrangement:{}}),/Attendi/);
  scores.items['live.json']=file({bpm:102});
  assert.deepEqual(await poll(),[livePath]);
  assert.notEqual((await api.getProject(p)).live.rev,project.live.rev);
  assert.deepEqual(await poll(),[]);
  scores.items['v1.json']=scores.items['live.json'];
  delete scores.items['live.json'];
  assert.deepEqual((await poll()).sort(),[livePath,p+'/arrangements/v1.json']);
  const committed=await api.getProject(p);
  assert.equal(committed.ultima,'v1');
  assert.equal(committed.live,null);
  scores.items['live.json']=file({bpm:103});
  await poll();
  delete scores.items['live.json'];
  assert.deepEqual(await poll(),[livePath]);
  loops.items['indice.json']=file(catalogue(personal));
  const changed=await poll();
  assert.deepEqual(changed,[personalIndex]);
  assert.equal(await api.refreshLibrary(changed),true);
  assert.equal((await api.soundMap({personali:true})).punti[0].ref,personal.ref);
  loops.items['indice.json']=file(catalogue({...personal,role:'swoosh'}));
  const rewrite=await poll();
  assert.deepEqual(rewrite,[personalIndex]);
  assert.equal(await api.refreshLibrary(rewrite),true);
  assert.equal(api.soundInfo(personal.ref).role,'swoosh');
  delete loops.items['indice.json'];
  assert.equal(await api.refreshLibrary(await poll()),true);
  assert.equal((await api.soundMap({personali:true})).punti.length,0);
});

test('HTTP watch retries outages and ignores an in-flight response after stop',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const events=[],urls=[];
  let finish;
  t.mock.method(globalThis,'fetch',async url=>{
    urls.push(url);
    if(urls.length===1) throw new Error('offline');
    if(urls.length===2) return Response.json({token:'t1',cambiati:[]});
    if(urls.length===3) return Response.json({token:'t2',cambiati:[personalIndex]});
    return new Promise(resolve=>{finish=resolve;});
  });
  const api=serverApi('k');
  const stop=api.watch((paths,info)=>events.push({paths,info}));
  await settle();
  for(let n=0;n<3;n++) {t.mock.timers.tick(350); await settle();}
  assert.deepEqual(events,[{paths:[],info:{reset:true}},{paths:[personalIndex],info:{reset:false}}]);
  assert.match(urls.at(-1),/dopo=t2/);
  stop();
  finish(Response.json({token:'t3',cambiati:['old/project.json']}));
  await settle();
  assert.equal(events.length,2);
});

test('HTTP can show generated sounds beside server packs before a bundled catalogue exists',async t=>{
  let base=null;
  const pack={ref:'pack:live/one.wav',file:'motore/one.wav',category:'fx'};
  t.mock.method(globalThis,'fetch',async url=>{
    const params=new URL(url,'http://localhost').searchParams;
    if(params.get('p')===personalIndex) return Response.json(catalogue(personal));
    if(params.get('p')==='motore/libreria.json')
      return base ? Response.json(base) : Response.json({errore:'missing'},{status:404});
    return Response.json({punti:[pack,{ref:personal.mcp_ref}],totale:2});
  });
  const api=serverApi('k');
  assert.equal(await api.refreshLibrary(),true);
  assert.equal(await api.refreshLibrary(),false);
  assert.deepEqual((await api.soundMap()).punti.map(s=>s.ref),[personal.ref,pack.ref]);
  assert.equal((await api.soundMap({personali:true})).totale,1);
  base=catalogue({...pack,ref:'pack:live/two.wav'});
  assert.equal(await api.refreshLibrary(['motore/libreria.json']),true);
  assert.deepEqual((await api.soundMap()).punti.map(s=>s.ref),[personal.ref,'pack:live/two.wav']);
});

test('A busy Windows draft is retried, never reported as discarded, and the next tick skips history',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const scores=dir({'live.json':file({rev:1})});
  const song=dir({'project.json':file({schema:'roccia.project/1'}),arrangements:scores});
  const api=folderApi(dir({progetti:dir({aurora:song})}));
  const p='progetti/aurora', key=p+'/arrangements/live.json';
  api.watchProject(p);
  const changes=[];
  const stop=api.watch((paths,info)=>{if(!info.reset)changes.push(paths);});
  t.after(stop);
  await settle();
  const enumerate=t.mock.method(scores,'entries');
  scores.items['live.json']={kind:'file',getFile:async()=>{throw new DOMException('locked','NotReadableError');}};
  t.mock.timers.tick(160);
  await settle();
  assert.deepEqual(changes,[]);
  scores.items['live.json']=file({rev:2});
  t.mock.timers.tick(160);
  await settle();
  assert.deepEqual(changes,[[key]]);
  assert.equal(enumerate.mock.calls.length,0);
});

test('Returning to a visible tab immediately checks changes, and stop removes the listener',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const doc=new EventTarget(), before=globalThis.document;
  globalThis.document=doc;
  t.after(()=>{if(before===undefined) delete globalThis.document;else globalThis.document=before;});
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>Response.json({token:String(++calls),cambiati:[]}));
  const stop=serverApi('test').watch(()=>{});
  await settle();
  doc.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(calls,2);
  stop();
  doc.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(calls,2);
});
