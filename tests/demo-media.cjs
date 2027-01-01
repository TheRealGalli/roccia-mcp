// Run from the portal checkout with SHOWCASE_ROOT pointing to a built Studio.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT,'js')
async function test(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
  const page=await browser.newPage({viewport:{width:800,height:540}})
  await page.route('**/*',route=>{
   const url=new URL(route.request().url())
   if(url.hostname!=='test.invalid')return route.abort()
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<body style="margin:0;background:#050505"><canvas width="800" height="540"></canvas></body>'})
   const name=path.basename(url.pathname)
   if(!['demo-media.js','review-geometry.js','review-cloud.js','lingua.js'].includes(name))return route.abort()
   const file=name==='demo-media.js'&&process.env.DEMO_MEDIA_SOURCE||path.join(root,name)
   return route.fulfill({path:file})
  })
  await page.goto('https://test.invalid/')
  const interrupted=await page.evaluate(async()=>{
   const {demoProject}=await import('/demo-media.js')
   const attempts=[]
   for(const kind of ['model','image','video']){
    const controller=new AbortController()
    if(kind==='model')controller.abort()
    else setTimeout(()=>controller.abort(),30)
    const started=performance.now()
    try{await demoProject(kind,true,controller.signal);throw Error('Cancellation ignored')}
    catch(e){if(e.name!=='AbortError')throw e}
    attempts.push({kind,ms:Math.round(performance.now()-started)})
   }
   return attempts
  })
  console.log('Cancelled',interrupted)
  for(const kind of ['image','video','model','webp','fallback']){
   const result=await page.evaluate(async sample=>{
    const {demoProject}=await import('/demo-media.js?case='+sample)
    const kind=['webp','fallback'].includes(sample)?'video':sample
    if(sample==='webp')window.VideoEncoder=undefined
    if(sample==='fallback')HTMLVideoElement.prototype.canPlayType=()=>''
    const start=performance.now()
    const {files,title,live}=await demoProject(kind,sample!=='fallback')
    const ms=Math.round(performance.now()-start)
    for(const f of files){
     if(!f.size||f.size!==f.file.size||f.modified!==f.file.lastModified||!(f.file instanceof File))throw Error('Missing media')
     if(f.kind==='image'){
      const bitmap=await createImageBitmap(f.file)
      if(bitmap.width!==(kind==='image'?1500:960)||bitmap.height!==(kind==='image'?1000:600))throw Error('Image size')
      bitmap.close()
     }
    }
    if(files[0].kind!==(sample==='fallback'?'image':kind))throw Error('Incorrect media category')
    const {file}=files[0],canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d')
    const out={sample,title,ms,count:files.length,size:file.size}
    if(sample!=='fallback'){
     const started=performance.now()
     const again=await demoProject(kind,true)
     out.reopenMs=Math.round(performance.now()-started)
     if(again.files===files||again.files[0]===files[0]||again.files[0].file.lastModified!==file.lastModified)throw Error('Reopen failed')
     const stop=new AbortController()
     stop.abort()
     try{await demoProject(kind,true,stop.signal);throw Error('Cached abort ignored')}
     catch(e){if(e.name!=='AbortError')throw e}
    }
    if(files[0].kind==='video'){
     const video=document.createElement('video')
     video.muted=true
     video.src=URL.createObjectURL(file)
     const waitFor=event=>new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('WebM timeout')),5000)
      video.onerror=()=>fail(Error(file.name+' '+file.type+' '+video.error.message))
      video[event]=()=>{clearTimeout(timer);ok()}
     })
     await waitFor('onloadeddata')
     if(!live||live.final!==files[0].path||live.frames!==3*live.fps)throw Error('Video timeline')
     if(sample==='webp'&&live.fps!==12)throw Error('Fallback timing')
     if(video.videoWidth!==(live.fps===24?960:640))throw Error('Video resolution')
     out.frames=live.frames
     out.duration=video.duration
     // Every still matches its decoded second. Halfway between those
     // seconds the movie must have moved beyond all three stills.
     const thumb=src=>{
      ctx.clearRect(0,0,128,80)
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(src,0,0,128,80)
      return ctx.getImageData(0,0,128,80).data
     }
     const diff=(a,b)=>a.reduce((s,v,i)=>s+Math.abs(v-b[i]),0)/a.length
     const stills=[]
     for(const f of files.slice(1)){
      if(f.seconds!==stills.length||f.frame!==f.seconds*live.fps)throw Error('Still timestamp')
      const img=await createImageBitmap(f.file)
      stills.push(thumb(img));img.close()
     }
     out.distances=[]
     for(const second of [0,1,2,.5,1.5,2.5]){
      const ready=waitFor('onseeked')
      video.currentTime=second+.005
      await ready
      const frame=thumb(video),errors=stills.map(still=>diff(still,frame))
      const closest=Math.min(...errors)
      out.distances.push(errors.map(d=>d.toFixed(2)))
      if(Number.isInteger(second)){
       if(closest!==errors[second])throw Error('Wrong source frame at '+second+'s: '+errors)
      }else if(closest<6)throw Error('Still frame in place of animation at '+second+'s: '+errors)
     }
     ctx.drawImage(video,0,0,800,500)
     URL.revokeObjectURL(video.src)
    }else if(kind==='model'){
     const {geometry}=await import('/review-geometry.js')
     const {cloud}=await import('/review-cloud.js')
     const data=await geometry(file,14000)
     out.parts=Object.keys(data.parts).length
     out.points=data.points.length
     cloud(canvas,data)
     await new Promise(ok=>setTimeout(ok,250))
    }else{
     const img=await createImageBitmap(file)
     ctx.drawImage(img,0,0,800,530);img.close()
    }
    return out
   },kind)
   console.log(result)
   if(kind==='image'||kind==='fallback')assert.equal(result.count,3)
   if(kind==='video'||kind==='webp'){assert.equal(result.count,4);assert.equal(result.duration,3)}
   if(kind==='model'){assert.equal(result.parts,3);assert.equal(result.points,14000)}
   if(process.env.DEMO_TEMP)await page.screenshot({path:path.join(process.env.DEMO_TEMP,kind+'.png')})
  }
 }finally{await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1})
