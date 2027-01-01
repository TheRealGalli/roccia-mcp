const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
async function check(browser,lang,width,height){
 const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'})
 const issues=[]
 page.on('pageerror',e=>issues.push(e.message))
 page.setDefaultTimeout(18000)
 await page.route('**/*',route=>{
  const u=new URL(route.request().url()),file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname))
  if(u.origin!=='https://studio.test'||!file.startsWith(root+path.sep))return route.abort()
  if(u.pathname==='/demo/batteria.mp4'){
   const data=require('node:fs').readFileSync(file)
   const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'')
   if(range){
    const from=Number(range[1]),to=Math.min(Number(range[2]||data.length-1),data.length-1)
    return route.fulfill({status:206,contentType:'video/mp4',body:data.subarray(from,to+1),
     headers:{'Accept-Ranges':'bytes','Content-Range':'bytes '+from+'-'+to+'/'+data.length}})
   }
  }
  return route.fulfill({path:file})
 })
 await page.addInitScript(()=>{
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
  window.showDirectoryPicker=()=>{throw Error('Demo attempted to open a real folder')}
 })
 await page.goto('https://studio.test/?lang='+lang)
 const click=selector=>page.locator(selector).click()
 const shot=async label=>{if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,lang+'-'+label+'.png')})}
 try{
  await click('#avvio [data-az=demo]')
  await page.waitForSelector('.rc-picker[open]')
  await page.evaluate(()=>document.fonts.ready)
  await shot('menu')
  for(const sample of ['vision','audio']){
   console.log(lang,sample)
   await click('[data-sample='+sample+']')
   if(sample==='audio'){
    const frame=page.frameLocator('.studio-demo-frame')
    await frame.locator('.dt-panel').waitFor()
    for(let i=1;i<=26;i++){
     await frame.locator('.dt-index').getByText(String(i).padStart(2,'0')+' / 26').waitFor()
     await frame.locator('[data-tour=next]').click()
    }
    await page.locator('.studio-demo-frame').waitFor({state:'detached'})
   }else{
    const guide=page.locator('[data-r=guide]')
    const advance=()=>click('[data-guide=next]')
    const step=i=>guide.locator('span').filter({hasText:String(i).padStart(2,'0')+' / 11'}).waitFor()
    const media=type=>page.locator('[data-r=view] '+type).waitFor()
    const rows=page.locator('[data-r=files] [data-path]')
    const copy=async pattern=>{
     await click('[data-guide=copy]')
     assert.match(await page.evaluate(()=>window.copied),pattern)
    }
    await step(1)
    await media('video')
    await shot('video')
    assert.equal(await rows.count(),6)
    assert.equal(await page.locator('.rv-reader :is([data-r=trash],[data-r=folder],[data-r=details],[data-r=follow]):visible').count(),0)
    assert.equal(await page.locator('[data-sample]').count(),2)
    await copy(/batteria|drum kit/)
    await click('[data-guide=skip]')
    await click('[data-guide=resume]')
    const film=page.locator('.rv-media video')
    assert.equal(await film.evaluate(v=>v.videoHeight),1920)
    for(const n of [75,150,225]){
     await advance()
     await page.locator('[data-r=time]').filter({hasText:'#'+n}).waitFor()
     assert.equal(await film.evaluate(v=>v.paused),true)
    }
    await shot('feedback')
    await advance();await step(5);await media('canvas')
    await copy(/bracciale|bracelet/)
    await page.waitForTimeout(360);await shot('model')
    await click('[data-guide=back]');await step(4);await media('video')
    await page.locator('[data-r=time]').filter({hasText:'#225'}).waitFor()
    await advance();await step(5);await advance();await step(6)
    await advance();await step(7);await media('img');await shot('macro')
    await advance();await step(8)
    await click('[data-r=next]');await step(9)
    await advance();await step(10)
    await advance();await step(11)
    await copy(/fiore|flower/);await shot('image')
    await advance();await click('[data-guide=resume]');await step(1)
    await rows.nth(1).click();await step(5);await media('canvas')
    await rows.nth(4).click();await step(9);await media('img')
    await click('[data-r=exit]')
   }
   await page.waitForSelector('.rc-options')
  }
  if(lang==='it'){
   // An unreadable sample must not trap the guide or strand the Next button.
   await page.setViewportSize({width:1024,height:600})
   await page.route('**/demo/faglia.rvp*',route=>route.fulfill({body:'broken',contentType:'application/octet-stream'}))
   await click('[data-sample=vision]')
   const choose=step=>page.locator('[data-r=guide] span').filter({hasText:step}).waitFor()
   await choose('01 / 11')
   await page.locator('[data-r=files] [data-path]').nth(1).click()
   await choose('01 / 09')
   for(let i=0;i<4;i++)await click('[data-guide=next]')
   await choose('05 / 09')
   await page.locator('.rv-media img').waitFor()
   await shot('recovery')
   await page.keyboard.press('Escape')
   await page.locator('.rv-reader').waitFor({state:'detached'})
  }
  await click('.rc-close')
  assert.deepEqual(issues,[])
 }catch(e){await shot('failed'); console.error(issues,await page.locator('dialog[open]').allInnerTexts());throw e}
 finally{await page.close()}
}
;(async()=>{
 const b=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{await check(b,'it',1400,850);await check(b,'en',1050,685)}finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
