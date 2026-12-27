import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soundPreferences } from '../../../src/roccia_music/studio/web/js/preferenze-suoni.js';
import { soundIdentity } from '../../../src/roccia_music/studio/web/js/identita-suoni.js';

function replace(t,key,value) {
  const prior=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>{
    if (prior) Object.defineProperty(globalThis,key,prior);
    else delete globalThis[key];
  });
}
function storage(t) {
  const data=new Map();
  const localStorage={
    data,reads:0,writes:0,
    getItem(key) { this.reads++; return data.get(key) ?? null; },
    setItem(key,value) { this.writes++; data.set(key,value); },
    removeItem(key) { this.writes++; data.delete(key); },
  };
  replace(t,'window',{localStorage});
  return localStorage;
}
function studio(soundWorkspace='a',demo=false) {
  const api={soundWorkspace,demo};
  return {services:{api},state:{folder:{nome:'Roccia MCP',permesso:'granted',esiste:true}}};
}
const refs=['starter:drums/kick/base','suoni-miei/test-personale.wav','/private/fixture/voce.wav'];

test('stars are explicit, local, newest first and independent from the actual picks',t=>{
  const memory=storage(t), store=studio();
  const initial=structuredClone(store);
  const a=soundPreferences(store);
  assert.ok(a.persistent);
  assert.deepEqual(a.refs('favorites',refs),[]);
  assert.equal(memory.writes,0);
  assert.equal(a.toggle(refs[0]),true);
  assert.equal(a.toggle(refs[0],true),true);
  assert.equal(memory.writes,1);
  a.toggle(refs[1]);
  assert.deepEqual(a.refs('favorites',new Set(refs)),[refs[1],refs[0]]);
  assert.deepEqual(a.refs('recent',refs),[]);
  a.remember([refs[2],refs[1],refs[2]]);
  assert.ok(!a.favorite(refs[2]));
  const b=soundPreferences(studio());
  assert.deepEqual(b.refs('recent',refs),[refs[2],refs[1]]);
  assert.deepEqual(b.refs('recent',[refs[1]]),[refs[1]]);
  assert.equal(b.toggle(refs[0]),false);
  assert.deepEqual(soundPreferences(store).refs('favorites',refs),[refs[1]]);
  assert.deepEqual(store,initial);
  assert.doesNotMatch(JSON.stringify([...memory.data]),/starter|suoni-miei|wav|private|fixture|voce|Roccia MCP/);
  b.clearRecent();
  assert.deepEqual(b.refs('recent',refs),[]);
  assert.equal(b.favorite(refs[1]),true);
  b.clear();
  assert.equal(memory.data.size,0);
});

test('recent list is bounded, deduplicated and filtered by availability without losing missing sounds',t=>{
  const memory=storage(t);
  const prefs=soundPreferences(studio());
  const ids=Array.from({length:5800},(_,i)=>'ref'+i);
  prefs.remember(ids.slice(0,30));
  prefs.remember([ids[3],ids[3],null,'',false]);
  const recent=prefs.refs('recent',ids.values());
  assert.equal(recent.length,24);
  assert.deepEqual(recent.slice(0,3),['ref3','ref0','ref1']);
  assert.deepEqual(prefs.refs('recent',['ref500']),[]);
  assert.deepEqual(prefs.refs('recent',ids),recent);
  prefs.toggle(ids[1]);
  const reads=memory.reads;
  assert.deepEqual(ids.filter(id=>prefs.favorite(id)),[ids[1]]);
  assert.equal(memory.reads,reads);
});

test('identically named workspaces, old callbacks, denied permissions and replaced APIs remain isolated',t=>{
  const memory=storage(t), store=studio('first');
  const first=soundPreferences(store);
  first.toggle(refs[0]);
  store.services.api.soundWorkspace='second';
  const second=soundPreferences(store);
  assert.ok(!second.favorite(refs[0]));
  first.clear();
  first.remember(refs[2]);
  assert.equal(memory.writes,1);
  second.toggle(refs[1]);
  store.state.folder.permesso='denied';
  const denied=soundPreferences(store);
  assert.ok(!denied.persistent && !second.persistent);
  assert.ok(!second.favorite(refs[1]));
  denied.toggle(refs[0]);
  second.clearRecent();
  assert.equal(memory.writes,2);
  store.state.folder.permesso='granted';
  const restored=soundPreferences(store);
  assert.ok(restored.persistent && restored.favorite(refs[1]));
  store.services.api={soundWorkspace:'first'};
  restored.clear();
  const again=soundPreferences(store);
  assert.ok(again.favorite(refs[0]));
  assert.deepEqual(again.refs('recent',refs),[]);
  assert.ok(!again.favorite(refs[1]));
  store.state.folder=null;
  again.toggle(refs[0]);
  assert.equal(memory.writes,2);
});

test('demo and missing or unsafe workspace IDs never access Web Storage',t=>{
  const memory=storage(t);
  for (const store of [studio('known',true),studio(null),studio('/private/test')]) {
    const prefs=soundPreferences(store);
    assert.ok(!prefs.persistent);
    prefs.toggle(refs[1]);
    prefs.remember(refs[2]);
    assert.ok(soundPreferences(store).favorite(refs[1]));
    if (!store.services.api.demo) {
      store.state.folder={...store.state.folder};
      assert.ok(!soundPreferences(store).favorite(refs[1]));
    }
  }
  assert.equal(memory.writes+memory.reads,0);
});

