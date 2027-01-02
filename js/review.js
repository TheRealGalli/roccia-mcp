import {liveLabel} from './live-review.js?v=399a2fea5b0569'
import {t,language} from './lingua.js'
import {context} from './review-context.js?v=399a2fea5b0569'
import {watch} from './review-watch.js?v=399a2fea5b0569'
import {cloud} from './review-cloud.js?v=399a2fea5b0569'
import {clock,technical,timing} from './review-note.js?v=399a2fea5b0569'
import {plain} from './review-diff.js?v=399a2fea5b0569'
import {sceneInfo} from './review-scene.js?v=399a2fea5b0569'
import {source,featured,report,previews,reviewGroups,workFrame} from './previews.js?v=399a2fea5b0569'
const it=language==='it'
const fmt=n=>n.toLocaleString(it?'it-IT':'en-US')
function element(tag,text,cls){
 const node=document.createElement(tag)
 if(cls)node.className=cls
 if(text!=null)node.textContent=text
 return node
}
const button=(text,action,cls)=>{const b=element('button',text,cls);b.onclick=action;return b}
const basename=p=>p.split('/').pop()
const press=(b,v)=>b.setAttribute('aria-pressed',String(!!v))
const stamp=f=>f&&[f.path,f.size,f.modified].join('|')
const snapshot=f=>f.path.startsWith('versions/')||f.path.startsWith('revisions/')||f.path.startsWith('.monitor/')
async function locationOf(p,f){
 const parts=f.path.split('/'),name=parts.pop()
 if([...parts,name].some(x=>!x||x==='.'||x==='..'||/[\\:]/.test(x)))throw Error()
 let dir=p.directory
 for(const part of parts)dir=await dir.getDirectoryHandle(part)
 return {dir,name}
}
async function read(p,f){
 let file=f.file
 if(!(file instanceof File)){
  const {dir,name}=await locationOf(p,f)
  file=await (await dir.getFileHandle(name)).getFile()
 }
 if(!file.size||file.size!==f.size||file.lastModified!==f.modified)throw Error('writing')
 return file
}
async function documentOf(p,f){
 if(!f||f.size>16*1024*1024)throw Error('size')
 const obj=JSON.parse(await (await read(p,f)).text())
 if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('json')
 return obj
}
async function modelOf(project,file,signal){
 const blob=await read(project,file)
 signal.throwIfAborted()
 const limit=innerWidth<700?5000:file.file && /[.]ply$/i.test(file.path)?48000:14000
 if(/\.rvp$/i.test(file.path))return (await import('./review-rvp.js?v=399a2fea5b0569')).decode(blob,innerWidth<700?12000:60000,signal)
 if(/\.gl(b|tf)$/i.test(file.path))return (await import('./review-glb.js?v=399a2fea5b0569')).glb(blob,limit)
 return (await import('./review-geometry.js?v=399a2fea5b0569')).geometry(blob,limit)
}
function readyMedia(file,video,signal,clip){
 const node=document.createElement(video?'video':'img')
 // Only the built-in film may stream. Local workspaces never provide URLs.
 const url=file?URL.createObjectURL(file):new URL('../demo/'+clip,import.meta.url).href
 if(video){node.muted=true;node.controls=true;node.playsInline=true;node.preload='auto'}
 else node.alt=file.name
 const release=()=>{if(video)node.pause();node.removeAttribute('src');if(video)node.load();if(file)URL.revokeObjectURL(url)}
 return new Promise((ok,fail)=>{
  const finish=valid=>{
   signal.removeEventListener('abort',cancel)
   clearTimeout(timer);node.onloadeddata=node.onload=node.onerror=null
   if(valid)ok({node,release})
   else{release();fail(Error('format'))}
  }
  const cancel=()=>finish(false)
  const timer=setTimeout(cancel,12000)
  signal.addEventListener('abort',cancel,{once:true})
  node[video?'onloadeddata':'onload']=()=>finish(true)
  node.onerror=()=>finish(false)
  node.src=url
 })
}

