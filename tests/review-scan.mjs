import test from 'node:test'
import assert from 'node:assert/strict'
import {scanProjects} from '../site/studio/review-scan.js'

const dir=name=>({kind:'directory',name})
const root=dir('projects')
const compare=(a,b)=>a<b?-1:a>b?1:0
function parser(ids,readProject){
 return {readProject,entries:async()=>ids.map(id=>[id,dir(id)]),
  child:async(_,id)=>ids.includes(id)?dir(id):undefined,
  permission:async()=>{},temporary:e=>e.name==='NotFoundError',
  PROJECT:/^[a-z0-9][\w-]{0,60}$/i,LIMITS:{projects:256},compare}
}

test('library publishes early, in order, within one global budget and four concurrent readers',async()=>{
 const ids=['z','a','c','b','f','e','c','.hidden','g','h','i']
 const snapshots=[],budgets=new Set()
 let maximum=0,active=0,release
 const stalled=new Promise(resolve=>{release=resolve})
 const library=parser(ids,async(id,_,budget)=>{
  budgets.add(budget)
  maximum=Math.max(maximum,++active)
  if(id==='z')await stalled
  await Promise.resolve()
  active--
  return {id,updated:id==='g'?20:10}
 })
 const rows=await scanProjects(root,{progress(done,total,snapshot){
  snapshots.push(snapshot().map(p=>p.id))
  assert.equal(total,9)
  if(done===2)release()
 }},library)
 assert.equal(maximum,4)
 assert.equal(budgets.size,1)
 assert.equal(snapshots[0].length,1)
 assert.ok(!snapshots[0].includes('z'))
 assert.deepEqual(rows.map(p=>p.id),['g','a','b','c','e','f','h','i','z'])
})

test('one project keeps its strict watch scope and rejects invalid identities before reading',async()=>{
 const reads=[]
 const p=parser(['one','two'],async id=>{reads.push(id);return {id}})
 assert.deepEqual(await scanProjects(root,{only:'two'},p),[{id:'two'}])
 assert.deepEqual(await scanProjects(root,{only:'missing'},p),[])
 await assert.rejects(scanProjects(root,{only:'../one'},p),TypeError)
 assert.deepEqual(reads,['two'])
})

test('lost permissions and limits fail the scan instead of returning a truncated index',async()=>{
 let reads=0,checks=0
 const p=parser(['a','b','c'],async id=>{reads++;return {id}})
 p.LIMITS.projects=2
 await assert.rejects(scanProjects(root,{},p),RangeError)
 assert.equal(reads,0)
 p.LIMITS.projects=3
 p.permission=async()=>{if(++checks===2)throw new DOMException('Denied','NotAllowedError')}
 await assert.rejects(scanProjects(root,{},p),{name:'NotAllowedError'})
})

test('a late reader cannot publish after a failure or a folder switch',async()=>{
 const ids=['a','b','c','d','e']
 let count=0,cancelled=false
 const p=parser(ids,async id=>{if(id==='a')throw new Error('Failure');return {id}})
 const progress=()=>count++
 await assert.rejects(scanProjects(root,{progress},p),/Failure/)
 assert.equal(count,0)
 const q=parser(ids,async id=>{cancelled=true;return {id}})
 await assert.rejects(scanProjects(root,{progress,cancelled:()=>cancelled},q),{name:'AbortError'})
 assert.equal(count,0)
})

test('visible projects start before archived rows and no history is lost', async()=>{
 const opened=[]
 const all=await scanProjects(root,{archived:new Set(['a','b','c','d'])},parser(['a','b','c','d','e'],async id=>{
  opened.push(id)
  return {id,updated:1}
 }))
 assert.equal(opened[0],'e')
 assert.deepEqual(all.map(r=>r.id),['a','b','c','d','e'])
})

test('cancelled reads do not start a listing or return a stale final scan',async()=>{
 for(const when of [0,1,2]){
  let checks=0,reads=0,listed=0
  const p=parser(['a'],async id=>{reads++;return {id}})
  const entries=p.entries
  p.entries=async(...args)=>{listed++;return entries(...args)}
  p.permission=async()=>{checks++}
  await assert.rejects(scanProjects(root,{cancelled:()=>checks===when},p),{name:'AbortError'})
  assert.equal(checks,when)
  assert.equal(listed,when===2?1:0)
  assert.equal(reads,listed)
 }
})