test('private browsing, quota errors and invalid JSON leave a usable local session',t=>{
  const memory=storage(t);
  const a=soundPreferences(studio());
  a.toggle(refs[0]);
  const name=[...memory.data.keys()][0];
  memory.data.set(name,'{');
  const store=studio();
  const b=soundPreferences(store);
  assert.ok(!b.favorite(refs[0]));
  memory.setItem=()=>{throw Error('quota');};
  b.toggle(refs[1]);
  assert.ok(!b.persistent);
  assert.ok(soundPreferences(store).favorite(refs[1]));
  Object.defineProperty(globalThis.window,'localStorage',{get(){throw Error('security');}});
  const c=soundPreferences(studio());
  assert.equal(c.persistent,false);
  c.remember(refs[2]);
  assert.deepEqual(c.refs('recent',refs),[refs[2]]);
});

test('workspace identities distinguish server paths and browser directory IDs without prompting',async t=>{
  replace(t,'indexedDB',undefined);
  const path='/fixture/workspace/Roccia MCP';
  const a=await soundIdentity(path);
  assert.match(a,/^[0-9a-f]{64}$/);
  assert.equal(a,await soundIdentity(path));
  assert.notEqual(a,await soundIdentity('/fixture/other/Roccia MCP'));
  assert.equal(await soundIdentity('Roccia MCP'),null);
  let prompts=0, reads=0;
  const dir={kind:'directory',queryPermission:async()=> 'granted',requestPermission(){prompts++;},
    async getUniqueId(){ reads++; return path; }};
  const b=await soundIdentity(dir);
  assert.match(b,/^[0-9a-f]{64}$/);
  assert.notEqual(a,b);
  assert.equal(await soundIdentity({...dir,queryPermission:async()=> 'prompt'}),null);
  assert.equal(await soundIdentity({...dir,getUniqueId:undefined}),null);
  assert.equal(prompts,0);
  assert.equal(reads,1);
});

test('fallback compares handles directly, keeps just the current handle and never trusts a directory name',async t=>{
  const rows=new Map();
  const db={
    close(){},
    transaction() {
      const tx={objectStore(){return {
        put(value,key){ rows.set(key,value); return {result:key}; },
        get(key){ return {result:rows.get(key)}; },
      };}};
      queueMicrotask(()=>tx.oncomplete());
      return tx;
    },
  };
  replace(t,'indexedDB',{open(){
    const req={result:db};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }});
  const dir=id=>({kind:'directory',name:'Roccia MCP',id,isSameEntry:async e=>e.id===id});
  const first=await soundIdentity(dir(1));
  assert.match(first,/^[0-9a-f]{32}$/);
  assert.equal(first,await soundIdentity(dir(1)));
  const second=await soundIdentity(dir(2));
  assert.notEqual(first,second);
  assert.equal(rows.size,1);
  assert.equal([...rows.values()][0].handle.id,2);
  assert.notEqual(await soundIdentity(dir(1)),first);
});

test('the local server binds choices to its workspace without posting any preference',async t=>{
  const memory=storage(t);
  const {serverApi}=await import('../../../src/roccia_music/studio/web/js/api.js');
  const requests=[];
  let path='/fixture/first/Roccia MCP';
  replace(t,'fetch',async(url,options)=>{
    requests.push([url,options.method]);
    return {ok:true,json:async()=>({cartella:{path,esiste:true,configurata:true}})};
  });
  const api=serverApi('fixture-key');
  const store={services:{api},state:{}};
  store.state.folder=(await api.status()).cartella;
  const first=soundPreferences(store);
  first.toggle(refs[0]);
  assert.ok(first.persistent);
  path='/fixture/second/Roccia MCP';
  store.state.folder=(await api.status()).cartella;
  first.remember(refs[2]);
  assert.ok(!soundPreferences(store).favorite(refs[0]));
  assert.equal(memory.writes,1);
  assert.doesNotMatch(JSON.stringify([...memory.data]),/fixture|Roccia MCP/);
  assert.deepEqual(requests,[['/api/stato','GET'],['/api/stato','GET']]);
});

test('folder API binds identity to the chosen directory before the picker returns',async t=>{
  storage(t);
  replace(t,'indexedDB',undefined);
  const {folderApi}=await import('../../../src/roccia_music/studio/web/js/api.js');
  let id='first';
  window.showDirectoryPicker=async()=>{
    const active=id;
    return {
      name:'Roccia MCP',kind:'directory',
      queryPermission:async()=> 'granted',
      getUniqueId:async()=>active,
      async getDirectoryHandle(){return this;},
      async getFileHandle(name){
        if(name==='LEGGIMI.md') return {};
        throw Error('missing');
      },
    };
  };
  const api=folderApi();
  const store={services:{api},state:{}};
  const pick=async next=>{
    id=next;
    store.state.folder=(await api.setupFolder({azione:'usa'})).cartella;
    return soundPreferences(store);
  };
  const first=await pick('first');
  assert.ok(first.persistent);
  first.toggle(refs[1]);
  const second=await pick('second');
  assert.ok(!second.favorite(refs[1]));
  first.clear();
  assert.ok((await pick('first')).favorite(refs[1]));
});
