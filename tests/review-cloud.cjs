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
    if (!['/review-cloud.js','/review-rvp.js','/lingua.js'].includes(url.pathname)) return route.abort()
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
      raw:exact.points[0],compact:compact.points[0],corrupt:compact.corrupt && exact.corrupt}
  })
  assert.deepEqual(errors,[])
  assert.equal(result.raw.nz,1)
  assert.equal(result.raw.metal,1)
  assert.equal(result.compact.nz,-1)
  assert.equal(result.compact.light,1)
  assert.equal(result.compact.color,'#2d5f73')
  assert.equal(result.corrupt,true)
  assert.deepEqual(result.parts,[8,9,8,9])
  assert.deepEqual(result.samples,[[0,0,1],[0,0,-1],[0,0,1],[0,0,-1]])
  assert.equal(result.tabindex,null)
  assert.ok(result.moving <= 260000 && result.moving < result.full)
  assert.ok(result.full <= 1800000 && result.full === result.settled)
  console.log('RVP 1/2, orbit, focus, selection, pixel budgets and cleanup OK')
}
;(async()=>{
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu']})
  try { await test(browser) } finally { await browser.close() }
})().catch(err=>{console.error(err);process.exitCode=1})
