import {liveLabel} from './live-review.js?v=8cf9e9e43a0620'
import {t,language} from './lingua.js'
import {context} from './review-context.js?v=8cf9e9e43a0620'
import {watch} from './review-watch.js?v=8cf9e9e43a0620'
import {cloud} from './review-cloud.js?v=8cf9e9e43a0620'
import {technical} from './review-note.js?v=8cf9e9e43a0620'
import {plain} from './review-diff.js?v=8cf9e9e43a0620'
import {sceneInfo} from './review-scene.js?v=8cf9e9e43a0620'
import {source,featured,report,previews,sections,reviewGroups} from './previews.js?v=8cf9e9e43a0620'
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
async function modelOf(project,file){
 const blob=await read(project,file)
 const limit=innerWidth<700?5000:file.file && /[.]ply$/i.test(file.path)?48000:14000
 if(/\.rvp$/i.test(file.path))return (await import('./review-rvp.js?v=8cf9e9e43a0620')).decode(blob,innerWidth<700?12000:60000)
 if(/\.gl(b|tf)$/i.test(file.path))return (await import('./review-glb.js?v=8cf9e9e43a0620')).glb(blob,limit)
 return (await import('./review-geometry.js?v=8cf9e9e43a0620')).geometry(blob,limit)
}
function readyMedia(file,video){
 const node=document.createElement(video?'video':'img'),url=URL.createObjectURL(file)
 if(video){node.muted=true;node.controls=true;node.playsInline=true;node.preload='auto'}
 else node.alt=file.name
 const release=()=>{if(video)node.pause();node.removeAttribute('src');URL.revokeObjectURL(url)}
 return new Promise((ok,fail)=>{
  const finish=valid=>{
   clearTimeout(timer);node.onloadeddata=node.onload=node.onerror=null
   if(valid)ok({node,release})
   else{release();fail(Error('format'))}
  }
  const timer=setTimeout(()=>finish(false),12000)
  node[video?'onloadeddata':'onload']=()=>finish(true)
  node.onerror=()=>finish(false)
  node.src=url
 })
}

