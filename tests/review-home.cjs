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
  const {reviewHome}=await import('/js/review-home.js')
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
  const folder=dir('Roccia MCP',dir('Roccia Vision',dir('projects',
   dir('a',file('take.mp4',true)),dir('b',file('main.mp4'),dir('images',file('x.jpg'))),
   dir('c',file('body.rvp',true))
  )))
  const el=document.querySelector('main')
  function redraw(){
   const list=[{p:'progetti/audio'},...controller.start().projects]
   el.innerHTML=controller.bar(list)
   controller.bind(list)
   controller.onfilter=()=>{
    const visible=list.filter(controller.accepts)
    window.summary={shown:visible.map(p=>p.p),count:controller.count(visible.length,list.length,false),
     search:controller.count(1,list.length,true)}
   }
   controller.onfilter()
  }
  const controller=window.controller=reviewHome({el,api:()=>({reviewDirectory:folder}),redraw,active:()=>true})
  redraw()
 })
 const image=page.locator('[data-category=image]')
 await page.waitForFunction(()=>window.summary.shown.length===2)
 assert.equal(await page.evaluate(()=>window.controller.loading()),true)
 assert.match(await page.locator('[data-category=model]').textContent(),/…/)
 await image.click()
 await page.evaluate(()=>window.finish())
 await page.waitForFunction(()=>!window.controller.loading())
 const count=lang==='it'?'1 di 4':'1 of 4'
 assert.deepEqual(await page.evaluate(()=>window.summary),{shown:['vision/b'],count,search:count})
 assert.equal(await image.getAttribute('aria-pressed'),'true')
 assert.match(await page.locator('[data-category=all]').textContent(),/4/)
 assert.match(await page.locator('[data-category=video]').textContent(),/2/)
 assert.match(await page.locator('[data-category=model]').textContent(),/1/)
 assert.match(await page.locator('[data-vision-status]').textContent(),/unici|Unique/)
 await page.evaluate(()=>window.controller.stop())
 assert.deepEqual(errors,[])
 await page.close()
}
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{for(const lang of ['it','en'])await test(browser,lang)}
 finally{await browser.close()}
 console.log('Progressive Vision library, overlapping filters, search counts and selection OK')
})().catch(err=>{console.error(err);process.exitCode=1})