export function openReview(initial,workspace,onclose,{section,vision,audioDir,openAudio,demo=false,onDemoMedia}={}){
 const guided=demo&&typeof onDemoMedia==='function'
 const tour=guided&&initial.id==='demo-vision'
 const modal=element('dialog',null,'rv-reader')
 modal.setAttribute('aria-label',t('Revisione Vision','Vision review'))
 modal.innerHTML=`
 <header><button data-r="exit">← ${demo?'Demo':t('Progetti','Projects')}</button><h2></h2>
  <div class="rv-actions"><button data-r="follow" aria-pressed="true">${t('Segui modifiche','Follow changes')}</button>
   <button data-r="panel" aria-expanded="true" aria-label="${t('Archivio','Archive')}" title="${t('Archivio','Archive')}">
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 4h18v16H3zM15 4v16"/></svg>
   </button>
  </div></header>
 <section class="rv-body">
  <div class="rv-work">
   <div class="rv-line rv-toolbar">
    <span data-r="type"></span>
    <div data-r="browse" role="group" aria-label="${t('Anteprime','Previews')}">
     <button data-r="prev" aria-keyshortcuts="ArrowLeft" aria-label="${t('Anteprima precedente','Previous preview')}" title="${t('Precedente','Previous')} (←)">←</button>
     <span data-r="position" aria-live="polite"></span>
     <button data-r="next" aria-keyshortcuts="ArrowRight" aria-label="${t('Anteprima successiva','Next preview')}" title="${t('Successiva','Next')} (→)">→</button>
    </div>
    <span data-r="status" role="status"></span>
    <button data-r="full"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg></button>
   </div>
   <div data-r="view"></div>
   <div class="rv-line rv-options" data-r="controls"></div>
   <div data-r="shots"></div>
  </div>
  <aside>
   <div class="rv-line rv-archive">
    <strong>${t('Archivio','Archive')}</strong>
    <button data-r="folder" disabled>
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 19V5h7l2 3h9v11zM3 11h18"/></svg>
     ${t('Mostra in cartella','Show in folder')}
    </button>
    <button data-r="trash" aria-label="${t('Sposta nel cestino…','Move to trash…')}" title="${t('Sposta nel cestino…','Move to trash…')}">
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
    </button>
   </div>
   <div data-r="files"></div>
   ${guided?'<div data-r="guide"></div>':''}
   <div data-r="notice" role="status"></div>
   <details class="rv-copy" data-r="details">
    <summary>${t('Riferimento tecnico','Technical reference')}</summary>
    <pre data-r="preview"></pre>
    <button data-r="copy">${t('Copia riferimento','Copy reference')}</button>
   </details>
  </aside>
 </section>`
 if(tour){
  modal.classList.add('rv-tour')
  modal.querySelector('.rv-archive').hidden=true
  modal.querySelector('[data-r=files]').hidden=true
 }
 document.body.append(modal)
 const at=k=>modal.querySelector('[data-r='+k+']')
 // Only offer scene controls when every shot resolves to a local model.
 const scenes=new Map(),invalid=new Set()
 let revision=0
 async function inspectScenes(){
  const run=++revision,p=project,paths=new Set(p.files.filter(f=>source(f)&&f.kind==='model').map(f=>f.path))
  if(!paths.size){scenes.clear();return}
  let bytes=0
  const valid=new Map()
  for(const f of p.files.filter(f=>f.kind==='scene'&&!report(f.path)).slice(0,128)){
   if(dead||blocked||run!==revision)return
   if(f.size>4000000||bytes+f.size>16000000)continue
   bytes+=f.size
   try{
    const shots=scenes.get(stamp(f))||sceneInfo(await documentOf(p,f)).shots
    if(dead||run!==revision)return
    if(shots.length&&shots.every(s=>s.model&&(paths.has(s.model)||paths.has('assets/'+s.model))))valid.set(stamp(f),shots)
   }catch{}
  }
  if(dead||run!==revision||blocked)return
  scenes.clear();for(const [k,v] of valid)scenes.set(k,v)
  index()
 }
 const viewable=f=>f&&!invalid.has(stamp(f))&&(source(f)||scenes.has(stamp(f)))
 let pending=null,retryCount=0,project=initial,chosen,loaded=null,token=0,live=true,dead=false,failed=false,shot=0,part=null,pose='',blocked=false
 const status=s=>{at('status').textContent=s}
 const watching=()=>{
  if(demo)return ''
  if(!live)return t('Vista fissata','Pinned view')
  const label=liveLabel(project.live,it)
  return (label||t('In ascolto','Watching'))+(project.live?.frame&&!project.live.final&&(!project.live.auto||project.live.phase==='render')?t(' fotogrammi',' frames'):'')
 }
 const log=msg=>{at('notice').textContent=msg}
 let area=null
 function audioLinks(){
  // A verified edit outranks a timing export of the same arrangement.
  const links=new Map()
  for(const l of project.links||[]){
   const key=JSON.stringify([l.project,l.version,l.arrangementSha256])
   const prev=links.get(key)
   const priority=v=>v.revision?(v.historical?1:2):0
   if(!prev||priority(l)>priority(prev))links.set(key,l)
  }
  return [...links.values()].sort((a,b)=>Number(!!b.revision&&!b.historical)-Number(!!a.revision&&!a.historical)||
   a.project.localeCompare(b.project)||b.version.localeCompare(a.version,undefined,{numeric:true}))
 }
 function message(){
  if(!loaded||blocked)return ''
  const paths=[]
  for(const path of new Set([loaded.file.path,loaded.modelPath].filter(Boolean))){
   if(path.split('/').every(s=>plain(s,255)===s))paths.push('projects/'+project.id+'/'+path)
  }
  const lines=technical(loaded,loaded.context,loaded.shot,area,it)
  const view=loaded.viewer?.orientation?.()
  if(view){
   const vector=a=>a.map(v=>Number(v.toFixed(6))).join(', ')
   lines.push(t('Orientamento 3D · destra, alto, fronte','3D orientation · right, up, front'),
    ...[0,3,6].map(i=>'['+vector(view.axes.slice(i,i+3))+']'),
    'Zoom ×'+Number(view.zoom.toFixed(5))+' · '+t('Offset XY / lato corto ','XY offset / short side ')+vector([view.offsetX,view.offsetY]))
  }
  if(loaded.data&&part!=null)lines.push(t('Parte ','Part ')+part+' '+plain(loaded.data?.parts?.[part],90))
  if(loaded.data&&pose!=='')lines.push(t('Espressione ','Expression ')+plain(loaded.data?.expressions?.[pose],90))
  return [...paths,...lines].join('\n')
 }
 function reference(){
  if(at('details').open)at('preview').textContent=message()
 }
 function clearArea(){
  area=null;log('')
 }
 function pin(){
  if(!loaded||blocked)return
  if(live&&!demo)follow(false)
  loaded.media?.pause?.();loaded.fx?.pause();reference()
 }
 at('details').ontoggle=()=>{if(at('details').open)pin();else at('preview').textContent=''}
 const still=n=>!dead&&n===token
 const get=path=>project.files.find(f=>f.path===path)||project.working?.find(f=>f.path===path)
 const folder=at('folder'),trash=at('trash')
 trash.hidden=demo||!vision
 folder.hidden=at('details').hidden=at('follow').hidden=demo
 function syncActions(){
  const busy=!!pending
  at('view').setAttribute('aria-busy',String(busy))
  at('copy').disabled=dead||blocked||busy||!loaded
  at('follow').disabled=blocked||!loaded
  at('details').hidden=demo||!loaded
  const current=loaded&&stamp(get(loaded.file.path))===stamp(loaded.file)&&
   !(workFrame(loaded.file,loaded.context?.live)&&project.live?.final)
  folder.disabled=trash.disabled=at('copy').disabled||!current
  if(workFrame(loaded?.file,project.live)&&['preparing','render'].includes(project.live.phase))trash.disabled=true
  folder.title=folder.disabled?'':relative(loaded.file)
 }
 trash.onclick=async()=>{
  if(trash.disabled)return
  const item=loaded
  const {openBin}=await import('./vision-bin.js?v=399a2fea5b0569')
  if(!dead&&!trash.disabled&&loaded===item){
   const wasLive=live
   if(wasLive)follow(false)
   openBin(vision,project,changed=>{if(changed)close();else if(wasLive&&!dead)follow(true)},loaded?.file.path)
  }
 }
 const relative=file=>[vision?.name||'Roccia Vision','projects',project.id,file.path].join('/')
 folder.onclick=async()=>{
  if(folder.disabled)return
  const file=loaded.file
  try{
   const {dir,name}=await locationOf(project,file)
   await dir.getFileHandle(name)
   if(dead||folder.disabled||loaded?.file!==file)return
   if(window.showOpenFilePicker){
    // Use the OS file browser for inspection only. Never read or import its selection.
    await window.showOpenFilePicker({startIn:dir,multiple:false})
    return
   }
  }catch(e){if(e.name==='AbortError')return}
  if(dead||folder.disabled||loaded?.file!==file)return
  const path=relative(file)
  const box=element('dialog',null,'rv-location')
  const field=element('textarea')
  field.readOnly=true;field.value=path
  const close=button(t('Chiudi','Close'),()=>box.close())
  box.append(element('h2',t('Posizione del file','File location')),
   element('p',t('Controlla questo percorso nella cartella Vision collegata.','Check this path in the linked Vision folder.')),field,close)
  box.onclose=()=>box.remove()
  modal.append(box);box.showModal();field.select()
 }
 const labels={technical:t('Anteprime di lavoro','Working previews'),source:t('Riprese di partenza','Source footage'),video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images'),
  banner:'Banner',scene:t('Scene','Scenes'),history:t('Revisioni','Revisions'),audio:t('Versioni audio','Audio versions')}
 const work=modal.querySelector('.rv-work'),aside=modal.querySelector('aside')
 if(!demo){
  const archiveButton=button(t('Archivio del progetto ↗','Project archive ↗'),async()=>{
   const {archive}=await import('./archive-view.js?v=399a2fea5b0569')
   if(!dead&&!blocked&&!archive(project.id))log(t('Apri la cartella Roccia MCP per accedere all’archivio.','Open the Roccia MCP folder to access the archive.'))
  })
  at('details').append(archiveButton)
 }
 function panel(show){
  aside.hidden=!show
  modal.classList.toggle('rv-wide',!show)
  at('panel').setAttribute('aria-expanded',String(show))
 }
 at('panel').onclick=()=>panel(aside.hidden)
 const full=at('full')
 function fullState(){
  const expanded=document.fullscreenElement===work||work.classList.contains('rv-expanded')
  full.title=expanded?t('Esci da schermo intero','Exit fullscreen'):t('Schermo intero','Fullscreen')
  full.setAttribute('aria-label',full.title)
  // CSS fullscreen must not leave the obscured panels in the tab order.
  aside.inert=modal.querySelector('header').inert=expanded
  press(full,expanded)
 }
 work.onfullscreenchange=fullState
 full.onclick=async()=>{
  if(document.fullscreenElement===work)await document.exitFullscreen().catch(()=>{})
  else if(work.classList.contains('rv-expanded'))work.classList.remove('rv-expanded')
  else{
   try{await work.requestFullscreen()}catch{work.classList.add('rv-expanded')}
  }
  fullState()
 }
 fullState()
 // Lazy, bounded thumbnails. Never read an entire video for the sidebar.
 const thumbs=new Map()
 let jobs=Promise.resolve()
 function clearThumbs(){
  observer?.disconnect()
  thumbs.clear()
 }
 const observer=typeof IntersectionObserver==='function'&&window.createImageBitmap?new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue
   const canvas=entry.target
   observer.unobserve(canvas)
   jobs=jobs.then(async()=>{
    if(dead||blocked||!canvas.isConnected||!canvas.offsetWidth)return
    const f=get(canvas.dataset.thumb)
    if(!viewable(f)||f.kind!=='image'||f.size>4*1024*1024)return
    const bitmap=await createImageBitmap(await read(project,f),{resizeWidth:96,resizeQuality:'low'})
    try{
     if(!canvas.isConnected||dead||blocked)return
     const scale=Math.min(canvas.width/bitmap.width,canvas.height/bitmap.height)
     const w=bitmap.width*scale,h=bitmap.height*scale
     canvas.getContext('2d').drawImage(bitmap,(canvas.width-w)/2,(canvas.height-h)/2,w,h)
     thumbs.set(stamp(f),canvas)
     if(thumbs.size>48)thumbs.delete(thumbs.keys().next().value)
    }finally{bitmap.close()}
   }).catch(()=>{})
  }
 },{root:at('files')}):null
 let gallery=[],lastGroup,closeGrid
 const grid=button('',async()=>{
  if(dead||blocked||closeGrid)return
  const {openGrid}=await import('./vision-grid.js')
  if(dead||blocked||closeGrid)return
  const images=imageFiles()
  if(!images.length)return
  const wasLive=live
  if(live)follow(false)
  if(loaded?.media?.pause)loaded.media.pause()
  const original=project
  closeGrid=openGrid({project,vision,images,read:f=>read(original,f),
   current:f=>!dead&&!blocked&&stamp(get(f.path))===stamp(f)&&!(project.live?.preview===f.path&&['preparing','render'].includes(project.live.phase)),
   done(removed,open){
    closeGrid=null
    if(dead||blocked)return
    if(removed.size){
     project={...project,files:project.files.filter(f=>!removed.has(f.path))}
     index()
     if(!gallery.length){close();return}
    }
    const target=open&&get(open.path)
    if(target)browse(target)
    else if(wasLive)follow(true)
    else if(removed.has(chosen?.path))browse(gallery[0])
   }})
 })
 function imageFiles(){
  const files=[...project.files,...(project.working||[])]
  return [...new Map(files.filter(f=>f.kind==='image'&&source(f)).map(f=>[f.path,f])).values()]
 }
 grid.dataset.r='grid'
 grid.innerHTML='<svg aria-hidden="true" viewBox="0 0 18 18"><path d="M1 1h6v6H1zM11 1h6v6h-6zM1 11h6v6H1zM11 11h6v6h-6z"/></svg>'
 grid.append(t('Griglia immagini','Image grid'),element('small'))

 function browse(f){
  if(!f||blocked||dead)return
  if(!demo&&workFrame(f,project.live)){
   if(!live)follow(true)
   if(chosen?.path===f.path)return
  }else if(!demo)follow(false)
  choose(f)
 }
 function move(step){
  if(gallery.length<2)return
  const i=gallery.findIndex(f=>f.path===chosen?.path)
  const fromList=at('files').contains(document.activeElement)
  browse(gallery[i<0?(step<0?gallery.length-1:0):(i+step+gallery.length)%gallery.length])
  if(fromList)at('files').querySelector('[aria-pressed=true]')?.focus()
 }
 at('prev').onclick=()=>move(-1)
 at('next').onclick=()=>move(1)
 function index(){
  modal.querySelector('h2').textContent=project.title
  const files=at('files'),y=files.scrollTop
  const opened=new Set([...files.querySelectorAll('details[open][data-group]')].map(d=>d.dataset.group))
  const focus=document.activeElement
  const rows=previews(project).filter(viewable)
  rows.push(...project.files.filter(f=>f.kind==='scene'&&viewable(f)))
  const selected=chosen?.path,groups=reviewGroups(rows,null,project.live)
  const working=[...(project.working||[]),...project.files.filter(f=>project.live?.final&&f.path==='images/live.jpg')].filter(viewable)
  if(working.length&&!demo)groups.set('technical',working)
  const order=['model','source','image','scene','history','banner','video','technical']
  gallery=order.flatMap(k=>groups.get(k)||[])
  const i=gallery.findIndex(f=>f.path===selected)
  at('browse').hidden=tour||gallery.length<2
  if(tour)return
  const position=(i<0?'–':i+1)+' / '+gallery.length
  if(at('position').textContent!==position)at('position').textContent=position
  observer?.disconnect()
  files.replaceChildren()
  if(!demo){
   const count=imageFiles().length
   if(count){grid.querySelector('small').textContent=fmt(count);files.append(grid)}
  }
  const caption=get(selected)?.description
  if(caption)files.append(element('p',caption,'rv-caption'))
  function row(f){
   const b=button('',()=>browse(f))
   b.dataset.path=f.path;b.title=[f.description,f.path].filter(Boolean).join(' · ')
   if(observer&&f.kind==='image'&&f.size<=4*1024*1024){
    const cached=thumbs.get(stamp(f))
    if(cached)b.append(cached)
    else{
     const canvas=element('canvas',null,'rv-thumb')
     canvas.width=96;canvas.height=64;canvas.dataset.thumb=f.path
     canvas.setAttribute('aria-hidden','true')
     b.append(canvas);observer.observe(canvas)
    }
   }
   const prefix=f.path.startsWith('.ritirati/')?t('Ritirato · ','Retired · '):
    f.path.includes('.prove/')?t('Prova · ','Study · '):''
   const name=element('span',prefix+displayName(f,true))
   b.append(name)
   const suffix=f.version||(workFrame(f,project.live)?liveLabel(project.live,it).split(' · ')[0]:f.path===project.live?.final?t('Finale','Final'):'')
   if(suffix)b.append(element('small',suffix))
   press(b,f.path===selected)
   return b
  }
  function fold(key,count,isSelected=false){
   const d=element('details'),summary=element('summary',labels[key])
   summary.append(element('small',String(count)))
   d.dataset.group=key;d.open=opened.has(key)||(isSelected&&key!==lastGroup)
   if(isSelected){lastGroup=key;d.className='rv-current'}
   d.append(summary);files.append(d)
   return d
  }
  for(const key of order){
   const group=groups.get(key)
   if(!group?.length)continue
   const d=fold(key,group.length,group.some(f=>f.path===selected))
   const duplicates=new Set(),seen=new Set()
   for(const f of group){
    const name=basename(f.path)
    if(seen.has(name))duplicates.add(name)
    seen.add(name)
   }
   for(const f of group){
    const b=row(f)
    if(!f.title&&duplicates.has(basename(f.path)))b.querySelector('span').textContent=f.path
    d.append(b)
   }
  }
  const links=audioLinks()
  if(!demo&&links.length){
   const d=fold('audio',links.length)
   context(d,{...project,links},workspace,openAudio,log,null,audioDir)
   d.querySelector('h3')?.remove()
  }
  if(focus?.dataset.path||(focus?.tagName==='SUMMARY'&&focus.parentNode.dataset.group)){
   const target=[...files.querySelectorAll('[data-path],summary')].find(el=>
    focus.dataset.path?el.dataset.path===focus.dataset.path:el.parentNode.dataset.group===focus.parentNode.dataset.group)
   if(target)target.focus({preventScroll:true})
  }
  files.scrollTop=y
  const active=files.querySelector('[aria-pressed=true]')
  if(active?.offsetHeight&&active.parentElement.open&&focus&&!files.contains(document.activeElement)){
   const box=files.getBoundingClientRect(),r=active.getBoundingClientRect()
   if(r.bottom>box.bottom)files.scrollTop+=r.bottom-box.bottom
   else if(r.top<box.top)files.scrollTop+=r.top-box.top
  }
 }
 function follow(value){
  if(demo||blocked||dead)return
  // Pin the media actually on screen, even during an automatic replacement.
  if(!value&&live&&pending&&loaded){
   ++token;pending.abort();pending=null;chosen=loaded.file;shot=loaded.shot
   syncActions();index()
  }
  live=value;press(at('follow'),live)
  at('follow').textContent=value?t('Segui modifiche','Follow changes'):t('Riprendi live','Resume live')
  status(watching())
  if(value){
   at('details').open=false
   const available={...project,files:project.files.filter(viewable)}
   const target=autoTarget(available)||featured(available)
   if(target)choose(target,target.path===chosen?.path)
   watcher.pause(false)
  }
 }
 function pickPart(v){
  clearArea();part=v;loaded?.viewer?.focus(v);reference()
  const list=at('controls').querySelector('[data-parts]')
  if(list)list.value=v==null?'':String(v)
 }
 function choice(title,values,handler){
  const sel=element('select');sel.setAttribute('aria-label',title)
  for(const [id,label] of values)sel.add(new Option(label,id))
  sel.onchange=()=>handler(sel.value)
  at('controls').append(sel)
  return sel
 }
 function sceneStrip(info){
  const strip=at('shots')
  strip.replaceChildren()
  if(!info?.shots.length)return
  for(const [i,s] of info.shots.entries()){
   const b=button('',()=>{if(i!==shot){shot=i;choose(chosen,true)}})
   b.append(element('small',s.start.toFixed(2)+' s · '+s.duration.toFixed(2)+' s'),element('span',s.label),element('small',[s.camera,s.angle?.map(a=>a+'°').join(' / ')].filter(Boolean).join(' · ')||'—'))
   press(b,shot===i);strip.append(b)
  }
  strip.children[shot]?.scrollIntoView?.({block:'nearest',inline:'nearest'})
 }
 // Native controls stay in charge of playback. These tools hold a review
 // point across live updates and step only at a matching project frame rate.
 function frameControls(item){
  const media=item.media
  const group=element('div',null,'rv-frames'),time=element('output')
  group.dataset.r='frames';group.setAttribute('role','group')
  group.setAttribute('aria-label',t('Controllo fotogrammi','Frame controls'))
  time.dataset.r='time';time.setAttribute('aria-live','off')
  const icon=(name,path,action)=>{
   const b=button('',action)
   b.dataset.r=name
   b.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="'+path+'"/></svg>'
   group.append(b)
   return b
  }
  const state=()=>timing(item,item.context.live)
  const step=dir=>{
   if(loaded!==item||blocked||media.seeking)return
   pin()
   const {fps,frame,seconds}=state()
   if(fps){
    const target=Math.min(item.context.live.frames-1,Math.max(0,frame+dir))
    // Seek just inside the frame to accommodate rounded container timestamps.
    media.currentTime=target===0?0:Math.min(media.duration,(target+.02)/fps)
   }else media.currentTime=Math.max(0,Math.min(media.duration,seconds+dir*.1))
   item.pts=undefined
   update()
  }
  const back=icon('backward','M5 4v16M19 5 8 12l11 7z',()=>step(-1))
  const hold=icon('freeze','',()=>{
   if(loaded!==item||blocked)return
   if(media.paused)media.play().catch(()=>{})
   else pin()
  })
  const forward=icon('forward','M19 4v16M5 5l11 7-11 7z',()=>step(1))
  group.append(time);at('controls').append(group)
  const label=(b,text)=>{b.title=text;b.setAttribute('aria-label',text)}
  let paused,rate
  function update(){
   const {seconds,frame,fps,pts}=state()
   if(paused!==media.paused){
    paused=media.paused
    hold.querySelector('path').setAttribute('d',paused?'M6 4l13 8-13 8z':'M8 4v16m8-16v16')
    label(hold,paused?t('Riproduci','Play'):t('Ferma fotogramma','Freeze frame'))
   }
   if(rate!==!!fps){
    rate=!!fps
    label(back,fps?t('Fotogramma precedente','Previous frame'):t('Indietro di 0,1 s','Back 0.1 s'))
    label(forward,fps?t('Fotogramma successivo','Next frame'):t('Avanti di 0,1 s','Forward 0.1 s'))
   }
   // Native disabled blurs the focused control even during a brief seek.
   const first=fps?frame===0:seconds<=0
   const last=!Number.isFinite(media.duration)||(fps?frame>=item.context.live.frames-1:seconds>=media.duration)
   if((first&&document.activeElement===back)||(last&&document.activeElement===forward))hold.focus({preventScroll:true})
   back.disabled=first
   forward.disabled=last
   const text=fps?clock(pts??seconds)+' · #'+frame:clock(seconds)
   if(time.textContent!==text)time.textContent=text
  }
  item.updateTime=update
  update()
 }
 function selection(next,prev){
  const controls=at('controls')
  controls.replaceChildren()
  if(next.media?.controls)frameControls(next)
  if(next.info)controls.append(element('span',next.info.duration.toFixed(2)+' s · '+next.info.fps+' fps'))
  if(next.data){
   const data=next.data
   const ids=[...new Set(data.points.map(p=>p.part))].sort((a,b)=>a-b)
   const canvas=next.node
   if(prev?.viewer&&prev.modelPath===next.modelPath){
    next.node=prev.node;next.viewer=prev.viewer;prev.viewer=null;next.viewer.setData(data)
   }else{
    next.viewer=cloud(canvas,data,tour)
    canvas.addEventListener('orientation',reference)
    canvas.addEventListener('part',e=>pickPart(part===e.detail?null:e.detail))
    canvas.addEventListener('sample',e=>{if(part!=null){area={xyz:e.detail};pin()}})
    part=null;pose=''
   }
   const angle=next.info?.shots[shot]?.angle
   next.angle=angle?.join('/')
   if(angle&&(next.angle!==prev?.angle||next.modelPath!==prev?.modelPath))next.viewer.angle(...angle)
   controls.append(element('span',fmt(data.points.length)+(next.modelPath.endsWith('.rvp')?' / '+fmt(data.count)+t(' punti',' points'):t(' campioni',' samples'))))
   const list=choice(t('Parti','Parts'),[['',t('Tutto','All')+' · '+ids.length],...ids.map(id=>[id,data.parts?.[id]||t('Parte ','Part ')+id])],id=>pickPart(id===''?null:Number(id)))
   list.dataset.parts='';pickPart(ids.includes(part)?part:null);next.viewer.focus(part)
   if(data.expressions?.length){
    const sel=choice(t('Espressioni','Expressions'),[['',t('Posa base','Base pose')],...data.expressions.map((e,i)=>[i,e])],id=>{
     pose=id;clearArea();next.viewer.setData(id===''?data:data.pose(Number(id)));reference()
    })
    if(pose!==''&&data.expressions[pose]){sel.value=pose;sel.onchange()}else pose=''
   }
  }
  if(next.fx){
   const btn=button(t('Originale','Original'),()=>{next.ink.hidden=!next.ink.hidden;press(btn,next.ink.hidden);reference()})
   press(btn,next.ink.hidden)
   controls.append(element('span',next.fx.layers+t(' livelli',' layers')),btn)
   if(!next.media.controls){
    const b=button('▶ / Ⅱ',()=>{clearArea();reference();next.fx.playing?next.fx.pause():next.fx.play()});b.title=t('Riproduci o metti in pausa','Play or pause');controls.append(b)
   }
  }
 }
 function mountGuide(item){
  item.stopGuide?.()
  const selectFile=path=>{
   const file=gallery.find(f=>f.path===path)
   if(!file||dead||loaded!==item||chosen?.path===path)return false
   browse(file);return true
  }
  const guide=at('guide')
  guide.inert=false
  try{item.stopGuide=onDemoMedia(guide,item,project,selectFile,gallery)}
  catch{guide.textContent=t('Guida non disponibile','Guide unavailable')}
 }
 function dispose(item){
  if(typeof item?.stopGuide==='function'){try{item.stopGuide()}catch{}}
  item?.listeners?.abort();item?.viewer?.destroy();item?.fx?.destroy();item?.release?.()
 }
 async function choose(f,retain=false){
  if(dead||blocked||!viewable(f))return
  const n=++token
  pending?.abort()
  pending=new AbortController()
  const {signal}=pending
  if(!retain){shot=0;retryCount=0}
  chosen=f;failed=false;syncActions()
  index()
  status(t('Lettura…','Reading…'))
  const next={file:f,deps:new Set([f.path])}
  try{
   let model=f.kind==='model'?f:null
   if(f.kind==='scene'&&scenes.has(stamp(f))){
    next.json=await documentOf(project,f)
    if(!still(n))return
    next.info=sceneInfo(next.json)
    shot=Math.min(shot,Math.max(0,next.info.shots.length-1))
    const path=next.info.shots[shot]?.model
    if(path){
     model=get(path)||get('assets/'+path)
     next.deps.add(model?.path||path)
     if(!model&&!path.includes('/'))next.deps.add('assets/'+path)
    }
    if(!model||model.kind!=='model')throw Error('format')
   }
   if(model){
    next.modelPath=model.path
    next.modelStamp=stamp(model)
    next.data=loaded?.modelStamp===next.modelStamp?loaded.data:await modelOf(project,model,signal)
    next.node=element('canvas')
    next.node.setAttribute('aria-label',t('Campione 3D · trascina per ruotare','3D sample · drag to orbit'))
   }else if(['image','video'].includes(f.kind)){
    // Only decode approved SVG as an image, never insert its text in the DOM.
    if(/\.svg$/i.test(f.path)&&f.size>4*1024*1024)throw Error('format')
    const film=tour&&f.kind==='video'&&({'film/re01.mp4':'re01.mp4?v=09','film/re01-06.mp4':'re01-06.mp4'})[f.path]
    let file=film?null:await read(project,f)
    if(file&&/\.svg$/i.test(f.path))file=new File([file],file.name,{type:'image/svg+xml'})
    if(!still(n))return
    const media=await readyMedia(file,f.kind==='video',signal,film)
    next.node=element('div',null,'rv-media')
    next.media=media.node;next.release=media.release;next.node.append(media.node)
    const side=f.path+'.matter.json';next.deps.add(side)
    if(get(side)){
     next.ink=element('canvas');next.node.append(next.ink)
     try{
      const {overlay}=await import('./review-overlay.js?v=399a2fea5b0569')
      const config=await documentOf(project,get(side))
      if(!still(n)){dispose(next);return}
      next.fx=overlay(next.media,next.ink,config)
     }catch(e){
      if(e.name==='NotAllowedError')throw e
      // An incomplete effects document must not hide a playable original.
      next.ink.remove();next.missingOverlay=true
     }
    }
   }
   if(!next.node)throw Error('format')
   if(!still(n)){dispose(next);return}
   const prev=loaded
   if(next.media&&prev?.media&&f.path===prev.file.path){
    if(next.media.controls)next.media.currentTime=Math.min(prev.media.currentTime,next.media.duration||0)
    if(next.fx&&prev.fx){
     next.ink.hidden=prev.ink.hidden
     if(!next.media.controls)next.fx.seek(Math.min(next.fx.frames-1,prev.fx.frame))
     if(prev.fx.playing&&!next.media.controls)next.fx.play()
    }
    if(next.media.controls&&!prev.media.paused)next.media.play().catch(()=>{})
   }
   if(!prev?.viewer||!next.data||prev.modelPath!==next.modelPath)at('view').replaceChildren(next.node)
   next.shot=shot;next.context={links:audioLinks(),live:project.live}
   clearArea()
   selection(next,prev)
   loaded=next;retryCount=0;dispose(prev)
   if(next.media?.controls){
    if(demo&&!tour&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
     next.media.loop=true
     next.media.play().catch(()=>{})
    }
    next.listeners=new AbortController()
    // Keep the presentation timestamp distinct from the playhead after a seek.
    if(next.media.requestVideoFrameCallback){
     const track=(_,metadata)=>{
      if(next.listeners.signal.aborted)return
      next.pts=metadata.mediaTime;next.updateTime()
      if(next.media.paused)reference()
      next.callback=next.media.requestVideoFrameCallback(track)
     }
     next.callback=next.media.requestVideoFrameCallback(track)
     next.listeners.signal.onabort=()=>next.media.cancelVideoFrameCallback(next.callback)
    }
    for(const event of ['timeupdate','seeked','pause','play','seeking']){
     next.media.addEventListener(event,()=>{
      if(event==='seeking')next.pts=undefined
      if(event==='play'||event==='seeking')clearArea()
      next.updateTime()
      reference()
     },{signal:next.listeners.signal})
    }
   }
   reference()
   sceneStrip(next.info)
   at('type').textContent=tour?f.title:
    displayName(f)+(next.data?t(' · Campione 3D',' · 3D sample'):next.info?t(' · Regia',' · Shot list'):'')
   status(watching())
   if(next.missingOverlay)log(t('Effetti non disponibili · Originale','Effects unavailable · Original'))
   if(guided)mountGuide(next)
  }catch(e){
   dispose(next)
   if(!still(n))return
   if(!demo&&e.name==='NotAllowedError'){disconnect('permission');return}
   if(!loaded){
    // A live image can be replaced between the home scan and this read.
    if(!demo&&(e.message==='writing'||['NotFoundError','NotReadableError'].includes(e.name))&&++retryCount<=2){
     failed=true;status(t('Aggiornamento…','Refreshing…'));return
    }
    invalid.add(stamp(f))
    const usable={...project,files:project.files.filter(viewable)}
    const fallback=featured(usable,section||f.kind)||featured(usable)
    if(fallback&&invalid.size<8)return choose(fallback)
    close(true);return
   }
   shot=loaded.shot;chosen=loaded.file
   const limit=e instanceof RangeError||e.code==='LIMIT'||e.code==='RVP_LIMIT'||e.message==='size'
   const unavailable=limit||e.message==='format'||e.code==='RVP_UNSUPPORTED'
   if((tour||unavailable)&&stamp(f)!==stamp(chosen))invalid.add(stamp(f))
   index()
   if(tour)mountGuide(loaded)
   failed=!unavailable&&++retryCount<=2
   status((limit?t('Oltre i limiti di anteprima','Preview limit exceeded'):failed?t('File incompleto','Incomplete file'):t('Anteprima non disponibile','Preview unavailable'))+(loaded?t(' · Resta la vista precedente',' · Previous view retained'):''))
  }finally{
   if(still(n)){pending=null;syncActions()}
  }
 }
 function displayName(f,compact=false){
  if(!workFrame(f,project.live))return f.title||basename(f.path)
  const {kind,phase,format,fps}=project.live
  if(kind==='model')return t('Modello 3D · Anteprima','3D model · Preview')
  if(compact)return phase==='render'?t('Video in render','Rendering video'):t('Anteprima video','Video preview')
  const label=phase==='render'?t('Video in render','Rendering video'):t('Video · Anteprima','Video · Preview')
  return [label,format,fps&&fps+' fps'].filter(Boolean).join(' · ')
 }
 function autoTarget(p){
  if(!p.live?.auto&&!p.live?.preview&&!p.live?.final)return
  return p.files.find(f=>f.path===(p.live.final||p.live.preview))
 }
 let missedPreview=0
 async function refresh(p,changes){
  if(dead)return
  // A directory scan can straddle two atomic swaps. Keep the current
  // frame for one rescan instead of briefly jumping back to an old model.
  if(live&&chosen?.path==='studio/vision-live.jpg'&&!p.live&&
     p.files.some(f=>f.path==='studio/vision-live.json')&&
     !changes.some(c=>c.type!=='removed'&&c.file.kind==='model')&&missedPreview++===0)return
  missedPreview=0
  const progress=JSON.stringify(project.live)!==JSON.stringify(p.live)
  const infoChanged=JSON.stringify(project.links)!==JSON.stringify(p.links)||project.title!==p.title
  project=p
  const reconnect=blocked
  if(reconnect){
   blocked=false;failed=true;syncActions()
  }
  if((progress||reconnect)&&!pending)status(watching())
  if(live&&loaded&&!pending&&(infoChanged||progress)){
   loaded.context={links:audioLinks(),live:p.live};loaded.updateTime?.()
  }
  if(!changes.length&&!failed&&!progress&&!infoChanged)return
  if(reconnect||changes.some(({file})=>file.kind==='scene'||file.kind==='model')){
   retryCount=0;await inspectScenes()
   if(dead||blocked)return
  }
  // Manual browsing freezes the displayed sample. Keep indexing incoming versions,
  // so pausing a review never makes the file list stale.
  if(!live&&(loaded||pending)){
   failed=false;syncActions()
   const pinned=get(chosen?.path)
   if(!pending&&pinned&&stamp(chosen)===stamp(pinned)&&pinned.title!==chosen.title){
    at('type').textContent=displayName(pinned);chosen=pinned
   }
   if(!pending&&folder.disabled)status(t('Vista fissata · File cambiato','Pinned view · File changed'))
   if(changes.length||progress||infoChanged||reconnect)index()
   return
  }
  const next=changes.find(c=>c.type!=='removed'&&viewable(c.file)&&!snapshot(c.file))?.file
  const current=get(chosen?.path),held=viewable(current)?current:null
  const related=changes.some(c=>loaded?.deps.has(c.file.path))
  const available={...p,files:p.files.filter(viewable)}
  const primary=featured(available)
  if(!primary){close();return}
  const keep=held&&(related||held.kind==='video'&&next?.kind!=='video')
  const stream=p.live?.preview||p.live?.final
  // Follow the same production from geometry through saved shots and frames
  // to the actual movie. A user's pinned selection has already returned above.
  const currentRun=autoTarget(available)
  const updatedModel=changes.find(c=>c.type!=='removed'&&c.file.kind==='model'&&viewable(c.file))?.file
  const auto=currentRun&&(progress||held?.path===currentRun.path||reconnect)?currentRun:
   !p.live&&updatedModel?updatedModel:null
  const target=auto||(stream||!held||snapshot(chosen)?primary:keep?held:next||held)
  if(failed||stamp(chosen)!==stamp(target)||changes.some(c=>loaded?.deps.has(c.file.path)))
   await choose(target,target.path===chosen?.path)
  else if(changes.length||infoChanged||progress){
   syncActions()
   if(held&&(workFrame(held,p.live)||held.title!==chosen.title)){
    at('type').textContent=displayName(held)
    chosen=held
   }
   index()
  }
 }
 function disconnect(state){
  if(dead)return
  blocked=true;closeGrid?.()
  ++token;++revision;pending?.abort();pending=null
  if(state==='permission'){
   dispose(loaded);loaded=null;clearArea();part=null;gallery=[];clearThumbs();scenes.clear()
   at('details').open=false;at('details').hidden=true;at('browse').hidden=true
   modal.querySelector('.rv-location')?.close()
   for(const k of ['view','files','shots','controls','type','preview'])at(k).replaceChildren()
   status(t('Accesso revocato · Riapri la cartella','Access revoked · Reopen folder'))
  }else status(t('In attesa della cartella','Waiting for folder'))
  syncActions()
 }
 const watcher=demo?{stop(){}}:watch(project,workspace,refresh,disconnect)
 const close=(unavailable=false)=>{
  if(dead)return
  dead=true;closeGrid?.();token++;pending?.abort();watcher.stop();clearThumbs();clearArea();dispose(loaded);modal.close();modal.remove();onclose(unavailable)
 }
 at('exit').onclick=()=>close()
 modal.onclose=()=>close()
 modal.oncancel=e=>{
  e.preventDefault()
  if(work.classList.contains('rv-expanded')){full.onclick();return}
  close()
 }
 modal.onkeydown=e=>{
  e.stopPropagation()
  if(e.defaultPrevented||e.metaKey||e.altKey||e.ctrlKey||e.shiftKey||e.target.closest('video,select,input,textarea,canvas,summary,.rv-location'))return
  if(!['ArrowLeft','ArrowRight'].includes(e.key))return
  const left=e.key==='ArrowLeft'
  if(e.target.closest('[data-r=frames]')){
   e.preventDefault();at(left?'backward':'forward').click()
  }else if(!tour&&gallery.length>1){
   e.preventDefault();move(left?-1:1)
  }
 }
 at('follow').onclick=()=>follow(!live)
 at('copy').onclick=async()=>{
  if(at('copy').disabled)return
  if(loaded.media?.seeking){log(t('Attendi il fotogramma.','Wait for the frame.'));return}
  pin()
  const msg=message()
  if(!msg)return
  const current=()=>!dead&&!blocked&&!pending&&at('details').open&&msg===message()
  try{await navigator.clipboard.writeText(msg);if(current())log(t('Riferimento copiato','Reference copied'))}
  catch{
   if(!current())return
   const selection=window.getSelection()
   selection.selectAllChildren(at('preview'))
   log(t('Copia il testo selezionato','Copy the selected text'))
  }
 }
 const first=featured(project,section)||(demo&&featured(project))
 if(!first){modal.remove();watcher.stop();return null}
 if(tour){
  const label=t('Guida Vision','Vision guide')
  at('panel').title=label
  at('panel').setAttribute('aria-label',label)
 }
 const singleDemo=demo&&!guided&&previews(project).length===1
 at('panel').hidden=singleDemo
 panel(!singleDemo)
 // The exit control must be usable even during a slow first file read.
 modal.showModal()
 inspectScenes()
 choose(first)
 return {close}
}
