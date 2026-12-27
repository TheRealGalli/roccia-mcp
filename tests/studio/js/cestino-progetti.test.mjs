import test from 'node:test';
import assert from 'node:assert/strict';
import {trashProject} from '../../../src/roccia_music/studio/web/js/cestino-progetti.js';

// Strict, in-memory File System Access stand-in. Fail writes or change a file
// at a predictable point while the trash operation is in progress.
function fixture() {
  const hooks = {};
  const root = dir('',null);
  root.resolve = async handle => {
    const parts=[];
    for (let h=handle;h!==root;h=h.parent) {
      if (!h?.parent || h.parent.items.get(h.name)!==h) return null;
      parts.unshift(h.name);
    }
    return parts;
  };
  function dir(name,parent) {
    const items=new Map();
    function child(key,kind,create) {
      if(!items.has(key) && create) {
        const node=kind==='directory' ? dir(key,d) : {
          kind,name:key,parent:d,isSameEntry:async h=>h===node,
          getFile:async()=>node.file,
          async createWritable() {
            let tmp;
            return {
              write:async data=>{ tmp=new File([data],key,{lastModified:6000}); },
              close:async()=>{ node.file=tmp; hooks.close?.(node); },
              abort:async()=>{},
            };
          },
        };
        items.set(key,node);
      }
      const node=items.get(key);
      if(!node) throw new DOMException('missing','NotFoundError');
      assert.equal(node.kind,kind);
      return node;
    }
    const d={
      kind:'directory',name,parent,items,isSameEntry:async h=>h===d,
      entries:()=>items.entries(),keys:()=>items.keys(),
      getDirectoryHandle:async(k,o)=>child(k,'directory',o?.create),
      getFileHandle:async(k,o)=>child(k,'file',o?.create),
      async removeEntry(k,o) {
        assert(!o?.recursive);
        hooks.remove?.(d,k);
        if(items.get(k)?.items?.size) throw new DOMException('not empty','InvalidModificationError');
        assert(items.delete(k));
      },
    };
    return d;
  }
  async function put(path,data) {
    const parts=path.split('/'), name=parts.pop();
    let d=root;
    for(const n of parts)d=await d.getDirectoryHandle(n,{create:true});
    const h=await d.getFileHandle(name,{create:true});
    h.file=new File([data],name,{lastModified:5000});
    return h;
  }
  const get=path=>path.split('/').reduce((d,n)=>d?.items.get(n),root);
  return {root,hooks,put,get};
}

async function setup() {
  const f=fixture();
  const summary={schema:'roccia.project/1',p:'progetti/idea',titolo:'Idea',creato:'today',modificato:5,versioni:1};
  await f.put('progetti/idea/project.json',JSON.stringify({schema:summary.schema,title:'Idea',created:'today'}));
  await f.put('progetti/idea/arrangements/v1.json','{}');
  await f.put('progetti/idea/references/idea-1.wav',new Uint8Array([0,5,220,1]));
  await f.put('progetti/idea/.studio/bozza-v1.json','{}');
  await f.get(summary.p).getDirectoryHandle('vuota',{create:true});
  await f.put('progetti/altro/project.json','{}');
  return {...f,summary};
}

test('removes exactly the selected project after copying all bytes and empty directories',async()=>{
  const {root,summary,get}=await setup();
  const {cestino}=await trashProject(root,summary);
  assert.match(cestino,/^\.studio\/cestino-progetti\/idea-/);
  assert.equal(get(summary.p),undefined);
  assert(get(cestino+'/vuota'));
  assert(get(cestino+'/.studio/bozza-v1.json'));
  assert.deepEqual([...new Uint8Array(await get(cestino+'/references/idea-1.wav').file.arrayBuffer())],[0,5,220,1]);
  assert(get('progetti/altro/project.json'));
});

