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
   return route.fulfill({path:path.join(root,name)})
  })
  await page.goto('https://test.invalid/')
  for(const kind of ['image','video','model','fallback']){
   const result=await page.evaluate(async sample=>{
    const {demoProject}=await import('/demo-media.js')
    const kind=sample==='fallback'?'video':sample
    if(sample==='fallback')window.VideoEncoder=undefined
    const start=performance.now()
    const {files,title}=await demoProject(kind,sample!=='fallback')
    const ms=Math.round(performance.now()-start)
    for(const f of files){
     if(!f.size||f.size!==f.file.size||f.modified!==f.file.lastModified||!(f.file instanceof File))throw Error('Missing media')
     if(f.kind==='image'){
      const bitmap=await createImageBitmap(f.file)
      if(bitmap.width<900)throw Error('Image size')
      bitmap.close()
     }
    }
    if(files[0].kind!==(sample==='fallback'?'image':sample))throw Error('Incorrect media category')
    const {file}=files[0],canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d')
    const out={sample,title,ms,count:files.length,size:file.size}
    if(sample==='video'){
     const video=document.createElement('video')
     video.muted=true
     video.src=URL.createObjectURL(file)
     await new Promise((ok,fail)=>{
      video.onerror=()=>fail(Error(file.name+' '+file.type+' '+video.error.message))
      video.onloadeddata=()=>{video.currentTime=1.6}
      video.onseeked=ok
      setTimeout(()=>fail(Error('WebM timeout')),5000)
     })
     out.duration=video.duration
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
   if(kind==='video'){assert.equal(result.count,4);assert.equal(result.duration,3)}
   if(kind==='model'){assert.equal(result.parts,3);assert.equal(result.points,14000)}
   if(process.env.DEMO_TEMP)await page.screenshot({path:path.join(process.env.DEMO_TEMP,kind+'.png')})
  }
 }finally{await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1})
