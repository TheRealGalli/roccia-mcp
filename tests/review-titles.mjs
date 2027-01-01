import test from 'node:test'
import assert from 'node:assert/strict'
import {applyTitles} from '../site/studio/review-titles.js'

const schema='roccia.archive-titles/1'
const manifest='studio-archive.json'
const path='film/banner/01 – Prova.mp4'
const media={path,kind:'video',size:320,modified:91}
function fixture(data){
 const bytes=data instanceof Uint8Array?data:new TextEncoder().encode(JSON.stringify(data))
 const file={size:bytes.length,lastModified:12,arrayBuffer:async()=>bytes.buffer}
 const handle={name:manifest,kind:'file',getFile:async()=>file}
 const calls=[]
 const project={title:'Default',files:[{...media},{path:manifest,size:file.size,modified:12}],
  directory:{async getFileHandle(...args){calls.push(args);return handle}}}
 return {project,file,handle,calls}
}

test('one read-only manifest labels existing files and ignores every other path or field',async()=>{
 const {project,calls}=fixture({schema,title:'  Il filo  ',files:{
  [path]:{title:'Taglio 01',description:' Luce più morbida. ',path:'../other',kind:'model',size:0},
  [manifest]:{title:'Not an asset'},'../other':{title:'Unknown'},'/video.mp4':{},'https://example.org':{},
  ['__proto__']:{title:'No'}
 }})
 assert.equal(await applyTitles(project),project)
 assert.deepEqual(calls,[[manifest,{create:false}]])
 assert.equal(project.title,'Il filo')
 assert.equal(project.files.length,2)
 assert.deepEqual(project.files[0],{...media,title:'Taglio 01',description:'Luce più morbida.'})
 assert.equal(project.files[1].title,undefined)
})

test('custom fields are independent, plain, bounded Unicode text',async()=>{
 for(const bad of [false,null,{},' ','<script>x</script>','bad\nname','a\u202eb','\ud800','a'.repeat(121)]){
  const {project}=fixture({schema,title:bad,files:{[path]:{title:bad,description:'Un dettaglio'}}})
  await applyTitles(project)
  assert.equal(project.title,'Default')
  assert.deepEqual(project.files[0],{...media,description:'Un dettaglio'})
 }
 const {project}=fixture({schema,files:{[path]:{title:'💎'.repeat(120),description:'a'.repeat(321)}}})
 assert.deepEqual((await applyTitles(project)).files[0],{...media,title:'💎'.repeat(120)})
 assert.equal((await applyTitles(fixture({schema,title:'Solo progetto'}).project)).title,'Solo progetto')
})

test('invalid, oversized or unavailable JSON always preserves the indexed project',async()=>{
 const invalid=new TextEncoder().encode(JSON.stringify({schema,title:'abc'}))
 invalid[invalid.length-3]=255
 for(const value of [invalid,new Uint8Array([123]),null,{title:'No'}, {schema,title:'No',files:[]},
  {schema,title:'No',files:Object.fromEntries(Array.from({length:513},(_,i)=>[i,{}]))}]){
  const {project}=fixture(value)
  await applyTitles(project)
  assert.equal(project.title,'Default')
  assert.deepEqual(project.files[0],media)
 }
 for(const change of [f=>f.file.size++,f=>f.file.lastModified++,f=>f.handle.name='other',
  f=>f.handle.symlink=true,f=>f.handle.getFile=()=>{throw new DOMException('Denied','NotAllowedError')}]){
  const f=fixture({schema,title:'No'})
  change(f)
  assert.equal((await applyTitles(f.project)).title,'Default')
 }
 for(const size of [0,131073]){
  const {project,calls}=fixture(new Uint8Array(size))
  await applyTitles(project)
  project.files.pop()
  await applyTitles(project)
  assert.deepEqual(calls,[])
 }
})