test('rejects invalid paths, stale summaries, nested projects, external handles and active work before copying',async()=>{
  for (const patch of [{p:'progetti/../idea'},{p:'progetti/.studio'},{p:'progetti/idea/extra'},{p:'motore/idea'},
    {p:'progetti/idea\\other'},{p:'progetti/c:other'},{titolo:'Changed'},{creato:'yesterday'},{modificato:6},{versioni:0},
    {schema:'unknown'},{live:{}}]) {
    const {root,summary,get}=await setup();
    await assert.rejects(trashProject(root,{...summary,...patch}));
    assert(get(summary.p));
    assert(!get('.studio'));
  }
  for(const name of ['nested/project.json','arrangements/live.json','renders/v1/.studio-render','project.json']){
    const {root,summary,get,put}=await setup();
    await put(summary.p+'/'+name,'{}');
    await assert.rejects(trashProject(root,summary));
    assert(!get('.studio'));
  }
  const {root,summary,get}=await setup();
  const resolve=root.resolve;
  root.resolve=h=>h.name==='references'?null:resolve(h);
  await assert.rejects(trashProject(root,summary));
  assert(!get('.studio'));
});

test('failed writes, same-size corruption and concurrent changes cannot trigger source removal',async()=>{
  for(const scenario of ['no-space','corrupt','changed','added']) {
    const {root,summary,hooks,get}=await setup();
    const source=get(summary.p+'/references/idea-1.wav');
    let removed=false;
    hooks.remove=()=>{removed=true;};
    hooks.close=h=>{
      if(h.name!==source.name)return;
      if(scenario==='no-space') throw new DOMException('full','QuotaExceededError');
      if(scenario==='corrupt') h.file=new File(['oops'],h.name);
      if(scenario==='changed') source.file=new File(['edit'],h.name,{lastModified:5000});
      if(scenario==='added') get(summary.p).items.set('new',h);
    };
    await assert.rejects(trashProject(root,summary));
    assert(!removed);
    assert.equal(get(summary.p+'/references/idea-1.wav'),source);
    assert(get(summary.p+'/project.json'));
  }
});

test('a late lock restores removed files and leaves a complete recovery copy',async()=>{
  const {root,summary,hooks,get}=await setup();
  hooks.remove=(_,name)=>{if(name==='project.json') throw Error('busy');};
  await assert.rejects(trashProject(root,summary),/Copia completa/);
  const bin=get('.studio/cestino-progetti');
  const copy='.studio/cestino-progetti/'+[...bin.items.keys()][0];
  for(const directory of [copy,summary.p]){
    assert(get(directory+'/project.json'));
    assert(get(directory+'/vuota'));
    assert(get(directory+'/.studio/bozza-v1.json'));
    assert.deepEqual([...new Uint8Array(await get(directory+'/references/idea-1.wav').file.arrayBuffer())],[0,5,220,1]);
  }
});

test('a late addition prevents nonrecursive removal and is not rolled back',async()=>{
  const {root,summary,hooks,get}=await setup();
  const late={kind:'file',name:'other.wav'};
  hooks.remove=(dir,name)=>{
    if(name==='project.json')dir.items.set(late.name,late);
  };
  await assert.rejects(trashProject(root,summary),/Copia completa/);
  assert.equal(get(summary.p+'/other.wav'),late);
  assert(get(summary.p+'/project.json'));
  assert(get(summary.p+'/references/idea-1.wav'));
});

test('uses verified copies even when Chrome exposes a directory move that fails Safe Browsing',async()=>{
  const {root,summary,get}=await setup();
  let called=false;
  get(summary.p).move=async()=>{
    called=true;
    throw new DOMException("Failed to execute 'move' on 'FileSystemHandle': Failed to perform Safe Browsing check.",'AbortError');
  };
  const {cestino}=await trashProject(root,summary);
  assert(!called);
  assert(!get(summary.p));
  assert.deepEqual([...new Uint8Array(await get(cestino+'/references/idea-1.wav').file.arrayBuffer())],[0,5,220,1]);
});

test('refuses to start trashing when the connected folder loses write permission',async()=>{
  const {root,summary,hooks,get}=await setup();
  let wrote=false;
  hooks.close=()=>{wrote=true;};
  root.queryPermission=async ({mode})=>mode==='readwrite'?'denied':'granted';
  await assert.rejects(trashProject(root,summary),{name:'NotAllowedError'});
  assert(!wrote);
  assert(get(summary.p+'/project.json'));
});
