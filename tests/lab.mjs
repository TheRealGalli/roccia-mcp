import test from 'node:test'
import assert from 'node:assert/strict'
import {parseLab,labView} from '../site/studio/review-lab.js'

function example(){
 return {schema:'roccia.lab/1',title:'Prova',series:[
  {name:'Forza',xUnit:'mm',yUnit:'N',points:[[0,0],[1,100],[0,2]]},
  {name:'Indice',xUnit:'s',yUnit:'',points:[[0,0.2],[1,0.2]]}
 ]}
}
test('non-monotone curves and constant dimensionless measurements keep their order',()=>{
 const input=example(),safe=parseLab(input)
 assert.deepEqual(safe,input)
 input.series[0].points[0][1]=45
 assert.equal(safe.series[0].points[0][1],0)
})
test('untrusted documents must contain only declared fields, labels and finite samples',()=>{
 for(const bad of [false,null,{},example().series,{...example(),schema:'roccia.lab/2'},
  {...example(),url:'remote'},{...example(),title:' '},{...example(),title:'a\u202eb'},
  {...example(),series:[]},{...example(),series:Array(1)}])assert.throws(()=>parseLab(bad),TypeError)
 for(const patch of [{points:[null,null]},{name:'<script>'},{xUnit:'\t'},{yUnit:'a'.repeat(17)},
  {name:'x'.repeat(97)},{points:[[0,0]]},{points:[[1,2],['4',3]]},{points:[[1,2],[Infinity,0]]},
  {points:[[0,1],[0,NaN]]},{points:[[0,0],[1,2,3]]},{script:'unused'}]){
  const input=example()
  Object.assign(input.series[0],patch)
  assert.throws(()=>labView(input,true),TypeError)
 }
})
test('per-series and document limits are inclusive',()=>{
 const input=example(),s=input.series[0]
 s.points=Array.from({length:2048},(_,i)=>[i,i])
 input.series=Array(16).fill(s)
 assert.equal(parseLab(input).series[15].points.length,2048)
 input.series.push(s)
 assert.throws(()=>parseLab(input))
 input.series.pop();s.points.push([0,0])
 assert.throws(()=>parseLab(input))
})

import {liveReview} from '../site/studio/live-review.js'
test('show only readable lab samples and keep malformed records out of the preview',async()=>{
 const data={schema:'roccia.lab/1',title:'Spring',series:[{name:'Load',xUnit:'m',yUnit:'N',points:[[0,0],[1,1]]}]}
 const run=async(body,budget)=>{
  const file=new Blob([body])
  return liveReview({title:'demo',id:'demo',files:[{kind:'lab',path:'studio-lab.json',size:file.size}],
   directory:{getFileHandle:async()=>({getFile:async()=>file})}},budget)
 }
 const lab=await run(JSON.stringify(data))
 assert.equal(lab.title,'Spring')
 assert.equal(lab.files[0].kind,'lab')
 assert.equal((await run('{}')).files[0].kind,'other')
 assert.equal((await run(JSON.stringify(data),{labBytes:8388608})).files[0].kind,'other')
})