export function openReview(initial,workspace,onclose,{section,vision,audioDir,openAudio,demo=false}={}){
 const modal=element('dialog',null,'rv-reader')
 modal.setAttribute('aria-label',t('Revisione Vision','Vision review'))
 modal.innerHTML=`
 <header><button data-r="exit">← ${demo?'Demo':t('Progetti','Projects')}</button><h2></h2>
  <div class="rv-actions"><button data-r="follow" aria-pressed="true">${t('Segui modifiche','Follow changes')}</button>
   <button data-r="panel" aria-expanded="true" aria-label="${t('Versioni','Versions')}" title="${t('Versioni','Versions')}">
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
    <strong>${t('Versioni','Versions')}</strong>
    <button data-r="folder" disabled>
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 19V5h7l2 3h9v11zM3 11h18"/></svg>
     ${t('Mostra in cartella','Show in folder')}
    </button>
    <button data-r="trash" aria-label="${t('Sposta nel cestino…','Move to trash…')}" title="${t('Sposta nel cestino…','Move to trash…')}">
     <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
    </button>
   </div>
   <div data-r="files"></div>
   <div data-r="notice" role="status"></div>
   <details class="rv-copy" data-r="details">
    <summary>${t('Riferimento tecnico','Technical reference')}</summary>
    <pre data-r="preview"></pre>
    <button data-r="copy">${t('Copia riferimento','Copy reference')}</button>
   </details>
  </aside>
 </section>`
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
 let retryCount=0,project=initial,chosen,loaded=null,token=0,live=true,dead=false,failed=false,shot=0,part=null,pose='',blocked=false
 const status=s=>{at('status').textContent=s}
 const watching=()=>{
  if(demo)return ''
  if(!live)return t('Vista fissata','Pinned view')
  const label=liveLabel(project.live,it)
  return (label||t('In ascolto','Watching'))+(project.live?.frame&&!project.live.final?t(' fotogrammi',' frames'):'')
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
  const lines=technical(loaded,{...project,links:audioLinks()},shot,area,it)
  if(loaded.sample){
   const {name,index,x,y,xUnit,yUnit}=loaded.sample
   lines.push(name+' · '+t('Campione ','Sample ')+(index+1),'X '+x+' '+xUnit+' · Y '+y+' '+yUnit)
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
 const get=path=>project.files.find(f=>f.path===path)
 const folder=at('folder'),trash=at('trash')
 trash.hidden=demo||!vision
 folder.hidden=at('details').hidden=at('follow').hidden=demo
 trash.onclick=async()=>{
  const {openBin}=await import('./vision-bin.js?v=8cf9e9e43a0620')
  if(!dead&&!blocked){
   const wasLive=live
   if(wasLive)follow(false)
   openBin(vision,project,changed=>{if(changed)close();else if(wasLive&&!dead)follow(true)},loaded?.file.path)
  }
 }
 const relative=file=>[vision?.name||'Roccia Vision','projects',project.id,file.path].join('/')
 folder.onclick=async()=>{
  if(!loaded||blocked)return
  const file=loaded.file
  try{
   const {dir,name}=await locationOf(project,file)
   await dir.getFileHandle(name)
   if(dead||blocked||loaded?.file.path!==file.path)return
   if(window.showOpenFilePicker){
    // Use the OS file browser for inspection only. Never read or import its selection.
    await window.showOpenFilePicker({startIn:dir,multiple:false})
    return
   }
  }catch(e){if(e.name==='AbortError')return}
  if(dead||blocked||loaded?.file.path!==file.path)return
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
 const labels={lab:t('Laboratorio','Lab'),video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images'),
  banner:'Banner',scene:t('Scene','Scenes'),history:t('Revisioni','Revisions'),audio:t('Versioni audio','Audio versions')}
 const work=modal.querySelector('.rv-work'),aside=modal.querySelector('aside')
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
 let gallery=[],lastGroup
 function browse(f){
  if(!f||blocked||dead)return
  if(!demo)follow(false)
  choose(f)
 }
 function move(step){
  if(gallery.length<2)return
  const i=gallery.findIndex(f=>f.path===chosen?.path)
  browse(gallery[i<0?(step<0?gallery.length-1:0):(i+step+gallery.length)%gallery.length])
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
  const order=['video','banner','model','image','lab','scene','history']
  // After completion the last render still remains a browsable image, once.
  const stills=groups.get('technical')?.filter(f=>f.kind==='image')
  if(stills?.length)groups.set('image',[...(groups.get('image')||[]),...stills])
  gallery=order.flatMap(k=>groups.get(k)||[])
  const i=gallery.findIndex(f=>f.path===selected)
  at('browse').hidden=gallery.length<2
  const position=(i<0?'–':i+1)+' / '+gallery.length
  if(at('position').textContent!==position)at('position').textContent=position
  observer?.disconnect()
  files.replaceChildren()
  function row(f){
   const b=button('',()=>browse(f))
   b.dataset.path=f.path;b.title=f.path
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
   const name=element('span',basename(f.path))
   b.append(name)
   const suffix=f.version||(f.path===project.live?.preview&&!project.live.final?'Live':f.path===project.live?.final?t('Finale','Final'):'')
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
    if(duplicates.has(basename(f.path)))b.querySelector('span').textContent=f.path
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
  if(demo)return
  live=value;press(at('follow'),live)
  at('follow').textContent=value?t('Segui modifiche','Follow changes'):t('Riprendi live','Resume live')
  status(watching())
  if(value){
   const available={...project,files:project.files.filter(viewable)}
   const target=featured(available,section)||featured(available)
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
 function selection(next,prev){
  const controls=at('controls')
  controls.replaceChildren()
  if(next.info)controls.append(element('span',next.info.duration.toFixed(2)+' s · '+next.info.fps+' fps'))
  if(next.data){
   const data=next.data
   const ids=[...new Set(data.points.map(p=>p.part))].sort((a,b)=>a-b)
   const canvas=next.node
   if(prev?.viewer&&prev.modelPath===next.modelPath){
    next.node=prev.node;next.viewer=prev.viewer;prev.viewer=null;next.viewer.setData(data)
   }else{
    next.viewer=cloud(canvas,data)
    canvas.addEventListener('part',e=>pickPart(part===e.detail?null:e.detail))
    canvas.addEventListener('sample',e=>{if(part!=null){area={xyz:e.detail};pin()}})
    part=null;pose=''
   }
   const angle=next.info?.shots[shot]?.angle
   next.angle=angle?.join('/')
   if(angle&&(next.angle!==prev?.angle||next.modelPath!==prev?.modelPath))next.viewer.angle(...angle)
   controls.append(element('span',fmt(data.points.length)+(next.modelPath.endsWith('.rvp')?' / '+fmt(data.count)+t(' punti',' points'):t(' campioni',' samples'))))
   const list=choice(t('Parti','Parts'),[['',t('Tutto','All')+' · '+ids.length],...ids.map(id=>[id,data.parts?.[id]||t('Parte ','Part ')+id])],id=>pickPart(id===''?null:Number(id)))
   list.dataset.parts='';pickPart(ids.includes(part)?part:null)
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
 function dispose(item){
  item?.listeners?.abort();item?.viewer?.destroy();item?.fx?.destroy();item?.release?.()
 }
 async function choose(f,retain=false){
  if(!viewable(f))return
  const n=++token
  if(!retain){shot=0;retryCount=0}
  chosen=f;failed=false;folder.disabled=true;folder.title='';at('copy').disabled=true
  index()
  status(t('Lettura…','Reading…'))
  const next={file:f,deps:new Set([f.path])}
  try{
   let model=f.kind==='model'?f:null
   if(f.kind==='scene'&&scenes.has(stamp(f))){
    next.json=await documentOf(project,f)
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
    next.data=loaded?.modelStamp===next.modelStamp?loaded.data:await modelOf(project,model)
    next.node=element('canvas')
    next.node.setAttribute('aria-label',t('Campione 3D · trascina per ruotare','3D sample · drag to orbit'))
   }else if(f.kind==='lab'){
    if(f.size>1024*1024)throw Error('size')
    const {labView}=await import('./review-lab.js?v=8cf9e9e43a0620')
    const data=await documentOf(project,f)
    if(!still(n))return
    const lab=labView(data,it,sample=>{
     next.sample=sample
     if(next===loaded)reference()
    })
    next.node=lab.node;next.release=lab.release
   }else if(['image','video'].includes(f.kind)){
    if(/\.svg$/i.test(f.path))throw Error('format')
    const media=await readyMedia(await read(project,f),f.kind==='video')
    next.node=element('div',null,'rv-media')
    next.media=media.node;next.release=media.release;next.node.append(media.node)
    const side=f.path+'.matter.json';next.deps.add(side)
    if(get(side)){
     next.ink=element('canvas');next.node.append(next.ink)
     const {overlay}=await import('./review-overlay.js?v=8cf9e9e43a0620')
     next.fx=overlay(next.media,next.ink,await documentOf(project,get(side)))
    }
   }
   if(!next.node)throw Error('format')
   if(!still(n)){dispose(next);return}
   if(!modal.open)modal.showModal()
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
   next.shot=shot
   clearArea()
   selection(next,prev)
   loaded=next;retryCount=0;dispose(prev)
   folder.disabled=at('copy').disabled=false;folder.title=relative(f)
   if(next.media?.controls){
    if(demo&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
     next.media.loop=true
     next.media.play().catch(()=>{})
    }
    next.listeners=new AbortController()
    // Keep the presentation timestamp distinct from the playhead after a seek.
    if(next.media.requestVideoFrameCallback){
     const track=(_,metadata)=>{
      if(next.listeners.signal.aborted)return
      next.pts=metadata.mediaTime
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
      reference()
     },{signal:next.listeners.signal})
    }
   }
   reference()
   sceneStrip(next.info)
   at('type').textContent=(f.path===project.live?.preview?t('Anteprima · ','Preview · '):'')+basename(f.path)+(next.data?t(' · Campione 3D',' · 3D sample'):next.info?t(' · Regia',' · Shot list'):'')
   status(watching())
  }catch(e){
   dispose(next)
   if(!still(n))return
   if(!loaded){
    invalid.add(stamp(f))
    const usable={...project,files:project.files.filter(viewable)}
    const fallback=featured(usable,section||f.kind)||(demo&&featured(usable))
    if(fallback&&invalid.size<8)return choose(fallback)
    close(true);return
   }
   shot=loaded.shot;chosen=loaded.file;folder.disabled=at('copy').disabled=false;folder.title=relative(chosen)
   const limit=e instanceof RangeError||e.code==='LIMIT'||e.code==='RVP_LIMIT'||e.message==='size'
   const unavailable=limit||e.message==='format'||e.code==='RVP_UNSUPPORTED'
   if(unavailable&&stamp(f)!==stamp(chosen))invalid.add(stamp(f))
   index()
   failed=!unavailable&&++retryCount<=2
   status((limit?t('Oltre i limiti di anteprima','Preview limit exceeded'):failed?t('File incompleto','Incomplete file'):t('Anteprima non disponibile','Preview unavailable'))+(loaded?t(' · Resta la vista precedente',' · Previous view retained'):''))
  }
 }
 async function refresh(p,changes){
  if(dead)return
  const progress=JSON.stringify(project.live)!==JSON.stringify(p.live)
  const infoChanged=JSON.stringify(project.links)!==JSON.stringify(p.links)||project.title!==p.title
  project=p
  if(blocked){blocked=false;failed=true}
  if(progress)status(watching())
  if(!changes.length&&!failed&&!progress&&!infoChanged)return
  if(changes.some(({file})=>file.kind==='scene'||file.kind==='model')){
   retryCount=0;await inspectScenes()
   if(dead)return
  }
  // Manual browsing freezes the displayed sample. Keep indexing incoming versions,
  // so pausing a review never makes the file list stale.
  if(!live&&loaded){
   const same=stamp(get(loaded.file.path))===stamp(loaded.file)
   folder.disabled=!same
   if(!same)status(t('Vista fissata · File cambiato','Pinned view · File changed'))
   if(changes.length||infoChanged)index()
   return
  }
  const next=changes.find(c=>c.type!=='removed'&&viewable(c.file)&&!snapshot(c.file)&&
   (!section||c.file.kind==='scene'&&section==='model'||sections({files:[c.file]}).includes(section)))?.file
  const current=get(chosen?.path),held=viewable(current)?current:null
  const related=changes.some(c=>loaded?.deps.has(c.file.path))
  const available={...p,files:p.files.filter(viewable)}
  const primary=featured(available,section)||featured(available)
  if(!primary){close();return}
  const keep=held&&(related||held.kind==='video'&&next?.kind!=='video')
  const stream=section==='video'&&(p.live?.preview||p.live?.final)
  const target=stream||!held||snapshot(chosen)?primary:keep?held:next||held
  if(failed||stamp(chosen)!==stamp(target)||changes.some(c=>loaded?.deps.has(c.file.path)))
   await choose(target,target.path===chosen?.path)
  else if(changes.length||infoChanged)index()
 }
 const watcher=demo?{stop(){}}:watch(project,workspace,refresh,state=>{
  blocked=true
  if(state==='permission'){
   ++token;dispose(loaded);loaded=null;folder.disabled=true;folder.title='';clearArea();part=null;reference();gallery=[];at('browse').hidden=true;at('preview').textContent='';clearThumbs()
   for(const k of ['view','files','shots','controls','type'])at(k).replaceChildren()
   status(t('Accesso revocato · Riapri la cartella','Access revoked · Reopen folder'))
  }else status(t('In attesa della cartella','Waiting for folder'))
 })
 const close=(unavailable=false)=>{
  if(dead)return
  dead=true;token++;watcher.stop();clearThumbs();clearArea();dispose(loaded);modal.close();modal.remove();onclose(unavailable)
 }
 at('exit').onclick=()=>close()
 modal.oncancel=e=>{
  e.preventDefault()
  if(work.classList.contains('rv-expanded')){full.onclick();return}
  close()
 }
 modal.onkeydown=e=>{
  e.stopPropagation()
  if((loaded?.file.kind==='lab'&&at('view').contains(e.target))||e.defaultPrevented||e.metaKey||e.altKey||e.ctrlKey||e.shiftKey||e.target.closest('video,select,input,textarea,canvas,summary,.rv-location'))return
  if(['ArrowLeft','ArrowRight'].includes(e.key)&&gallery.length>1){
   e.preventDefault();move(e.key==='ArrowLeft'?-1:1)
  }
 }
 at('follow').onclick=()=>follow(!live)
 at('copy').onclick=async()=>{
  if(!loaded||blocked)return
  if(loaded.media?.seeking){log(t('Attendi il fotogramma.','Wait for the frame.'));return}
  pin()
  const msg=message()
  if(!msg)return
  try{await navigator.clipboard.writeText(msg);log(t('Riferimento copiato','Reference copied'))}
  catch{
   if(dead||blocked||!at('details').open)return
   const selection=window.getSelection()
   selection.selectAllChildren(at('preview'))
   log(t('Copia il testo selezionato','Copy the selected text'))
  }
 }
 const first=featured(project,section)||(demo&&featured(project))
 if(!first){modal.remove();watcher.stop();return null}
 const singleDemo=demo&&previews(project).length===1
 at('panel').hidden=singleDemo
 panel(!singleDemo)
 inspectScenes()
 choose(first)
 return {close}
}
