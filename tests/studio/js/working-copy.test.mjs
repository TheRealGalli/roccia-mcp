import test from 'node:test';
import assert from 'node:assert/strict';
import { folderApi } from '../../../src/roccia_music/studio/web/js/api.js';

test('folder mode keeps the source, reuses the working file and checks for external edits',async()=>{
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
  const saveDraft=(da,modificato)=>api.saveVersion('beat',{da,modificato,arrangement:arr,lavoro:true});
  const first=await saveDraft('v1',files.get(base).lastModified/1000);
  assert.equal(first.nome,'v2');
  arr.title='Modifica';
  const second=await saveDraft(first.nome,first.modificato);
  assert.equal(second.nome,'v2');
  assert.equal(JSON.parse(await files.get(work).text()).meta.studio.da,'v1');
  assert.equal(JSON.parse(await files.get(base).text()).title,undefined);
  assert.equal(JSON.parse(await files.get(work).text()).title,'Modifica');
  await assert.rejects(saveDraft(first.nome,first.modificato),/cambiata/);
  save('beat/.studio-final.json',JSON.stringify({final:'v2',base:'v1'}));
  const third=await saveDraft(second.nome,second.modificato);
  assert.equal(third.nome,'v3');
  await assert.rejects(api.moveVersion('beat','v1',files.get(base).lastModified/1000),/protetta/);
  await assert.rejects(api.moveVersion('beat','v3',0),/modificata/);
  await api.moveVersion('beat','v3',third.modificato);
  assert.equal(files.has('beat/arrangements/v3.json'),false);
  assert.deepEqual((await api.getProject('beat')).cestino,['v3']);
  assert.equal((await saveDraft(second.nome,second.modificato)).nome,'v4');
  await api.moveVersion('beat','v3',null,true);
  assert.equal(files.has('beat/arrangements/v3.json'),true);
  assert.deepEqual((await api.getProject('beat')).cestino,[]);
});
