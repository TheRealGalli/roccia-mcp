// Run with SHOWCASE_ROOT pointing to a built Studio. Uses no real user folders.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
const clip=path.join(root,'demo','re01-06.mp4')

async function checkVelo(page){
 const {existsSync}=require('node:fs')
 if(!existsSync(clip)){
  console.log('Skip demo/re01-06.mp4 (not packaged)')
  return
 }
 await page.evaluate(async()=>{
  const {openReview}=await import('/js/review.js')
  const response=await fetch('/demo/re01-06.mp4')
  if(!response.ok)throw Error('Missing local MP4')
  const file=new File([await response.blob()],'re01-06.mp4',{type:'video/mp4'})
  const video={file,kind:'video',path:'film/'+file.name,size:file.size,modified:file.lastModified}
  const live={final:video.path,frames:456,fps:30}
  openReview({id:'demo-re01-06',title:'Velo',files:[video],links:[],live},null,()=>{},{demo:true,section:'video'})
 })
 const time=page.locator('[data-r=time]')
 await time.waitFor()
 assert.equal(await time.textContent(),'00:00.000 · #0')
 assert(await page.locator('[data-r=backward]').isDisabled())
 const video=page.locator('[data-r=view] video')
 assert(Math.abs(await video.evaluate(v=>v.duration)*30-456)<=1)
 // Compare the displayed time to the decoder's actual presentation timestamp.
 // currentTime alone may be slightly inside the requested frame after a seek.
 async function advance(action,frame){
  const pts=await video.evaluate(async(v,{action,frame})=>{
   const presented=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('No decoded frame '+frame)),5000)
    v.requestVideoFrameCallback((_,metadata)=>{clearTimeout(timer);resolve(metadata.mediaTime)})
   })
   const sought=new Promise(resolve=>v.addEventListener('seeked',resolve,{once:true}))
   if(action==='seek')v.currentTime=(frame+.2)/30
   else document.querySelector('[data-r='+action+']').click()
   const [stamp]=await Promise.all([presented,sought])
   return stamp
  },{action,frame})
  assert(Math.abs(pts-frame/30)<.001,'Unexpected decoder timestamp '+pts+' for frame '+frame)
  const label='00:'+pts.toFixed(3).padStart(6,'0')+' · #'+frame
  assert.equal(await time.textContent(),label)
 }
 await advance('forward',1)
 await advance('backward',0)
 await advance('seek',89)
 for(let n=90;n<=100;n++)await advance('forward',n)
 await advance('backward',99)
 await page.locator('[data-r=exit]').click()
 assert.equal(await page.evaluate(()=>urlCount()),0)
 console.log('Demo MP4 · 456 frames · 30 fps · timestamps passed')
}

