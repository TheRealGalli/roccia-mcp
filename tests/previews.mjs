import test from 'node:test'
import assert from 'node:assert/strict'
import {archiveOnly,featured,source,report} from '../site/studio/previews.js'

const file=(kind,path,size=100)=>({kind,path,size})
test('metadata, empty media and camera inputs do not open a reader',()=>{
 const files=[file('scene','24-check.json'),file('other','manifest.json'),
  file('video','film/test.mp4',0),file('video','assets/take.mp4'),file('image','logo.svg')]
 assert.equal(featured({files}),undefined)
 assert.equal(files.some(source),false)
 assert.equal(report('studio/24-check.json'),true)
 assert.equal(report('shot-check.json'),false)
})
test('prefer the final film and fall back to a real preview',()=>{
 const model=file('model','assets/part.rvp'),film=file('video','film/film-finito.mp4')
 const files=[file('scene','camera.json'),file('image','test.png'),model]
 assert.equal(featured({files}),model)
 assert.equal(featured({files:[...files,file('video','rough.mov'),film]}),film)
})
test('archive-only preferences stay local to the selected folder',async()=>{
 const folder={getDirectoryHandle:async()=>({getFileHandle:async()=>({
  getFile:async()=>({size:10,text:async()=>'["draft"]'})
 })})}
 const empty={getDirectoryHandle:async()=>{throw new DOMException('Missing','NotFoundError')}}
 assert.deepEqual([...await archiveOnly(folder)],['draft'])
 assert.equal((await archiveOnly(empty)).size,0)
})

import {sections,previews} from '../site/studio/previews.js'
test('a film can also open its models without indexing imported originals',()=>{
 const film=file('video','film/final.mp4')
 const model=file('model','assets/part.rvp')
 const mixed={files:[film,file('model','assets/part.source/part.ply'),model,file('image','out/contact.jpg')]}
 assert.deepEqual(sections(mixed),['video','model'])
 assert.equal(featured(mixed,'model'),model)
 assert.equal(featured(mixed,'video'),film)
 assert.equal(previews(mixed).length,3)
 assert.deepEqual(sections({files:[mixed.files[1]]}),[])
})
test('a static banner goes to Video and independent artwork to Images',()=>{
 const banner=file('image','film/banner/card.jpg')
 const photo=file('image','images/photo.jpg')
 assert.deepEqual(sections({files:[banner]}),['video'])
 assert.deepEqual(sections({files:[banner,photo]}),['video','image'])
 assert.equal(featured({files:[banner,photo]},'video'),banner)
 assert.equal(featured({files:[banner,photo]},'image'),photo)
})
