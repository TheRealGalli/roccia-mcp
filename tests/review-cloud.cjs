// SHOWCASE_ROOT points to the built portal. Generate the models in memory.
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const root = path.resolve(process.env.SHOWCASE_ROOT, 'js')

async function test(browser) {
  const page = await browser.newPage({viewport:{width:1250,height:800},deviceScaleFactor:2})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://studio.test') return route.abort()
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><body style="margin:0"><canvas style="width:100vw;height:100vh"></canvas>'})
    if (!['/review-cloud.js','/review-cloud-quality.js','/review-rvp.js','/lingua.js'].includes(url.pathname)) return route.abort()
    return route.fulfill({path:path.join(root, url.pathname)})
  })
  await page.goto('https://studio.test/')
  const result = await page.evaluate(async () => {
    const {decode} = await import('./review-rvp.js')
    const {cloud} = await import('./review-cloud.js')
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    async function model(compact) {
      const row = compact ? 18 : 48
      const start = compact ? 52 : 48
      const bytes = new Uint8Array(start + row * 100)
      const data = new DataView(bytes.buffer)
      bytes.set(new TextEncoder().encode(compact ? 'RVP2' : 'RVP1'))
      data.setUint32(4,100,true)
      data.setUint32(8,row,true)
      if (compact) {
        data.setUint32(12,2,true)
        data.setUint32(48,100 * row,true)
      }
      for (let i=0; i<100; i++) {
        const at = start + i * row
        if (compact) {
          data.setInt16(at+6,32767,true)
          data.setInt16(at+8,32767,true)
          bytes.set([255,0,45,95,115,3,0,0],at+10)
        } else {
          data.setFloat32(at+8,i ? -1 : 1,true)
          data.setFloat32(at+24,1,true)
          data.setFloat32(at+28,1,true)
          data.setFloat32(at+32,1,true)
          data.setFloat32(at+44,i ? 9 : 8,true)
        }
      }
      let input = bytes.subarray(48)
      if (compact) {
        const joined = new Uint8Array(input.length+16)
        joined.set(bytes.subarray(0,16))
        joined.set(input,16)
        input = joined
      }
      bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256',input)),16)
      const output = await decode(new Blob([bytes]))
      const source = new Blob([bytes])
      const controller = new AbortController()
      let reads = 0
      const file = {size:source.size,slice(start,end) {
        reads++
        controller.abort()
        return source.slice(start,end)
      }}
      const cancelled = signal => decode(file,12000,signal).then(()=>false,e=>e.name==='AbortError')
      output.cancelled = await cancelled(AbortSignal.abort()) && reads===0 &&
        await cancelled(controller.signal) && reads===1
      bytes[start] ^= 1
      output.corrupt = await decode(new Blob([bytes])).then(()=>false,e=>e.code==='RVP_CHECKSUM')
      return output
    }
    const exact = await model(false), compact = await model(true)
    const canvas = document.querySelector('canvas')
    const parts = [], samples = []
    canvas.addEventListener('part', e => parts.push(e.detail))
    canvas.addEventListener('sample', e => samples.push(e.detail))
    const pick = () => canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))
    const viewer = cloud(canvas,exact)
    await frame()
    pick()
    const area = () => canvas.width * canvas.height
    const full = area()
    viewer.angle(180,0)
    await frame()
    const moving = area()
    pick()
    viewer.focus(8)
    pick()
    viewer.focus(null)
    viewer.setData({points:[{x:NaN,y:0,z:0}]})
    pick()
    await new Promise(resolve=>setTimeout(resolve,200))
    await frame()
    const settled = area()
    viewer.destroy()
    pick()
    return {parts,samples,full,moving,settled,tabindex:canvas.getAttribute('tabindex'),
      raw:exact.points[0],compact:compact.points[0],corrupt:compact.corrupt && exact.corrupt,
      cancelled:compact.cancelled && exact.cancelled}
  })
  assert.deepEqual(errors,[])
  assert.equal(result.raw.nz,1)
  assert.equal(result.raw.metal,1)
  assert.equal(result.compact.nz,-1)
  assert.equal(result.compact.light,1)
  assert.equal(result.compact.color,'#2d5f73')
  assert.equal(result.corrupt,true)
  assert.equal(result.cancelled,true)
  assert.deepEqual(result.parts,[8,9,8,9])
  assert.deepEqual(result.samples,[[0,0,1],[0,0,-1],[0,0,1],[0,0,-1]])
  assert.equal(result.tabindex,null)
  assert.ok(result.moving <= 260000 && result.moving < result.full)
  assert.ok(result.full <= 1800000 && result.full === result.settled)
  const update = await page.evaluate(async () => {
    const {cloud} = await import('./review-cloud.js')
    const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d')
    const key = key => canvas.dispatchEvent(new KeyboardEvent('keydown',{key}))
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const tick = async () => { await frame(); await frame() }
    const alpha = (x=.5,y=.5) => ctx.getImageData(Math.floor(x*canvas.width),Math.floor(y*canvas.height),1,1).data[3]
    const pt = (x, part=1) => ({x,y:0,z:0,part,color:'#ffca69'})
    const shape = (origin,size) => ({points:[-1,0,1].map(x=>pt(origin+x*size))})
    canvas.style.cssText='width:320px;height:320px;'
    const viewer=cloud(canvas,shape(0,1))
    await tick()
    const before = alpha()
    viewer.setData(shape(500,1))
    await tick()
    const translated = alpha()
    viewer.setData(shape(500,.001))
    await tick()
    const small = alpha(.91)
    viewer.setData(shape(0,1))
    await tick()
    // Previously zooming at the right edge moved the spot past the viewport.
    canvas.dispatchEvent(new WheelEvent('wheel',{clientX:291,clientY:160,deltaY:-600,cancelable:true}))
    await frame()
    const anchored=alpha(.91)
    key('Home')
    await frame()
    const recentered=alpha(.09)
    // An isolated part between two regular LOD samples must remain selectable.
    const points=Array.from({length:60000},(_,i)=>pt(i%2?-1:1))
    points[2]=pt(0,9)
    viewer.setData({points})
    viewer.focus(9)
    key('ArrowRight')
    await frame()
    const moving=alpha()
    const dragPixels=canvas.width*canvas.height
    canvas.style.width='480px'
    await new Promise(resolve=>setTimeout(resolve,240))
    await tick()
    const size=[canvas.width,canvas.height]
    key('ArrowRight')
    viewer.destroy()
    const clean=alpha()
    const reopened=cloud(canvas,shape(0,1))
    await tick()
    const ready=alpha()
    reopened.destroy()
    return {before,translated,small,anchored,recentered,moving,dragPixels,size,clean,ready}
  })
  assert.deepEqual(update,{before:255,translated:255,small:255,anchored:255,recentered:255,
    moving:255,dragPixels:320*320,size:[960,640],clean:0,ready:255})
  const quality = await page.evaluate(async () => {
    const {cloud} = await import('./review-cloud.js')
    const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d')
    canvas.style.cssText='width:320px;height:320px;'
    const frame = () => new Promise(resolve=>requestAnimationFrame(resolve))
    const refined = () => new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('No resting frame')),5000)
      canvas.addEventListener('quality',()=>{clearTimeout(timer);ok()},{once:true})
    })
    const read = () => ctx.getImageData(0,0,canvas.width,canvas.height).data
    // Two layers and a wide slot, with explicit normals only on one side.
    const points=[]
    for(let i=-64;i<=64;i++)for(let j=-64;j<=64;j++){
      if(Math.abs(i)<10&&Math.abs(j)<16)continue
      points.push({x:i/64,y:j/64,z:i<0 ? 0 : .12,part:i<0 ? 1 : 2,
        color:i<0?'#889da8':'#ce8446',...(i<0?{}:{nx:0,ny:0,nz:1,metal:.85})})
    }
    let turns=0, angle, passes=0
    canvas.addEventListener('orientation',e=>{turns++;angle=e.detail})
    canvas.addEventListener('quality',()=>passes++)
    let next=refined()
    const viewer=cloud(canvas,{points})
    await frame()
    const raw=read()
    await next
    const finished=read()
    let changed=0, uncovered=0, covered=0, contact=0
    for(let i=0;i<raw.length;i+=4){
      if(raw[i+3]!==finished[i+3])uncovered++
      if(!raw[i+3])continue
      covered++
      if(raw[i]!==finished[i])changed++
      if(raw[i+2]>raw[i]&&finished[i+2]<raw[i+2]-8)contact++
    }
    const gap=finished[(canvas.width*320+320)*4+3]
    next=refined()
    viewer.angle(-35,10)
    viewer.angle(15,35)
    await frame()
    const camera=viewer.orientation()
    const pixels=canvas.width*canvas.height
    await next
    const same=JSON.stringify(viewer.orientation())===JSON.stringify(camera)&&
      JSON.stringify(angle)===JSON.stringify(camera)
    const full=canvas.width*canvas.height
    viewer.setData({points})
    await frame()
    viewer.destroy()
    await new Promise(resolve=>setTimeout(resolve,200))
    return {changed,covered,uncovered,contact,gap,same,pixels,full,turns,passes,
      empty:!read().some(v=>v!==0)}
  })
  assert.equal(quality.uncovered,0)
  assert.equal(quality.gap,0)
  assert.ok(quality.changed>quality.covered*.25 && quality.contact>100,JSON.stringify(quality))
  assert.ok(quality.full>quality.pixels && quality.same && quality.empty)
  assert.equal(quality.turns,1)
  assert.equal(quality.passes,2)
  console.log('Resting light and contact shadows, unchanged silhouette, camera and teardown OK')
  assert.deepEqual(errors,[])
  console.log('Reframing, anchored wheel zoom, selected detail during drag, DPR, resize and reopening OK')
  console.log('RVP 1/2, cancellation, orbit, focus, selection, pixel budgets and cleanup OK')
}
;(async()=>{
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  try { await test(browser) } finally { await browser.close() }
})().catch(err=>{console.error(err);process.exitCode=1})
