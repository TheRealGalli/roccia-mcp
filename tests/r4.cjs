const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.env.SHOWCASE_ROOT)
async function check(browser,lang,width,height){
 const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'})
 const issues=[]
 page.on('pageerror',e=>issues.push(e.message))
 page.setDefaultTimeout(30000)
 await page.route('**/*',route=>{
  const u=new URL(route.request().url()),file=path.resolve(root,'.'+(u.pathname==='/'?'/index.html':u.pathname))
  if(u.origin!=='https://studio.test'||!file.startsWith(root+path.sep))return route.abort()
  return route.fulfill({path:file})
 })
 await page.goto('https://studio.test/?lang='+lang,{waitUntil:'domcontentloaded'})
 const click=selector=>page.locator(selector).click()
 const degree=page.locator('.r4-engine [data-degree]')
 const graph=page.locator('.r4-report')
 const sample=graph.locator('input')
 const engine='[data-sample=engine]'
 const canvas=page.locator('.r4-stage canvas')
 const ready=()=>page.waitForFunction(()=>document.querySelector('.r4-stage canvas')?.width>300)
 try{
  await click('#avvio [data-az=demo]')
  await click(engine)
  await ready()
  await page.evaluate(()=>document.fonts.ready)
  assert.equal(await degree.textContent(),'412°')
  const tour=action=>click('.r4-engine [data-tour='+action+']')
  const guide=page.locator('.r4-engine [data-tour=position]')
  await tour('skip')
  assert.equal(await guide.isVisible(),false)
  await tour('start')
  const poses=[412,180,65,90,90,270,450,630,360,180]
  for(let i=0;i<poses.length;i++){
    assert.equal(await guide.textContent(),String(i+1).padStart(2,'0')+' / 10')
    assert.equal(await degree.textContent(),poses[i]+'°')
    assert.equal(await page.locator('[data-shell]').getAttribute('aria-pressed'),String(i===1))
    assert.equal(await page.locator('[data-spread]').getAttribute('aria-pressed'),String(i===2))
    if(process.env.QA_DIR)await page.screenshot({path:path.join(process.env.QA_DIR,lang+'-r4-'+(i+1)+'.png')})
    await tour('next')
  }
  assert.equal(await guide.isVisible(),false)
  await click('[data-graph]')
  await graph.locator('svg polyline').waitFor({state:'attached'})
  for(const [index,peak] of [[2,90],[3,630]]){
    await graph.locator('select').selectOption({index})
    const points=await graph.locator('polyline').evaluate(el=>Array.from(el.points,p=>p.y))
    assert.equal(points.length,721)
    assert.equal(points.indexOf(Math.min(...points)),peak)
    const closed=Math.max(...points)
    assert(points.every((y,i)=>(y<closed)===(Math.abs(i-peak)<90)))
  }
  await page.keyboard.press('Escape')
  await graph.waitFor({state:'detached'})
  const number=async selector=>Number.parseFloat((await page.locator(selector).textContent()).replace(',','.'))
  for(const [w,h] of [[width,height],[1440,820],[1600,540],[1024,600]]){
   await page.setViewportSize({width:w,height:h})
   for(let i=0;i<4;i++){
    await click('.r4-track [data-jump="'+i+'"]')
    assert.equal(await number('[data-drop]'),i%2?86:0)
    assert.equal(await number('[data-vol]'),i%2?549.5:50)
    const power=await page.locator('.r4-picks button').evaluateAll(nodes=>
      nodes.findIndex(n=>n.style.getPropertyValue('--ink')==='#ff7117'))
    assert.equal(power,[3,1,0,2][i])
    const fits=await page.locator('.r4-engine').evaluate(el=>{
     const bounds=s=>el.querySelector(s).getBoundingClientRect()
     return el.scrollWidth===el.clientWidth && el.scrollHeight===el.clientHeight &&
       bounds('.r4-data').top>=bounds('.r4-stage').top-1 &&
       bounds('.r4-data').bottom<=bounds('.r4-timeline').top &&
       bounds('.r4-timeline').bottom<=window.innerHeight+1
    })
    assert(fits,lang+' '+w+'×'+h+' phase '+i)
   }
  }
  await click('.r4-picks [data-index="1"]')
  await click('[data-spread]')
  await click('[data-graph]')
  const plot=graph.locator('svg')
  await plot.locator('polyline').waitFor({state:'attached'})
  assert.equal(await sample.inputValue(),'540')
  const rect=await plot.boundingBox()
  const [x,x2]=await plot.locator('polyline').evaluate(el=>
   [180,360].map(i=>el.ownerSVGElement.getBoundingClientRect().left+el.points.getItem(i).x))
  await page.mouse.move(x,rect.y+50)
  assert.equal(await sample.inputValue(),'540','hover must not seek')
  await page.mouse.down()
  assert.equal(await sample.inputValue(),'180')
  await page.mouse.move(x2,rect.y+60)
  assert.equal(await sample.inputValue(),'360','drag follows the crank angle')
  await page.mouse.up()
  await page.mouse.move(x,rect.y+50)
  assert.equal(await sample.inputValue(),'360','release finishes seeking')
  await page.mouse.click(x,rect.y+50)
  await graph.locator('select').selectOption({index:1})
  assert.equal(await sample.inputValue(),'180','series retain the chosen angle')
  await page.keyboard.press('Escape')
  await graph.waitFor({state:'detached'})
  assert.equal(await degree.textContent(),'180°')
  await click('[data-graph]')
  await sample.press('End')
  await graph.locator('button').click()
  await graph.waitFor({state:'detached'})
  assert.equal(await degree.textContent(),'720°')
  await canvas.press('Space')
  await page.waitForFunction(()=>document.querySelector('[data-degree]').textContent!=='720°')
  await canvas.press('Space')
  await click('.rc-close')
  await click(engine)
  await ready()
  assert.equal(await degree.textContent(),'412°')
  assert.equal(await page.locator('[data-spread]').getAttribute('aria-pressed'),'false')
  await click('.rc-close')
  await click('.rc-close')
  assert.deepEqual(issues,[])
  console.log('R4 OK',lang)
 }finally{await page.close()}
}
;(async()=>{
 const b=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{await check(b,'it',1024,600);await check(b,'en',1366,768)}finally{await b.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
