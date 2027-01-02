import test from 'node:test'
import assert from 'node:assert/strict'
import {archiveOnly,featured,source,report} from '../site/studio/previews.js'

const file=(kind,path,size=100)=>({kind,path,size})
test('metadata, empty media and unfinished exports do not open a reader',()=>{
 const files=[file('scene','24-check.json'),file('other','manifest.json'),
  file('video','film/test.mp4',0),file('video','out/take.part.mp4'),file('image','logo.svg')]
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
 assert.deepEqual(sections(mixed),['video','model','image'])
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

import {reviewGroups} from '../site/studio/previews.js'
test('compact review keeps each alternative once and leaves archive inputs intact',()=>{
 const rows=[file('video','film/final.mp4'),file('image','images/live.jpg'),
  file('image','film/banner/card.jpg'),file('image','images/still.jpg'),
  file('video','film/other.mp4'),file('model','assets/part.rvp'),
  file('scene','versions/main/001.json'),file('scene','camera.json')]
 const before=structuredClone(rows)
 const groups=reviewGroups(rows,rows[0].path,{final:rows[0].path})
 assert.deepEqual([...groups.keys()],['technical','banner','image','video','model','history','scene'])
 assert.deepEqual([...groups.values()].flat(),rows.slice(1))
 assert.deepEqual(rows,before)
 assert.equal(reviewGroups(rows,rows[1].path,{}).has('technical'),false)
 assert.equal(reviewGroups(rows,rows[2].path,{}).get('image').length,2)
})

import {picture,region,coordinates,timing,clock} from '../site/studio/review-note.js'
test('reference excludes black bars, normalizes reverse drags and handles sampled coordinates',()=>{
 assert.deepEqual(picture({width:800,height:800},1600,900),{left:0,top:175,width:800,height:450})
 assert.deepEqual(picture({width:800,height:800},900,1600),{left:175,top:0,width:450,height:800})
 assert.equal(coordinates(region({x:.5,y:.75},{x:.25,y:.25}),true),'X 25% · Y 25% · 25% × 50%')
 assert.match(coordinates({xyz:[.125,-1,2]},true),/XYZ 0.125, -1, 2/)
})
test('video notes use actual time, frame only with a known rate, no off-by-one at end',()=>{
 const video={media:{controls:true,currentTime:61.123},file:{path:'v2.mp4'}}
 assert.equal(clock(timing(video).seconds),'01:01.123')
 assert.equal(timing(video,{final:'v1.mp4',fps:30}).frame,undefined)
 assert.equal(timing(video,{final:'v2.mp4',fps:30,frames:3000}).frame,1833)
 video.media.currentTime=100
 assert.equal(timing(video,{final:'v2.mp4',fps:30,frames:3000}).frame,2999)
 assert.deepEqual(timing({file:{},info:{fps:20,shots:[{start:2}]}},null,0),{seconds:2,frame:40,fps:20,pts:undefined})
})

import {technical} from '../site/studio/review-note.js'
test('video reference distinguishes displayed frame from playhead, recent audio and pixel bounds',()=>{
 const item={media:{controls:true,currentTime:32.017,duration:55,videoWidth:1080,videoHeight:1920},file:{path:'film/main.mp4'},pts:32}
 const project={live:{final:item.file.path,frames:1650,fps:30},links:[
  {project:'track',version:'v2',revision:2,name:'edit'},{project:'track',version:'v1',historical:true}]}
 const text=technical(item,project,0,{x:.25,y:.25,w:.5,h:.5},true).join(' ')
 for(const detail of ['00:32.017','00:32.000','960 (da 0)','X 270 px · Y 480 px · 540 × 960 px','track · v2 · edit R2'])assert.ok(text.includes(detail))
 assert.ok(!text.includes('v1'))
 item.media.duration=40
 assert.equal(timing(item,project.live).frame,undefined)
 item.media.currentTime=20
 assert.equal(timing(item,project.live).pts,undefined)
})
test('a centered point stays centered across fractional CSS dimensions',()=>{
 const image={file:{},media:{naturalWidth:64,naturalHeight:64}}
 const area={x:0.499999999,y:0.5,w:0,h:0}
 assert.equal(technical(image,{},0,area,true).at(-1),'X 32 px · Y 32 px')
 assert.equal(technical(image,{},0,{...area,x:1},true).at(-1),'X 63 px · Y 32 px')
})

test('numerical reports stay in the archive and never become previews',()=>{
 const record=file('lab','studio-lab.json')
 const mixed={files:[record,file('video','film/final.mp4')]}
 assert.deepEqual(sections(mixed),['video'])
 assert.equal(featured({files:[record]}),undefined)
 assert.deepEqual(sections({files:[file('lab','test.json'),{...record,size:1048577}]}),[])
})

import {liveReview,liveLabel} from '../site/studio/live-review.js'
async function automaticPreview(extra={},others=[],modified=150){
 const receipt='studio/vision-live.json'
 const data={schema:'roccia.preview/1',kind:'video',phase:'render',frames:120,frame:60,fps:30,size:100,...extra}
 const text=JSON.stringify(data)
 const handle={getFile:async()=>({size:text.length,lastModified:modified,text:async()=>text})}
 const directory={getDirectoryHandle:async dir=>{
  assert.equal(dir,'studio')
  return {getFileHandle:async name=>{assert.equal(name,'vision-live.json');return handle}}
 }}
 const files=[{...file('scene',receipt,text.length),modified:150},file('image','studio/vision-live.jpg'),...others]
 return liveReview({directory,files})
}
test('Studio follows the work without listing a rolling still as a new image project',async()=>{
 const model=await automaticPreview({phase:'draft',kind:'model'})
 assert.deepEqual(sections(model),['model'])
 assert.equal(featured(model,'model').path,'studio/vision-live.jpg')
 const rendering=await automaticPreview({},[file('video','out/draft.part.mp4')])
 assert.deepEqual(sections(rendering),['video'])
 assert.equal(featured(rendering,'video').path,'studio/vision-live.jpg')
 assert.equal(source(file('video','out/draft.part.mp4')),false)
 assert.equal(report('studio/vision-live.json'),true)
 assert.equal(liveLabel({...rendering.live,modified:Date.now()},true),'Render 50% · 60/120')
 for(const final of ['out/film.mp4','out/av-edit/taglio-2/edit.mp4']){
  const done=await automaticPreview({phase:'ready',final},[file('video',final)])
  assert.equal(done.live.final,final)
  assert.equal(featured(done).path,final)
  assert.equal(done.files.some(f=>f.kind==='image'),false)
  assert.equal(done.working[0].path,'studio/vision-live.jpg')
 }
})
test('Studio ignores stale receipts and only selects an indexed local movie',async()=>{
 for(const bad of [{phase:'other'},{frame:121},{fps:0},{schema:'other'},{size:99},{work:'x'.repeat(5000)}])
  assert.equal((await automaticPreview(bad)).live,undefined)
 assert.equal((await automaticPreview({},[],151)).live,undefined)
 const newer={...file('model','assets/part-2.rvp'),modified:151}
 const resumed=await automaticPreview({phase:'ready'},[newer])
 assert.equal(resumed.live,undefined)
 assert.equal(featured(resumed),newer)
 for(const final of ['out/missing.mp4','out/film.part.mp4','https://invalid/test.mp4','out/../private.mp4']){
  const p=await automaticPreview({phase:'ready',final},final.includes('missing')?[]:[file('video',final)])
  assert.equal(p.live.final,undefined)
  assert.equal(featured(p).path,'studio/vision-live.jpg')
 }
 assert.equal(liveLabel((await automaticPreview({phase:'stopped'})).live,true),'Render interrotto')
})
test('resuming live prefers a newer, smaller model over an older paired export',()=>{
 const old={...file('model','assets/old.rvp',250),modified:100}
 const fresh={...file('model','assets/new.rvp',125),modified:120}
 const files=[old,file('model','assets/old.glb'),fresh]
 assert.equal(featured({files},'model'),fresh)
 const surface=file('model','assets/new.glb')
 assert.equal(featured({files:[...files,surface]},'model'),surface)
})

test('Live frames use the output section without changing their decoder or hiding unrelated photos',async()=>{
 const rolling=file('image','images/live.jpg'),photo=file('image','images/Studio.jpg')
 const live={preview:rolling.path,kind:'video',phase:'render'}
 const p={files:[rolling,photo],live}
 assert.deepEqual(sections({files:[rolling],live}),['video'])
 assert.deepEqual(sections(p),['video','image'])
 assert.equal(featured(p,'image'),photo)
 assert.equal(featured(p,'video'),rolling)
 assert.equal(rolling.kind,'image')
 assert.deepEqual(reviewGroups(p.files,null,live).get('video'),[rolling])
 assert.deepEqual(reviewGroups(p.files,null,live).get('image'),[photo])
 assert.deepEqual(sections({files:[rolling]}),['image'])
 const model=await automaticPreview({phase:'draft',kind:'model'})
 assert.equal(reviewGroups(model.files,null,model.live).get('model')[0].path,'studio/vision-live.jpg')
})

test('source footage stays available without displacing the real film',()=>{
 const original=file('video','assets/master.mp4'),output=file('video','out/clip.mp4')
 const photo=file('image','stills/saved.jpg'),rolling=file('image','images/live.jpg')
 const p={files:[original,photo,output,rolling],live:{final:output.path,preview:photo.path}}
 assert.deepEqual(previews(p),[original,photo,output])
 assert.equal(featured({files:p.files}),output)
 assert.deepEqual(reviewGroups(previews(p),null,p.live).get('source'),[original])
 assert.equal(featured({files:[original]}),original)
})

test('study renders remain available without taking over the latest film',()=>{
 const film=file('video','film/final.mp4')
 const files=[file('video','.ritirati/film/before.mp4'),file('image','film07/.prove/render.jpg'),file('image','assets/line.svg'),film]
 assert.equal(featured({files}),film)
 assert.equal(previews({files}).length,4)
 assert.equal(reviewGroups(files).get('image').length,2)
})
