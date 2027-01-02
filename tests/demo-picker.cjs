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
  if(u.pathname.endsWith('.mp4')){
   const fs=require('node:fs'),size=fs.statSync(file).size
   const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'')
   if(range){
    const from=Number(range[1]),to=Math.min(Number(range[2]||size-1),size-1,from+2097151)
    if(from>to)return route.fulfill({status:416,headers:{'Content-Range':'bytes */'+size}})
    const data=Buffer.alloc(to-from+1),fd=fs.openSync(file,'r')
    try{assert.equal(fs.readSync(fd,data,0,data.length,from),data.length)}finally{fs.closeSync(fd)}
    return route.fulfill({status:206,contentType:'video/mp4',body:data,
     headers:{'Accept-Ranges':'bytes','Content-Range':'bytes '+from+'-'+to+'/'+size}})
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
    const media=type=>page.locator('[data-r=view] '+type).waitFor()
    const copy=async pattern=>{
     await click('[data-guide=copy]')
     assert.match(await page.evaluate(()=>window.copied),pattern)
    }
    await media('canvas')
    assert.deepEqual(await guide.locator('nav button').evaluateAll(nodes=>nodes.map(n=>n.dataset.guide)),['model','render','film'])
    await copy(/smeraldi|emeralds/)
    await page.waitForTimeout(380);await shot('opening')
    await click('[data-guide=render]');await media('img')
    assert.equal(await guide.locator('[data-guide=study]').count(),4)
    for(const n of [0,1,2,3]){
     await guide.locator('[data-guide=study]').nth(n).click()
     await page.waitForFunction(i=>document.querySelectorAll('[data-guide=study]')[i]?.getAttribute('aria-pressed')==='true',n)
    }
    await click('[data-guide=compare]');await media('video')
    await page.locator('[data-r=time]').filter({hasText:'#430'}).waitFor()
    await guide.locator('[data-guide=cut]').first().waitFor()
    assert.match(await page.locator('video').first().evaluate(v=>v.currentSrc),/re01[.]mp4[?]v=09$/)
    await shot('video')
    assert.equal(await page.locator('.rv-reader :is([data-r=trash],[data-r=folder],[data-r=details],[data-r=follow],[data-r=browse],[data-r=files],[data-guide=next]):visible').count(),0)
    assert.equal(await page.locator('[data-sample]').count(),2)
    await copy(/orbita|orbit/)
    const film=page.locator('.rv-media video')
    assert.equal(await film.evaluate(v=>v.videoHeight),1920)
    assert.equal(await film.evaluate(v=>v.duration),138)
    for(const [i,n] of [[2,591],[3,1896]]){
     await guide.locator('[data-guide=cut]').nth(i).click()
     await page.locator('[data-r=time]').filter({hasText:'#'+n}).waitFor()
     assert.equal(await film.evaluate(v=>v.paused),true)
     assert.equal(await guide.locator('[data-guide=cut]').nth(i).getAttribute('aria-pressed'),'true')
    }
    await shot('feedback')
    await click('[data-guide=before]')
    await guide.locator('[data-guide=after]').waitFor()
    assert(Math.abs(await film.evaluate(v=>v.currentTime)-3.2)<.04)
    await click('[data-guide=after]')
    await page.locator('[data-r=time]').filter({hasText:'#1896'}).waitFor()

    await click('[data-guide=model]');await media('canvas')
    await copy(/smeraldi|emeralds/)
    await guide.locator('[data-guide=angle]').last().click()
    await page.waitForTimeout(360);await shot('model')
    await click('[data-guide=render]');await media('img')
    await copy(/macro|close-up/);await shot('macro')
    await click('[data-guide=film]');await media('video')
    await page.locator('[data-r=time]').filter({hasText:'#1896'}).waitFor()
    assert.equal(await film.evaluate(v=>v.paused),true)
    await click('[data-r=exit]')
   }
   await page.waitForSelector('.rc-options')
  }
  if(lang==='it'){
   // The detail and film should still work if the model cannot be decoded.
   await page.setViewportSize({width:1024,height:600})
   await page.route('**/demo/re01.rvp*',route=>route.fulfill({body:'broken',contentType:'application/octet-stream'}))
   await click('[data-sample=vision]')
   await page.locator('[data-guide=film]').waitFor()
   assert.equal(await page.locator('[data-guide=model]').count(),0)
   await click('[data-guide=render]')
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
