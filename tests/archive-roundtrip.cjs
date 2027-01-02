// Fresh Chromium OPFS, no access to the user's files.
const {chromium}=require('playwright')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
;(async()=>{
 const b=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{
  const page=await b.newPage()
  await page.route('**/*',route=>{
   const u=new URL(route.request().url()),file=path.resolve(root,'.'+u.pathname)
   if(u.origin!=='https://studio.test'||(file!==root&&!file.startsWith(root+path.sep)))return route.abort()
   if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<html lang="it"></html>'})
   return route.fulfill({path:file})
  })
  await page.goto('https://studio.test/')
  await page.evaluate(async()=>{
   const assert=(ok,what)=>{if(!ok)throw Error(what)}
   const {scan}=await import('/js/review-index.js')
   const {openBin,output}=await import('/js/vision-bin.js')
   const {attach,library}=await import('/js/archive-store.js')
   const dir=(h,n)=>h.getDirectoryHandle(n,{create:true})
   const write=async(h,n,data)=>{
    const f=await h.getFileHandle(n,{create:true})
    const w=await f.createWritable();await w.write(data);await w.close()
   }
   const folder=await navigator.storage.getDirectory(),v=await dir(folder,'Roccia Vision')
   const p=await dir(await dir(v,'projects'),'mask'),film=await dir(p,'film07')
   const proof=await dir(film,'.prove')
   await write(proof,'study.jpg','a preview')
   await write(film,'build.mjs','revision one')
   await write(await dir(await dir(p,'.ritirati'),'images'),'old.png','older')
   await write(await dir(p,'assets'),'input.jpg','original')
   await write(await dir(p,'.hidden'),'hidden.jpg','private')
   for(const name of ['assets/input.jpg','../.prove/a.png','assets/.prove/test.png','film07/.prove/setup.mjs','images/live.jpg','sources/file.png'])
    assert(!output(name),'protected '+name)
   const [project]=await scan(v)
   assert(project.files.filter(f=>f.kind==='image').length===3,'scan')
   attach(folder)
   const wait=async ready=>{
    for(let i=0;i<100;i++){if(ready())return;await new Promise(r=>setTimeout(r,60))}
    throw Error('timeout '+library()?.message+' '+document.body.innerText)
   }
   await wait(()=>library().rows.length===1)
   const old=library().rows[0]
   assert(old.assets.length===3&&old.files.length===1,'linked media')
   await write(film,'build.mjs','revision two, changed')
   library().refresh()
   await wait(()=>library().rows.length===2)
   assert(new TextDecoder().decode(await library().read(old.files[0]))==='revision one','history')
   window.confirm=()=>true
   for(const restore of [false,true]){
    let complete=false
    await openBin(v,restore?null:project,success=>{complete=success})
    const choices=[...document.querySelectorAll('.rv-bin section label')]
    assert(choices.length===(restore?1:2),'eligible images')
    choices.find(n=>n.textContent.includes('study.jpg')).querySelector('input').click()
    document.querySelector('.rv-bin footer button:last-child').click()
    await wait(()=>complete)
    if(!restore)assert(!(await Array.fromAsync(proof.keys())).length,'source removed')
   }
   assert(await (await (await proof.getFileHandle('study.jpg')).getFile()).text()==='a preview','restore bytes')
   attach(null)
  })
  console.log('Hidden studies, source protection, version history and trash round trip passed')
 }finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
