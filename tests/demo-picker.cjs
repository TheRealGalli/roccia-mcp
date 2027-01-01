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
 await page.goto('https://studio.test/?lang='+lang)
 const click=selector=>page.locator(selector).click()
 const shot=async label=>{if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,lang+'-'+label+'.png')})}
 try{
  await click('#avvio [data-az=demo]')
  await page.waitForSelector('.rc-picker[open]')
  await page.evaluate(()=>document.fonts.ready)
  await shot('menu')
  for(const sample of ['image','video','model','engine','audio']){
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
   }else if(sample==='engine'){
    await page.waitForSelector('.r4-stage canvas')
    await click('[data-index="1"]')
    await click('[data-spread]')
    await shot('engine')
    await click('[data-graph]')
    await page.locator('.r4-report input').press('Home')
    await shot('graph')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.r4-report',{state:'detached'})
    assert.equal(await page.locator('[data-degree]').innerText(),'0°')
    await click('.rc-close')
   }else{
    const media={image:'img',video:'video',model:'canvas'}[sample]
    await page.waitForSelector('[data-r=view] '+media)
    await page.waitForTimeout(300)
    await shot(sample)
    assert.equal(await page.locator('.rv-reader :is([data-r=trash],[data-r=folder],[data-r=details]):visible').count(),0)
    const guide=page.locator('[data-r=guide]')
    const advance=()=>click('[data-guide=next]')
    const shows=pattern=>guide.locator('h3').filter({hasText:pattern}).waitFor()
    await click('[data-guide=skip]')
    await click('[data-guide=resume]')
    if(sample==='image'){
     await click('[data-r=next]')
     await page.locator('[data-r=position]').filter({hasText:/2\s*\/\s*3/}).waitFor()
     await shows(/Ghiaccio|Ice/)
     await advance()
     await shows(/Coral/)
     await advance()
     await shows(/Varia|Change/)
    }else if(sample==='model'){
     await shows(/Faglia/)
     await advance()
     await advance()
     await shows(/render/)
     await page.locator('.rv-media img').waitFor()
     await shot('macro')
     await advance()
     await shows(/vista|view/)
     await page.locator('[data-r=view] canvas').waitFor()
    }else if(sample==='video'){
     const film=page.locator('.rv-media video')
     assert.equal(await film.evaluate(v=>v.videoHeight),1920)
     for (const n of [75,150,225,300]){
      await advance()
      await page.locator('[data-r=time]').filter({hasText:'#'+n}).waitFor()
      assert.equal(await film.evaluate(v=>v.paused),true)
      if(n===150)await shot('hit')
     }
    }
    await guide.locator('[data-guide=copy]').waitFor()
    await advance()
    await click('[data-guide=resume]')
    await guide.locator('span').filter({hasText:'01 /'}).waitFor()
    await click('[data-r=exit]')
   }
   await page.waitForSelector('.rc-options')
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