async function test(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
  const page=await browser.newPage({viewport:{width:1280,height:760}})
  const errors=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
   const url=new URL(route.request().url())
   if(url.hostname!=='test.invalid')return route.abort()
   if(url.pathname==='/demo/re01-06.mp4')return route.fulfill({path:clip,contentType:'video/mp4'})
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/review.css"><body><button id="open">Review</button>'})
   if(!/^\/(review\.css|js\/[\w.-]+\.js)$/.test(url.pathname))return route.abort()
   return route.fulfill({path:path.join(root,url.pathname)})
  })
  await page.goto('https://test.invalid/')
  await page.evaluate(async()=>{
   const {scan}=await import('/js/review-index.js')
   const {openReview}=await import('/js/review.js')
   const dir=name=>({
    name,kind:'directory',children:new Map(),
    entries(){return this.children.entries()},
    add(child){this.children.set(child.name,child);return child},
    find(key,kind){
     const x=this.children.get(key)
     if(x?.kind!==kind)throw new DOMException('Missing','NotFoundError')
     return x
    },
    async getDirectoryHandle(key){return this.find(key,'directory')},
    async getFileHandle(key){return this.find(key,'file')}
   })
   const vision=dir('Roccia Vision')
   const images=vision.add(dir('projects')).add(dir('studio')).add(dir('images'))
   const canvas=document.createElement('canvas')
   canvas.width=24;canvas.height=12
   const blob=await new Promise(resolve=>canvas.toBlob(resolve))
   window.addImage=(name,lastModified)=>{
    const file=new File([blob],name,{lastModified,type:'image/png'})
    return images.add({kind:'file',name,getFile:async()=>file})
   }
   window.incompleteEffects=name=>{
    const file=new File(['{'],name+'.matter.json',{lastModified:50})
    images.add({kind:'file',name:file.name,getFile:async()=>file})
   }
   window.access='granted'
   vision.queryPermission=async()=>window.access
   const first=addImage('first.png',20)
   addImage('older.png',10)
   const [project]=await scan(vision)
   window.openSample=async(kind,demo)=>{
    const {demoProject}=await import('/js/demo-media.js')
    const sample=await demoProject(kind,false)
    if(!demo){
     // Read real File objects through the synthetic directory, without a
     // manifest. No number of frames may be inferred from duration alone.
     const home=vision.children.get('projects').add(dir(sample.id))
     const file=sample.files[0]
     const area=home.add(dir(file.path.split('/')[0]))
     area.add({kind:'file',name:file.file.name,getFile:async()=>file.file})
     if(kind==='model')window.nextModel=()=>{
      const next=new File([file.file],'Second.ply',{lastModified:file.modified+1000})
      area.add({kind:'file',name:next.name,getFile:async()=>next})
      wake()
     }
     const [local]=await scan(vision,{only:sample.id})
     return void openReview(local,vision,()=>{},{vision,section:kind})
    }
    window.guideEvents=[]
    openReview(sample,null,()=>{},{
     demo:true,section:kind,onDemoMedia(mount,item,p,selectFile){
      guideEvents.push(item.file.kind)
      mount.textContent=item.file.path
      window.openStill=()=>selectFile(p.files[1].path)
      return ()=>guideEvents.push('stop')
     }
    })
   }
   window.startRender=async()=>{
    const {demoProject}=await import('/js/demo-media.js')
    const movie=(await demoProject('video',false)).files[0].file
    const home=vision.children.get('projects').add(dir('live-check'))
    const put=(d,name,value,type='text/plain')=>{
     const file=new File([value],name,{type})
     d.add({kind:'file',name,getFile:async()=>file})
    }
    const log=home.add(dir('output')),film=home.add(dir('film'))
    put(home,'studio-live.json',JSON.stringify({schema:'roccia.live/1',title:'Preview',frames:15,fps:24,production:'output',final:'film/Final.webm'}))
    put(home,'studio-lab.json',JSON.stringify({schema:'roccia.lab/1',title:'Hidden'}))
    const images=home.add(dir('images'))
    put(images,'live.jpg',blob,'image/png')
    put(images,'Studio.jpg',blob,'image/png')
    put(log,'avanzamento.log','3 | 2 fps')
    const [local]=await scan(vision,{only:home.name})
    if(local.files.some(f=>f.path==='studio-lab.json'))throw Error('Report in gallery')
    window.advanceRender=()=>{put(log,'avanzamento.log','11 | 2 fps');wake()}
    window.finishRender=()=>{put(film,'Final.webm',movie,movie.type);wake()}
    openReview(local,vision,()=>{},{vision,section:'video'})
   }
   window.results=[]
   window.wake=()=>window.dispatchEvent(new Event('focus'))
   window.slow=()=>{
    const read=first.getFile
    const gate=new Promise(resolve=>{window.release=resolve})
    first.getFile=async()=>{await gate;return read()}
   }
   window.start=(demo=false)=>{
    window.reader=openReview(project,vision,error=>results.push(error),{vision,section:'image',demo})
   }
   const urls=new Set(),create=URL.createObjectURL,revoke=URL.revokeObjectURL
   window.urlCount=()=>urls.size
   URL.createObjectURL=file=>{const url=create(file);urls.add(url);return url}
   URL.revokeObjectURL=url=>{urls.delete(url);revoke(url)}
  })
  const at=k=>page.locator('[data-r="'+k+'"]')
  const dialog=page.locator('.rv-reader')
  const displayed=name=>page.waitForFunction(name=>document.querySelector('[data-r="view"][aria-busy=false] img')?.alt===name,name)
  // Exit is available before the very first file resolves. It must not reopen.
  await page.evaluate(()=>{slow();start()})
  assert(await dialog.isVisible())
  for(const key of ['trash','folder','copy'])assert(await at(key).isDisabled())
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.deepEqual(await page.evaluate(()=>{release();reader.close();return results}),[false])
  // A slow demo read cannot replace the selection made through the arrow keys.
  await page.evaluate(()=>{slow();start(true)})
  await page.keyboard.press('ArrowRight')
  await displayed('older.png')
  await page.evaluate(()=>release())
  assert(await at('follow').isHidden())
  assert(await at('folder').isHidden())
  await at('panel').click()
  assert(await page.locator('aside').isHidden())
  await at('panel').click()
  assert(await page.locator('aside').isVisible())
  await displayed('older.png')
  await dialog.evaluate(el=>el.close())
  await dialog.waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>urlCount()),0)
  // A pinned sample stays visible while new versions arrive. A replaced file
  // cannot be trashed by clicking the trash icon on the stale preview.
  await page.evaluate(()=>start())
  await displayed('first.png')
  await at('details').locator('summary').click()
  await page.waitForFunction(()=>document.querySelector('[data-r=preview]').textContent.includes('projects/studio/images/first.png'))
  await page.evaluate(()=>{addImage('first.png',30);addImage('new.png',40);wake()})
  await page.waitForFunction(()=>document.querySelector('[data-r=position]').textContent==='2 / 3')
  await displayed('first.png')
  assert(await at('trash').isDisabled())
  assert(await at('folder').isDisabled())
  await at('follow').click()
  await displayed('new.png')
  assert(await at('trash').isEnabled())
  assert(!(await at('details').evaluate(d=>d.open)))
  // Revocation drops the media, thumbnails and copy state. Granting access
  // again restores the preview even if no file changed between scans.
  await page.evaluate(()=>{window.access='denied';wake()})
  await page.waitForFunction(()=>document.querySelector('[data-r=follow]').disabled)
  for(const key of ['trash','copy','folder'])assert(await at(key).isDisabled())
  assert.equal(await at('files').textContent(),'')
  assert.equal(await at('preview').textContent(),'')
  assert.equal(await page.evaluate(()=>urlCount()),0)
  await page.evaluate(()=>{window.access='granted';wake()})
  await displayed('new.png')
  await at('exit').click()
  assert.equal(await dialog.count(),0)
  assert.equal(await page.evaluate(()=>urlCount()),0)
  // Home still points at the previous stamp. The watcher must catch up
  // instead of hiding the project or opening an older image on first read.
  await page.evaluate(()=>{incompleteEffects('new.png');start();wake()})
  await displayed('new.png')
  assert((await at('notice').textContent()).length>0)
  await at('exit').click()
  assert.equal(await page.evaluate(()=>urlCount()),0)
  assert.deepEqual(await page.evaluate(()=>results),[false,false,false,false])
  // Keep the focused row visible when the list is rebuilt on every arrow.
  await page.evaluate(()=>{start();for(let i=1;i<=16;i++)addImage('sample'+i+'.png',50+i);wake()})
  await page.waitForFunction(()=>document.querySelector('[data-r=position]').textContent.endsWith('/ 19'))
  await at('files').locator('[data-path]').first().click()
  for(let i=0;i<15;i++)await page.keyboard.press('ArrowRight')
  await displayed('sample1.png')
  assert(await at('files').evaluate(list=>{
   const selected=list.querySelector('[aria-pressed=true]')
   return selected===document.activeElement&&selected.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1
  }))
  // A denied fullscreen request uses an in-page stage. Escape restores the
  // sidebar and header to keyboard navigation before closing the viewer.
  await page.locator('.rv-work').evaluate(el=>{el.requestFullscreen=()=>Promise.reject(Error())})
  await at('full').click()
  await page.waitForFunction(()=>document.querySelector('.rv-work').classList.contains('rv-expanded'))
  assert(await dialog.evaluate(el=>el.querySelector('aside').inert&&el.querySelector('header').inert))
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.querySelector('.rv-reader aside').inert)
  await at('exit').click()
  // A real browser-generated clip with verified timing. Hold, step, switch
  // from the guide, and verify teardown on both media change and exit.
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.evaluate(()=>openSample('video',true))
  await at('time').waitFor()
  assert.match(await at('time').textContent(),/00:00[.]000 · #0$/)
  assert(await at('backward').isDisabled())
  await at('forward').click()
  await page.waitForFunction(()=>!document.querySelector('video').seeking)
  assert.match(await at('time').textContent(),/ · #1$/)
  assert(await at('forward').evaluate(el=>document.activeElement===el))
  await page.keyboard.press('ArrowLeft')
  await page.waitForFunction(()=>!document.querySelector('video').seeking)
  assert.match(await at('time').textContent(),/ · #0$/)
  await at('freeze').click()
  await page.waitForFunction(()=>!document.querySelector('video').paused)
  await at('freeze').click()
  await page.waitForFunction(()=>document.querySelector('video').paused)
  assert(await page.evaluate(()=>openStill()))
  await at('view').locator('img').waitFor()
  assert.equal(await at('frames').count(),0)
  await at('exit').click()
  assert.deepEqual(await page.evaluate(()=>guideEvents),['video','stop','image','stop'])
  await page.evaluate(()=>openSample('video',false))
  await at('forward').click()
  await page.waitForFunction(()=>!document.querySelector('video').seeking)
  assert(!((await at('time').textContent()).includes('#')))
  assert(Math.abs(await page.locator('video').evaluate(v=>v.currentTime)-.1)<.001)
  await at('details').locator('summary').click()
  await page.waitForFunction(()=>document.querySelector('[data-r=preview]').textContent.includes('0.100 s'))
  await at('exit').click()
  await page.evaluate(()=>openSample('model',false))
  await at('view').locator('canvas').waitFor()
  await page.evaluate(()=>nextModel())
  await at('type').filter({hasText:'Second.ply'}).waitFor()
  await at('details').locator('summary').click()
  await page.waitForFunction(()=>document.querySelector('[data-r=preview]').textContent.includes('Zoom ×'))
  const original=await at('preview').textContent()
  await at('view').locator('canvas').press('ArrowRight')
  await page.waitForFunction(before=>document.querySelector('[data-r=preview]').textContent!==before,original)
  await at('exit').click()
  assert.equal(await page.evaluate(()=>urlCount()),0)
  await page.evaluate(()=>startRender())
  await at('view').locator('img').waitFor()
  await at('status').filter({hasText:'4/15'}).waitFor()
  const progress=at('files').locator('[data-group=video] [data-path="images/live.jpg"]')
  await progress.waitFor()
  assert.match(await at('type').textContent(),/WEBM · 24 fps/i)
  assert.equal(await at('files').locator('[data-group=image] [data-path]').count(),1)
  await progress.click()
  assert.equal(await at('follow').getAttribute('aria-pressed'),'true')
  await page.evaluate(()=>advanceRender())
  await at('status').filter({hasText:'12/15'}).waitFor()
  await page.evaluate(()=>finishRender())
  await at('view').locator('video').waitFor()
  await at('type').filter({hasText:'Final.webm'}).waitFor()
  assert.equal(await progress.count(),0)
  assert.equal(await at('files').locator('[data-group=image] [data-path="images/live.jpg"]').count(),0)
  const saved=at('files').locator('[data-group=technical] [data-path="images/live.jpg"]')
  assert.equal(await saved.count(),1)
  await at('files').locator('[data-group=technical] summary').click()
  await saved.click()
  await at('view').locator('img').waitFor()
  await at('files').locator('[data-group=video] [data-path="film/Final.webm"]').click()
  await at('view').locator('video').waitFor()
  assert.equal(await at('files').locator('[data-path="images/Studio.jpg"]').count(),1)
  await at('exit').click()
  assert.equal(await page.evaluate(()=>urlCount()),0)
  await checkVelo(page)
  assert.deepEqual(errors,[])
  console.log('Review lifecycle passed')
 }finally{await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1})
