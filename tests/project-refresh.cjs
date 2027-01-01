// Run against the built site in Chrome. Only synthetic directory handles are used.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const root=path.resolve(process.env.SHOWCASE_ROOT)
async function test(browser,count,lang){
 const page=await browser.newPage({viewport:{width:1440,height:778},deviceScaleFactor:2})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const styles=fs.readFileSync(path.join(root,'index.html'),'utf8').match(/<link rel="stylesheet"[^>]+>/g).join('')
 await page.route('**/*',route=>{
  const u=new URL(route.request().url())
  if(u.origin!=='https://studio.test')return route.abort()
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'+styles+'<section id="avvio" hidden></section>'})
  const file=path.resolve(root,'.'+u.pathname)
  if(!file.startsWith(root+path.sep))return route.abort()
  return route.fulfill({path:file})
 })
 await page.goto('https://studio.test/?lang='+lang)
 const result=await page.evaluate(async count=>{
  const {initFolder}=await import('/js/folder.js')
  const el=document.querySelector('#avvio')
  const on={}
  const dir=(name,...children)=>({name,kind:'directory',queryPermission:async()=> 'granted',
    async getDirectoryHandle(n){return children.find(c=>c.kind==='directory'&&c.name===n)||missing()},
    async getFileHandle(n){return children.find(c=>c.kind==='file'&&c.name===n)||missing()},
    async *entries(){for(const h of children)yield [h.name,h]}})
  const missing=()=>{throw new DOMException('Missing','NotFoundError')}
  const pending=new Promise(resolve=>window.finish=resolve)
  const file=(name,i)=>({name,kind:'file',getFile:async()=>{
    if(i>1)await pending
    return {size:42,lastModified:1000000+i}
  }})
  const clips=Array.from({length:5},(_,i)=>dir('film-'+i,file('take.mp4',i),file('preview.png',i)))
  clips[1]=dir('film-1',file('take.mp4',1),dir('assets',file('part.rvp',1)),dir('images',file('still.jpg',1)))
  let frame=85
  const receipt={kind:'file',name:'vision-live.json',getFile:async()=>new File([
   JSON.stringify({schema:'roccia.preview/1',kind:'video',phase:'render',frames:100,frame,fps:30,size:42})
  ],'vision-live.json',{lastModified:now+frame})}
  const now=Date.now()
  clips[4]=dir('film-4',file('take.mp4',4),dir('studio',receipt,file('vision-live.jpg',4)))
  const api={reviewDirectory:dir('Roccia MCP',dir('Roccia Vision',dir('projects',...clips))),trashProject(){}}
  const projects=Array.from({length:count-5},(_,i)=>({schema:'roccia.project/1',p:'progetti/song'+i,versioni:3,titolo:'Song '+i,modificato:i}))
  const store={services:{api},state:{folder:{configurata:true,esiste:true,nome:'Roccia MCP'},projects},on(k,fn){on[k]=fn}}
  const folder=initFolder({el,store,actions:{}})
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  let starts=0
  el.addEventListener('animationstart',e=>{if(e.animationName==='kp-rise')starts++})
  folder.showProjects()
  const canvas=el.querySelector('canvas'),stage=el.querySelector('.king-stage')
  const identity=new Set([canvas])
  new MutationObserver(()=>identity.add(el.querySelector('canvas'))).observe(el,{childList:true,subtree:true})
  await document.fonts.ready
  await wait(140)
  el.querySelector('[data-az=successiva]').click()
  const idea=el.querySelector('.king-count').textContent
  const input=el.querySelector('.king-find input')
  input.focus()
  input.value='Song'
  input.dispatchEvent(new Event('input'))
  input.setSelectionRange(1,3)
  const before=el.querySelector('.king-stage').getBoundingClientRect().height
  const unchanged=el.querySelector('.av-brano[data-p="progetti/song1"]')
  const times=[]
  for(let i=0;i<6;i++){
   await wait(95)
   if(i===2)window.finish()
   projects[0].versioni++
   const start=performance.now()
   on.change(['projects'])
   times.push(Math.round(performance.now()-start))
  }
  await wait(300)
  const live=()=>el.querySelector('.av-brano[data-p="vision/film-4"] .b-bpm')?.textContent
  const firstFrame=live()
  frame=92
  for(let i=0;i<70&&!live()?.includes('92%');i++)await wait(100)
  const updated=live()
  const field=el.querySelector('.king-find input')
  const kept=field===document.activeElement&&field.value==='Song'&&field.selectionStart===1&&field.selectionEnd===3
  const stable=stage===el.querySelector('.king-stage')&&idea===el.querySelector('.king-count').textContent
  const shift=Math.abs(el.querySelector('.king-stage').getBoundingClientRect().height-before)
  const resume=el.querySelector('.king-actions button').dataset.p
  const rows=el.querySelectorAll('.av-brano').length
  field.value=''
  field.dispatchEvent(new Event('input'))
  el.querySelector('[data-category=vision]').click()
  const visible=()=>[...el.querySelectorAll('.av-brano')].filter(row=>!row.closest('[hidden]')).map(row=>row.dataset.p)
  const vision=visible().length
  const search=term=>{
   field.value=term
   field.dispatchEvent(new Event('input'))
   return visible()
  }
  const model=search('3D')
  const mixed=search('video 3D foto')
  search('')
  const sameRow=unchanged===el.querySelector('.av-brano[data-p="progetti/song1"]')
  el.querySelector('[data-category=all]').click()
  projects[1].modificato=now/1000+60
  projects.pop()
  on.change(['projects'])
  const reordered=el.querySelector('.av-brano').dataset.p==='progetti/song1'&&el.querySelectorAll('.av-brano').length===count-1
  const canvases=identity.size
  folder.hide()
  return {sameRow,reordered,count,starts,canvases,stable,shift,kept,resume,rows,vision,model,mixed,times,firstFrame,updated}
 },count)
 console.log(result)
 assert.deepEqual(errors,[])
 assert.match(result.firstFrame,/85%/)
 assert.match(result.updated,/92%/)
 assert.ok(result.reordered)
 assert.equal(result.starts,1)
 assert.equal(result.canvases,1)
 assert.ok(result.sameRow&&result.stable&&result.kept&&result.shift<1)
 assert.equal(result.rows,count)
 assert.equal(result.vision,5)
 assert.deepEqual(result.model,['vision/film-1'])
 assert.deepEqual(result.mixed,result.model)
 assert.equal(result.resume,'vision/film-4')
 await page.close()
}
;(async()=>{
 const browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
 try{await test(browser,23,'en');await test(browser,205,'it')}finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
