// Run with SHOWCASE_ROOT pointing to the built portal. No real user folders.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
const origin='https://studio.test'

async function check(browser){
 const page=await browser.newPage({viewport:{width:1366,height:840},reducedMotion:'reduce'})
 const issues=[]
 page.on('pageerror',e=>issues.push(e.message))
 page.setDefaultTimeout(12000)

 // Pause requests instead of betting on how long an import takes. The picker
 // may be preloaded in the head, before the user ever presses Demo.
 const gates=new Map()
 function hold(name){
  const key='/js/'+name+'.js'
  let resume
  gates.set(key,new Promise(resolve=>{resume=resolve}))
  return async(fail=false)=>{
   const done=page.waitForEvent(fail?'requestfailed':'requestfinished',{
    predicate:r=>new URL(r.url()).pathname===key
   })
   gates.delete(key)
   resume(fail)
   await done
  }
 }
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url())
  const file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname))
  if(u.origin!==origin||!file.startsWith(root+path.sep))return route.abort()
  const gate=gates.get(u.pathname)
  if(gate&&await gate)return route.abort()
  return route.fulfill({path:file})
 })
 const paint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
 const press=key=>page.keyboard.press(key)
 const demo=page.locator('#avvio [data-az=demo]')
 const picker=page.locator('.rc-picker[open]')
 const selected=async kind=>{
  await picker.locator('[data-sample='+kind+'].rc-active:focus').waitFor()
  assert.equal(await picker.locator('.rc-active').count(),1)
 }
 const resize=async(width,height)=>{
  await page.setViewportSize({width,height})
  await paint()
  assert.ok(await picker.isVisible(),'An open demo menu must remain visible after resizing')
  assert.equal(await page.locator('body.showcase').count(),0)
 }
 const gone=async()=>{
  await page.locator('.rc-picker,.studio-demo-host,.rv-reader').waitFor({state:'detached'})
  assert.ok(await demo.evaluate(el=>el===document.activeElement))
 }

 const failApp=hold('app')
 const requested=page.waitForRequest(r=>new URL(r.url()).pathname==='/js/app.js')
 await page.goto(origin+'/?lang=it',{waitUntil:'domcontentloaded'})
 await requested
 await page.locator('.rc-start[role=status]').filter({hasText:'Roccia MCP'}).waitFor()
 assert.equal(await demo.isVisible(),false)
 await failApp(true)
 const retry=page.locator('.rc-start.rc-failed').getByRole('link',{name:/ricarica/i})
 await retry.waitFor()

 const releasePicker=hold('demo-picker')
 await retry.click()
 await demo.waitFor()
 assert.equal(await page.locator('.rc-start').count(),0)
 await demo.click()
 await page.locator('#avvio [data-az=demo][aria-busy=true]').waitFor()
 await press('Escape')
 assert.equal(await demo.getAttribute('aria-busy'),null)
 await releasePicker()
 await paint()
 await gone()

 // A cancelled import may still be in flight when the user tries again.
 const releaseRetry=hold('demo-picker')
 await page.reload({waitUntil:'domcontentloaded'})
 await demo.click()
 await press('Escape')
 await demo.click()
 assert.equal(await demo.getAttribute('aria-busy'),'true','Retry was ignored while the first import was pending')
 await releaseRetry()
 await selected('audio')
 assert.equal(await picker.count(),1)
 await press('Escape')
 await gone()

 await demo.focus()
 await press('Enter')
 await page.getByRole('dialog',{name:/scegli una demo/i}).waitFor()
 assert.equal(await picker.getByRole('button').count(),3)
 await selected('audio')
 for(const [key,kind] of [['ArrowUp','vision'],['ArrowDown','audio'],['End','vision'],['Home','audio']]){
  await press(key)
  await selected(kind)
 }
 await resize(980,540)
 await resize(1200,540)
 const releaseMedia=hold('demo-media')
 const vision=picker.locator('[data-sample=vision]')
 await vision.hover()
 await selected('vision')
 await press('Enter')
 await vision.getByRole('status').filter({hasText:/preparazione/i}).waitFor()
 assert.equal(await vision.getAttribute('aria-busy'),'true')
 assert.equal(await page.locator('.studio-demo-host').count(),0)
 await press('Escape')
 await gone()
 await releaseMedia()
 await paint()
 await gone()

 await demo.click()
 await selected('audio')
 await press('Enter')
 const frame=page.frameLocator('.studio-demo-frame')
 await frame.locator('.dt-panel').waitFor()
 assert.ok(await page.locator('.studio-demo-frame').getAttribute('title'))
 await resize(780,600)
 await press('Escape')
 await page.locator('.studio-demo-host').waitFor({state:'detached'})
 await paint()
 await selected('audio')
 await press('Escape')
 await page.locator('.rc-picker').waitFor({state:'detached'})
 await page.locator('body.showcase #presentazione').waitFor()
 await page.setViewportSize({width:1366,height:840})
 await demo.waitFor()
 await demo.click()
 await picker.getByRole('button',{name:/chiudi/i}).click()
 await gone()
 assert.deepEqual(issues,[])
}

;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{await check(browser)}finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