import {reviewEntry,mediaKind} from '../site/studio/review-scan.js'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

test('only enumerated safe components are traversed, including custom and nested folders',()=>{
 const allows=(name,parts=[],handle=dir(name))=>reviewEntry(handle,parts,name)
 for(const name of ['Studio 02','Galleria','Modelli 3D','été','Materiali','🎬','out'])assert.ok(allows(name))
 for(const name of ['.git','..','.studio','temp','cache','frames','node_modules','__MACOSX','part.source','a/b','a\\b','a:b','a\0b'])assert.equal(allows(name),false,name)
 assert.ok(allows('.monitor'))
 assert.ok(allows('.prove',['film07']))
 assert.ok(allows('.ritirati'))
 assert.ok(!allows('.ritirati',['assets']))
 assert.ok(!allows('.prove',['av']))
 assert.ok(!allows('.monitor',['other']))
 assert.ok(!allows('wrong',['.monitor']))
 assert.ok(allows('d-saved',['.monitor']))
 assert.ok(!allows('nested',['av','timing']))
 assert.ok(!allows('folder',Array(16).fill('sub')))
 assert.ok(!allows('safe',[],dir('outside')))
 for(const extra of [{kind:'symlink'},{symlink:true},{isSymlink:true},{isSymbolicLink:()=>true}]){
  assert.ok(!allows('link',[],{...dir('link'),...extra}))
 }
 for(const name of ['tmp.png','part.jpg','image.JPEG','B.mp4','model.glb'])assert.ok(allows(name,[],{kind:'file',name}))
 for(const name of ['.tmp.png','draft.part.mp4','new.tmp.glb','still.partial.jpg'])assert.ok(!allows(name,[],{kind:'file',name}))
})

test('custom folders yield media but no private metadata or executable input',()=>{
 for(const kind of ['image','video','model'])assert.equal(mediaKind('example',()=>kind),kind)
 for(const kind of ['scene','other','script',null,undefined])assert.equal(mediaKind('example',()=>kind),null)
})

test('built scanner discovers nested files once and never opens hidden or unrelated data',
 {skip:!process.env.SHOWCASE_ROOT},async()=>{
 const {scan}=await import(pathToFileURL(resolve(process.env.SHOWCASE_ROOT,'js/review-index.js')))
 const reads=[]
 const file=name=>({kind:'file',name,getFile:async()=>{
  reads.push(name)
  return {size:42,lastModified:100}
 }})
 const tree=(name,...children)=>({...dir(name),*entries(){
  for(const entry of children)yield [entry.name,entry]
 }})
 const nested=tree('Galleria',tree('R1',tree('2027',tree('Scelti',
  file('A.jpg'),file('A.jpg'),file('A.mp4'),file('A.ply'),file('note.json'),file('map.mtl'),
  file('test.part.mp4'),file('.hidden.png'),tree('frames',file('cache.png'))
 ))))
 const project=tree('product',nested,tree('film',tree('season',tree('episode',tree('clip',file('B.mov'))))),
  tree('versions',tree('R3',file('C.jpg'),file('001.json'))),
  tree('out',tree('old',file('archiviata'),file('D.mp4'))),
  tree('assets',tree('X.source',file('E.glb'))),
  {...tree('link',file('F.png')),isSymbolicLink:()=>true})
 const [p]=await scan(tree('projects',project))
 assert.deepEqual(p.files.map(f=>f.path).sort(),[
  'Galleria/R1/2027/Scelti/A.jpg','Galleria/R1/2027/Scelti/A.mp4','Galleria/R1/2027/Scelti/A.ply',
  'film/season/episode/clip/B.mov','versions/R3/001.json','versions/R3/C.jpg'])
 assert.equal(reads.length,6)
 await assert.rejects(scan(tree('projects',tree('big',tree('custom',...Array.from({length:4097},(_,i)=>file(i+'.png')))))),RangeError)
})
