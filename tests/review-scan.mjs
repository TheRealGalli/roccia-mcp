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
