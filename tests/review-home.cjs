// Set SHOWCASE_ROOT to the built portal. No filesystem grant, private work or network.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
async function test(browser,lang){
 const page=await browser.newPage()
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('**/*',route=>{
  const u=new URL(route.request().url())
  if(u.origin!=='https://studio.test')return route.abort()
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'})
  const file=path.resolve(root,'.'+u.pathname)
  if(!file.startsWith(root+path.sep))return route.abort()
  return route.fulfill({path:file})
 })
 await page.goto('https://studio.test/?lang='+lang)
 await page.evaluate(async()=>{
  const {reviewHome,stamp}=await import('/js/review-home.js')
  const signature=(title,description)=>stamp({files:[{path:'master.mp4',title,description}]})
  window.metadataChanges=new Set([signature('A','one'),signature('B','one'),signature('B','two')]).size
  const missing=()=>{throw new DOMException('Missing','NotFoundError')}
  const pending=new Promise(resolve=>{window.finish=resolve})
  const file=(name,delayed=false)=>({name,kind:'file',getFile:async()=>{
   if(delayed)await pending
   return {size:42,lastModified:100}
  }})
  const dir=(name,...children)=>({name,kind:'directory',
   queryPermission:async({mode})=>mode==='read'?'granted':'denied',
   getDirectoryHandle:async n=>children.find(c=>c.kind==='directory'&&c.name===n)||missing(),
   getFileHandle:async n=>children.find(c=>c.kind==='file'&&c.name===n)||missing(),
   async *entries(){for(const h of children)yield [h.name,h]}
  })
  const timing=name=>({kind:'file',name,getFile:async()=>new File([JSON.stringify({schema:'roccia.timing/1',name,
   source:{by:'Roccia Music',project:'audio',version:'v2',arrangementSha256:'a'.repeat(64)}})],name)})
  const receipt=new File([JSON.stringify({schema:'roccia.preview/1',kind:'model',phase:'render',frames:100,frame:35,fps:30,size:42})],'vision-live.json')
  const folder=dir('Roccia MCP',dir('Roccia Vision',dir('projects',
   dir('a',file('take.mp4',true),dir('assets',timing('audio-v2-aaaaaaaaaaaa.timing.json'),timing('song-v2-aaaaaaaaaaaa.timing.json'))),
   dir('b',file('main.mp4'),dir('images',file('x.jpg'))),
   dir('c',file('body.rvp',true),file('old.mp4'),dir('studio',file('vision-live.jpg'),{kind:'file',name:receipt.name,getFile:async()=>receipt})),
   dir('d',file('quick.mp4'))
  )))
  const api=window.api={reviewDirectory:folder}
  window.empty=dir('Roccia Vision',dir('projects'),file('visions.js'))
  window.list=true
  const el=document.querySelector('main')
  window.redraw=function redraw(){
   if(!window.list)throw Error('Repainted Audio over a version in progress')
   const list=[...(api.visionOnly?[]:[{p:'progetti/audio'}]),...controller.start().projects]
   el.innerHTML=controller.bar(list)
   controller.bind(list)
   controller.onfilter=()=>{
    const visible=list.filter(controller.accepts)
    window.summary={shown:visible.map(p=>p.p),count:controller.count(visible.length,list.length,false),
     search:controller.count(1,list.length,true)}
   }
   controller.onfilter()
  }
  const controller=window.controller=reviewHome({el,api:()=>api,redraw,active:()=>window.list})
  redraw()
 })
 const vision=page.locator('[data-category=vision]')
 assert.equal(await page.evaluate(()=>window.metadataChanges),3)
 // Two quick readers finish before the next progress interval. Both rows
 // should appear without waiting for the two blocked readers to finish.
 await page.waitForFunction(()=>window.summary.shown.length===3)
 assert.match(await page.locator('[data-vision-status]').textContent(),/2 \/ 4/)
 assert.equal(await page.evaluate(()=>window.controller.loading()),true)
 assert.deepEqual(await page.locator('[data-category]').evaluateAll(nodes=>nodes.map(b=>b.dataset.category)),['all','audio','vision'])
 assert.match(await vision.textContent(),/2/)
 await vision.click()
 // The demo opens while the scan is in flight. Its close must publish the
 // pending results even when the next scan would be identical.
 await page.evaluate(()=>{window.list=false;window.finish()})
 await page.waitForFunction(()=>!window.controller.loading())
 await page.evaluate(()=>{window.list=true;controller.resume()})
 const count=lang==='it'?'4 di 5':'4 of 5'
 const search=lang==='it'?'1 di 5':'1 of 5'
 assert.deepEqual(await page.evaluate(()=>window.summary),{shown:['vision/c','vision/a','vision/b','vision/d'],count,search})
 assert.equal(await page.evaluate(()=>controller.start().projects[0].visual.kind),'model')
 assert.equal(await vision.getAttribute('aria-pressed'),'true')
 assert.match(await page.locator('[data-category=all]').textContent(),/5/)
 assert.match(await page.locator('[data-category=audio]').textContent(),/1/)
 assert.match(await vision.textContent(),/4/)
 assert.equal(await page.locator('[data-vision-bin],[data-depot]').count(),2)
 const mixed=await page.evaluate(()=>controller.start().projects.find(p=>p.p==='vision/b').genere)
 assert.equal(mixed,lang==='it'?'Video + Immagini':'Video + Images')
 await page.locator('[data-category=audio]').click()
 assert.deepEqual(await page.evaluate(()=>summary.shown),['progetti/audio'])
 await page.evaluate(()=>{
  // Versions opened before the next library scan has finished.
  controller.stop()
  redraw()
  window.list=false
  const el=document.querySelector('main')
  el.innerHTML='<header><input value="Title"></header>'
  controller.bindRelated(el.querySelector('header'),'progetti/audio')
  el.querySelector('input').focus()
  const menu=document.createElement('dialog')
  menu.className='rv-pop'
  document.body.append(menu)
  menu.showModal()
 })
 await page.waitForFunction(()=>!window.controller.loading())
 assert.equal(await page.locator('[data-visual-link]').count(),0)
 await page.keyboard.press('Escape')
 await page.waitForSelector('[data-visual-link]')
 assert.equal(await page.locator('[data-visual-link]').count(),1)
 assert.match(await page.locator('[data-visual-link]').textContent(),/a · v2 · (Mappa|Timing map)/)
 assert.equal(await page.evaluate(()=>document.activeElement.value),'Title')
 await page.evaluate(()=>{
  window.list=true
  api.visionOnly=true
  api.reviewDirectory=window.empty
  redraw()
 })
 await page.waitForFunction(()=>!window.controller.loading())
 assert.equal(await page.locator('[data-category=audio]').count(),0)
 assert.equal(await vision.isDisabled(),true)
 assert.equal(await page.locator('[data-visual-link]').count(),0)
 assert.match(await page.locator('[data-vision-status]').textContent(),/Nessun progetto|No projects/)
 await page.evaluate(()=>{api.reviewDirectory=null;redraw()})
 assert.match(await page.locator('[data-vision-status]').textContent(),/Accesso scaduto|Access expired/)
 await page.evaluate(()=>window.controller.stop())
 assert.deepEqual(errors,[])
 await page.close()
}
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{for(const lang of ['it','en'])await test(browser,lang)}
 finally{await browser.close()}
 console.log('Progressive Vision library, filters, counts, Audio links, empty folders and lost permission OK')
})().catch(err=>{console.error(err);process.exitCode=1})
