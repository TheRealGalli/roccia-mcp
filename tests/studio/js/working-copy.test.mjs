import test from 'node:test';
import assert from 'node:assert/strict';
import { folderApi } from '../../../src/roccia_music/studio/web/js/api.js';

function fixture() {
  const files=new Map();
  let time=1700000000000;
  function save(key,text) {
    files.set(key,new File([text],key,{lastModified:time++}));
  }
  function dir(prefix) {
    return {
      async removeEntry(name){ files.delete(prefix+name); },
      async *entries(){
        for(const name of files.keys()){
          if (!name.startsWith(prefix) || name.slice(prefix.length).includes('/')) continue;
          const part=name.slice(prefix.length);
          yield [part, await this.getFileHandle(part)];
        }
      },
      async getDirectoryHandle(name){return dir(prefix+name+'/');},
      async getFileHandle(name,{create}={}){
        const path=prefix+name;
        if(!files.has(path) && !create)throw new DOMException('missing','NotFoundError');
        if(!files.has(path))save(path,'');
        return {kind:'file',getFile:async()=>files.get(path),async createWritable(){
          let body='';
          return {async seek(){},async write(s){body=s;},async close(){save(path,body);}};
        }};
      },
    };
  }
  const api=folderApi(dir(''));
  const arr={schema:'roccia.arrangement/1',bpm:96,bars:1,tracks:[{id:'voce',bus:'voce',stem:'parts/a.wav'}]};
  const base='beat/arrangements/v1.json',work='beat/arrangements/v2.json';
  save('beat/project.json','{}');
  save(base,JSON.stringify(arr));
  return {api,files,save,arr,base,work};
}

test('saving from a historic revision always appends and preserves the base variant and its stable title',async()=>{
  const {api,files,save,arr,base,work}=fixture();
  save(base,JSON.stringify({...arr,title:'Il cielo'}));
  const saveDraft=(da,modificato)=>api.saveVersion('beat',{da,modificato,arrangement:arr,lavoro:true});
  const first=await saveDraft('v1',files.get(base).lastModified/1000);
  assert.equal(first.nome,'v2');
  assert.deepEqual(first.variant,{id:1,revision:2,title:'Il cielo'});
  const unedited=await files.get(work).text();
  arr.title='Modifica';
  arr.meta={roccia_variant:{id:99,revision:52,title:'Wrong'}};
  const second=await saveDraft(first.nome,first.modificato);
  assert.equal(second.nome,'v3');
  assert.deepEqual(second.variant,{id:1,revision:3,title:'Il cielo'});
  assert.equal(await files.get(work).text(),unedited);
  const stored=JSON.parse(await files.get('beat/'+second.file).text());
  assert.equal(stored.meta.studio.da,'v2');
  assert.equal(stored.title,'Modifica');
  assert.deepEqual(stored.meta.roccia_variant,second.variant);
  assert.equal(arr.meta.roccia_variant.id,99);
  save('beat/.studio-final.json',JSON.stringify({final:'v2',base:'v1'}));
  await assert.rejects(api.moveVersion('beat','v1',files.get(base).lastModified/1000),/protetta/);
  await assert.rejects(api.moveVersion('beat','v3',0),/modificata/);
  await api.moveVersion('beat','v3',second.modificato);
  assert.equal(files.has('beat/arrangements/v3.json'),false);
  const project=await api.getProject('beat');
  assert.deepEqual(project.cestino,['v3']);
  assert.deepEqual(project.trashed_versions[0].variant,second.variant);
  assert.equal(project.trashed_versions[0].titolo,'Modifica');
  const branch=await saveDraft('v1',files.get(base).lastModified/1000);
  assert.equal(branch.nome,'v4');
  assert.deepEqual(branch.variant,{id:1,revision:4,title:'Il cielo'});
  await api.moveVersion('beat','v3',null,true);
  assert.deepEqual(JSON.parse(await files.get('beat/arrangements/v3.json').text()),stored);
  const restored=await api.getProject('beat');
  assert.deepEqual(restored.cestino,[]);
  assert.deepEqual(restored.trashed_versions,[]);
  assert.deepEqual(restored.versioni.map(v=>v.variant.revision),[1,2,3,4]);
  save(work,unedited);
  await assert.rejects(saveDraft(first.nome,first.modificato),/cambiata/);
  await assert.rejects(api.saveVersion('beat',{da:'v77',arrangement:arr}),/cambiata/);
});

test('legacy versions remain independent; an explicit musical variant starts at revision 1 and reserves its id in the bin',async()=>{
  const {api,files,save,arr,base,work}=fixture();
  save(work,JSON.stringify({...arr,titolo:'Notte'}));
  save('beat/arrangements/extra.json',JSON.stringify(arr));
  const {versioni}=await api.getProject('beat');
  assert.deepEqual(versioni[0].variant,{id:1,revision:1,title:'V1'});
  assert.deepEqual(versioni[1].variant,{id:2,revision:1,title:'Notte'});
  assert.equal(versioni[2].variant,undefined);
  const a=await api.saveVersion('beat',{da:'v2',arrangement:arr});
  assert.deepEqual(a.variant,{id:2,revision:2,title:'Notte'});
  const b=await api.saveVersion('beat',{da:a.nome,arrangement:{...arr,title:'Alba'},new_variant:true});
  assert.deepEqual(b.variant,{id:3,revision:1,title:'Alba'});
  await api.moveVersion('beat',b.nome,b.modificato);
  const c=await api.saveVersion('beat',{da:'v1',arrangement:{...arr,title:'Luce'},new_variant:true});
  assert.equal(c.nome,'v5');
  assert.deepEqual(c.variant,{id:4,revision:1,title:'Luce'});
  await api.moveVersion('beat',b.nome,null,true);
  assert.deepEqual((await api.getProject('beat')).versioni.find(v=>v.nome===b.nome).variant,b.variant);
  assert.equal(JSON.parse(await files.get(base).text()).meta,undefined);
});

test('concurrent saves reserve different numbers and the last active vN stays available',async()=>{
  const {api,files,save,arr,base}=fixture();
  save('beat/arrangements/extra.json',JSON.stringify(arr));
  await assert.rejects(api.moveVersion('beat','v1',files.get(base).lastModified/1000),/almeno una versione/);
  const both=await Promise.all(['A','B'].map(title=>api.saveVersion('beat',{da:'v1',arrangement:{...arr,title}})));
  assert.deepEqual(both.map(v=>v.nome),['v2','v3']);
  assert.deepEqual(both.map(v=>v.variant.revision),[2,3]);
  assert.deepEqual((await api.getProject('beat')).versioni.slice(1,3).map(v=>v.titolo),['A','B']);
});
