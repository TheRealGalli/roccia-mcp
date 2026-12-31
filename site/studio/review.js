import {t,language} from './lingua.js'
import {archiveIndex,context} from './review-context.js'
import {watch} from './review-watch.js'
import {cloud} from './review-cloud.js'
import {describe,feedback} from './review-diff.js'
import {sceneInfo} from './review-scene.js'
import {trajectory} from './regia.js'
const it=language==='it'
const names={scene:t('Scena','Scene'),model:t('Modello','Model'),image:t('Immagine','Image'),video:'Video',other:t('Documento','Document')}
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
const source=f=>f&&f.kind!=='other'&&!f.path.toLowerCase().endsWith('.matter.json')
const snapshot=f=>f.path.startsWith('versions/')||f.path.startsWith('revisions/')||f.path.startsWith('.monitor/')
const featured=p=>p.files.find(f=>f.kind==='video'&&/(film-finito|finale?|master|definitivo)\./i.test(f.path))||p.files.find(f=>f.kind==='scene'&&!snapshot(f))||p.files.find(f=>p.kind==='model'&&/\.glb$/i.test(f.path)&&p.files.some(g=>g.path===f.path.slice(0,-4)+'.rvp'))||p.files.find(f=>f.kind===p.kind)||p.files.find(source)||p.files[0]
async function read(p,f){
 const parts=f.path.split('/'),name=parts.pop()
 if([...parts,name].some(x=>!x||x==='.'||x==='..'||/[\\:]/.test(x)))throw Error()
 let dir=p.directory
 for(const part of parts)dir=await dir.getDirectoryHandle(part)
 const file=await (await dir.getFileHandle(name)).getFile()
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
 const limit=innerWidth<700?5000:14000
 if(/\.rvp$/i.test(file.path))return (await import('./review-rvp.js')).decode(blob,limit)
 if(/\.gl(b|tf)$/i.test(file.path))return (await import('./review-glb.js')).glb(blob,limit)
 return (await import('./review-geometry.js')).geometry(blob,limit)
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

export function openReview(initial,workspace,onclose,{audioDir,openAudio}={}){
 const modal=element('dialog',null,'rv-reader')
 modal.setAttribute('aria-label',t('Revisione Vision','Vision review'))
 modal.innerHTML=`
 <header><button data-r="exit">← ${t('Progetti','Projects')}</button><h2></h2>
  <button data-r="follow" aria-pressed="true">${t('Segui modifiche','Follow changes')}</button></header>
 <section class="rv-body">
  <div class="rv-work">
   <div class="rv-line"><span data-r="type"></span><span data-r="status" role="status"></span></div>
   <div data-r="view"></div>
   <div class="rv-line rv-options" data-r="controls"></div>
   <div data-r="shots"></div>
  </div>
  <aside>
   <div class="rv-line"><strong>${t('Archivio','Archive')}</strong><span data-r="count"></span></div>
   <div data-r="files"></div>
   <div class="rv-line"><strong>${t('Modifiche','Changes')}</strong><span>${t('Sola lettura','Read only')}</span></div>
   <div data-r="log" aria-live="polite"></div>
   <div class="rv-copy">
    <input data-r="note" maxlength="400" placeholder="${t('Nota per la tua AI','Note for your AI')}" aria-label="${t('Nota per la tua AI','Note for your AI')}">
    <button data-r="copy">${t('Copia per AI','Copy for AI')} ↗</button>
    <textarea data-r="manual" readonly hidden></textarea>
   </div>
  </aside>
 </section>`
 document.body.append(modal)
 const at=k=>modal.querySelector('[data-r='+k+']')
 let retryCount=0,project=initial,chosen,loaded=null,token=0,live=true,dead=false,failed=false,shot=0,part=null,pose='',archive,blocked=false
 const status=s=>{at('status').textContent=s}
 const log=(msg)=>{
  const line=element('p',msg)
  line.prepend(element('time',new Date().toLocaleTimeString(it?'it-IT':'en-GB',{hour12:false})))
  const list=at('log');list.prepend(line);while(list.childElementCount>15)list.lastChild.remove()
 }
 const still=n=>!dead&&n===token
 const get=path=>project.files.find(f=>f.path===path)
 function index(){
  modal.querySelector('h2').textContent=project.title
  const files=at('files'),y=files.scrollTop
  const rows=project.files.filter(f=>!f.path.toLowerCase().endsWith('.matter.json'))
  at('count').textContent=String(rows.length).padStart(2,'0')
  const groups=[[t('Progetto','Project'),rows.filter(f=>!snapshot(f)&&f.kind==='scene')],
   [t('Materiali','Assets'),rows.filter(f=>!snapshot(f)&&f.kind!=='scene')],
   [t('Revisioni','Revisions'),rows.filter(snapshot)]]
  files.replaceChildren()
  files.append(button(t('Dati archiviati ↗','Archived data ↗'),async()=>{const d=await import('./archive-view.js');d.archive(project.id)}))
  context(files,project,workspace,openAudio,log,archive,audioDir)
  for(const [name,list] of groups){
   if(!list.length)continue
   files.append(element('h3',name))
   for(const f of list){
    const b=button('',()=>{follow(false);choose(f)})
    b.dataset.path=f.path;b.title=f.path
    b.append(element('span',basename(f.path)),element('small',f.version||(/\.rvp$/i.test(f.path)?t('Particelle','Particles'):names[f.kind])))
    press(b,f.path===chosen?.path);files.append(b)
   }
  }
  files.scrollTop=y
 }
 function follow(value){
  live=value;press(at('follow'),live)
  at('follow').textContent=value?t('Segui modifiche','Follow changes'):t('Riprendi live','Resume live')
  if(value){failed=true;status(t('Sincronizzo…','Syncing…'))}
  else status(t('Vista fissata','Pinned view'))
  watcher.pause(!value)
 }
 function pickPart(v){
  part=v;loaded?.viewer?.focus(v)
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
   const b=button('',()=>{if(i!==shot||loaded?.camera){shot=i;choose(chosen,true,true)}})
   b.append(element('small',s.start.toFixed(2)+' s · '+s.duration.toFixed(2)+' s'),element('span',s.label),element('small',[s.camera,s.angle?.map(a=>a+'°').join(' / ')].filter(Boolean).join(' · ')||'—'))
   press(b,shot===i);strip.append(b)
  }
  strip.children[shot]?.scrollIntoView?.({block:'nearest',inline:'nearest'})
 }
 function cameraControls(next,controls){
  const player=next.camera
  const toggle=button('',()=>{
   if(player.playing)player.pause()
   else player.play()
   sync()
  })
  const slider=element('input')
  slider.type='range';slider.min=0;slider.max=player.duration;slider.step='any'
  slider.setAttribute('aria-label',t('Tempo della camera','Camera time'))
  slider.style.cssText='flex:1;min-width:100px;accent-color:var(--arancio)'
  slider.oninput=()=>{player.seek(slider.valueAsNumber);sync()}
  let raf
  function sync(){
   cancelAnimationFrame(raf)
   slider.value=player.time
   slider.setAttribute('aria-valuetext',player.time.toFixed(2)+' s')
   const caption=player.playing?t('Ⅱ Pausa','Ⅱ Pause'):t('▶ Riproduci','▶ Play')
   if(toggle.textContent!==caption)toggle.textContent=caption
   const current=next.info.shots.findLastIndex(s=>s.start<=player.time)
   if(current>=0&&current!==shot){
    shot=current
    if(loaded===next){
     const strip=at('shots')
     Array.from(strip.children).forEach((b,i)=>press(b,i===shot))
     strip.children[shot]?.scrollIntoView?.({block:'nearest',inline:'nearest'})
    }
   }
   if(player.playing)raf=requestAnimationFrame(sync)
  }
  next.stopCamera=()=>{cancelAnimationFrame(raf);slider.oninput=toggle.onclick=null}
  controls.append(toggle,slider)
  sync()
 }
 function selection(next,prev){
  const controls=at('controls')
  controls.replaceChildren()
  if(next.info)controls.append(element('span',next.info.duration.toFixed(2)+' s · '+next.info.fps+' fps'))
  if(next.camera)cameraControls(next,controls)
  if(next.data){
   const data=next.data
   const ids=[...new Set(data.points.map(p=>p.part))].sort((a,b)=>a-b)
   const canvas=next.node
   if(prev?.viewer&&prev.modelPath===next.modelPath){
    next.node=prev.node;next.viewer=prev.viewer;prev.viewer=null;next.viewer.setData(data)
   }else{
    next.viewer=cloud(canvas,data)
    canvas.addEventListener('part',e=>pickPart(part===e.detail?null:e.detail))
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
     pose=id;next.viewer.setData(id===''?data:data.pose(Number(id)))
    })
    if(pose!==''&&data.expressions[pose]){sel.value=pose;sel.onchange()}else pose=''
   }
  }
  if(next.fx){
   const btn=button(t('Originale','Original'),()=>{next.ink.hidden=!next.ink.hidden;press(btn,next.ink.hidden)})
   press(btn,next.ink.hidden)
   controls.append(element('span',next.fx.layers+t(' livelli',' layers')),btn)
   if(!next.media.controls){
    const b=button('▶ / Ⅱ',()=>next.fx.playing?next.fx.pause():next.fx.play());b.title=t('Riproduci o metti in pausa','Play or pause');controls.append(b)
   }
  }
 }
 function dispose(item){
  item?.stopCamera?.();item?.camera?.destroy();item?.viewer?.destroy();item?.fx?.destroy();item?.release?.()
 }
 async function choose(f,retain=false,jump=false){
  if(!f)return
  const n=++token
  if(!retain){shot=0;retryCount=0}
  chosen=f;failed=false
  index()
  status(t('Lettura…','Reading…'))
  const next={file:f,deps:new Set([f.path])}
  try{
   let model=f.kind==='model'?f:null
   if(f.kind==='scene'||f.kind==='other'&&/\.json$/i.test(f.path)){
    next.json=await documentOf(project,f)
    next.info=sceneInfo(next.json)
    shot=Math.min(shot,Math.max(0,next.info.shots.length-1))
    const path=next.info.shots[shot]?.model
    if(path){
     model=get(path)||get('assets/'+path)
     next.deps.add(model?.path||path)
     if(!model&&!path.includes('/'))next.deps.add('assets/'+path)
    }
    const label=next.info.shots[shot]?.label||next.info.title||basename(f.path)
    next.node=element('div',null,'rv-title')
    next.node.append(element('h3',label),element('p',path?t('Modello non ancora disponibile','Waiting for model'):t('Struttura del documento','Document structure')))
    if(!next.info.shots.length)next.node.append(element('p',Object.keys(next.json).slice(0,12).join(' · ')))
    if(!model&&next.info.shots.length){
     // Use the reader's frame-aligned boundaries only for complete, timed shot lists.
     const data=next.json,acts=Array.isArray(data.acts),rows=acts?data.acts:data.shots
     const duration=acts?data.duration:data.video?.duration
     if(Array.isArray(rows)&&rows.length===next.info.shots.length&&Number.isFinite(duration)&&duration>0&&duration<=900
       &&rows.every((r,i)=>Number.isFinite(r?.from??(i?undefined:0)))){
      const timed=rows.map((r,i)=>({...r,from:next.info.shots[i].start}))
      const aligned=acts?{...data,acts:timed,duration:next.info.duration}:
       {...data,shots:timed,video:{...data.video,duration:next.info.duration}}
      const canvas=element('canvas')
      next.camera=trajectory(canvas,aligned,shot)
      if(next.camera){
       next.node=canvas
       canvas.setAttribute('aria-label',t('Curve di camera per scena','Camera curves by shot'))
       if(retain&&!jump&&loaded?.camera&&loaded.file.path===f.path){
        next.camera.seek(loaded.camera.time)
        if(loaded.camera.playing&&next.camera.time<next.camera.duration)next.camera.play()
       }
      }
     }
    }
   }
   if(model){
    next.modelPath=model.path
    next.modelStamp=stamp(model)
    next.data=loaded?.modelStamp===next.modelStamp?loaded.data:await modelOf(project,model)
    next.node=element('canvas')
    next.node.setAttribute('aria-label',t('Campione 3D · trascina per ruotare','3D sample · drag to orbit'))
   }else if(['image','video'].includes(f.kind)){
    if(/\.svg$/i.test(f.path))throw Error('format')
    const media=await readyMedia(await read(project,f),f.kind==='video')
    next.node=element('div',null,'rv-media')
    next.media=media.node;next.release=media.release;next.node.append(media.node)
    const side=f.path+'.matter.json';next.deps.add(side)
    if(get(side)){
     next.ink=element('canvas');next.node.append(next.ink)
     const {overlay}=await import('./review-overlay.js')
     next.fx=overlay(next.media,next.ink,await documentOf(project,get(side)))
    }
   }
   if(!next.node)throw Error('format')
   if(!still(n)){dispose(next);return}
   const prev=loaded
   if(next.json&&prev?.json){
    for(const d of describe(prev.json,next.json,it).slice(0,5))log(d)
    const a=prev.info?.shots[shot]?.angle,b=next.info.shots[shot]?.angle
    if(a&&b&&a.join()!==b.join())log(t('Camera','Camera')+' · '+a.join('° / ')+'° → '+b.join('° / ')+'°')
   }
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
   selection(next,prev)
   loaded=next;retryCount=0;dispose(prev)
   sceneStrip(next.info)
   at('type').textContent=basename(f.path)+(next.data?t(' · Campione 3D',' · 3D sample'):next.camera?t(' · Curve di camera',' · Camera curves'):next.info?t(' · Regia',' · Shot list'):'')
   status(live?t('In ascolto','Watching'):t('Vista fissata','Pinned view'))
  }catch(e){
   dispose(next)
   if(!still(n))return
   const limit=e instanceof RangeError||e.code==='LIMIT'||e.code==='RVP_LIMIT'||e.message==='size'
   const unavailable=limit||e.message==='format'||e.code==='RVP_UNSUPPORTED'
   failed=!unavailable&&++retryCount<=2
   status((limit?t('Oltre i limiti di anteprima','Preview limit exceeded'):failed?t('File incompleto','Incomplete file'):t('Anteprima non disponibile','Preview unavailable'))+(loaded?t(' · Resta la vista precedente',' · Previous view retained'):''))
  }
 }
 async function refresh(p,changes){
  if(dead||!live)return
  if(JSON.stringify(project.links)!==JSON.stringify(p.links)) {
   project=p;index();log(t('Collegamenti Audio aggiornati','Audio links updated'))
  }
  project=p
  if(blocked){blocked=false;failed=true}
  if(!changes.length&&!failed)return
  if(changes.length)retryCount=0
  for(const {file,type} of changes.slice(0,5).reverse()){
   log(({changed:t('Aggiornato','Updated'),added:t('Aggiunto','Added'),removed:t('Rimosso','Removed')})[type]+' · '+basename(file.path))
  }
  const next=changes.find(c=>c.type!=='removed'&&source(c.file)&&!snapshot(c.file))?.file
  const held=get(chosen?.path)
  const related=changes.some(c=>loaded?.deps.has(c.file.path))
  const target=chosen&&snapshot(chosen)?featured(p):held&&related?held:next||held||featured(p)
  if(!target){++token;dispose(loaded);loaded=null;chosen=null;index();for(const k of ['view','shots','controls','type'])at(k).replaceChildren();status(t('In attesa di file','Waiting for files'));return}
  if(failed||stamp(chosen)!==stamp(target)||changes.some(c=>loaded?.deps.has(c.file.path)))
   await choose(target,target.path===chosen?.path)
  else index()
 }
 const watcher=watch(project,workspace,refresh,state=>{
  blocked=true
  if(state==='permission'){
   ++token;dispose(loaded);loaded=null
   for(const k of ['view','files','log','shots','controls','type'])at(k).replaceChildren()
   status(t('Accesso revocato · Riapri la cartella','Access revoked · Reopen folder'))
  }else status(t('In attesa della cartella','Waiting for folder'))
 })
 const close=()=>{
  if(dead)return
  dead=true;token++;watcher.stop();dispose(loaded);modal.close();modal.remove();onclose()
 }
 at('exit').onclick=close
 modal.oncancel=e=>{e.preventDefault();close()}
 modal.onkeydown=e=>e.stopPropagation()
 at('follow').onclick=()=>follow(!live)
 at('copy').onclick=async()=>{
  if(!loaded||blocked)return
  const file=loaded.file,info=loaded.info
  const frame=loaded.fx?.frame??(loaded.camera?Math.min(Math.floor(loaded.camera.time*info.fps),Math.round(info.duration*info.fps)-1):
   info?.shots[shot]?Math.round(info.shots[shot].start*info.fps):undefined)
  const msg=feedback({project:project.id,file:file.path,version:file.version,frame,scene:info?.shots[shot]?.label,pose:loaded.data?.expressions?.[pose],part:loaded.data?(loaded.data.parts?.[part]||part):null,note:at('note').value},it)
  if(at('note').value.trim()&&!msg.includes('«'+at('note').value.trim().replace(/\s+/gu,' ')+'»')){
   log(t('Nota non copiata. Usa testo semplice senza link o percorsi.','Note not copied. Use plain text without links or paths.'))
   return
  }
  const manual=at('manual')
  try{await navigator.clipboard.writeText(msg);manual.hidden=true;log(t('Riferimento copiato','Reference copied'))}
  catch{manual.hidden=false;manual.value=msg;manual.select()}
 }
 modal.showModal();index()
 archiveIndex(project).then(value=>{if(!dead&&!blocked&&value){archive=value;index()}})
 log(t('Seguo i file locali','Watching local files'))
 if(featured(project))choose(featured(project));else {
  status(project.links.length?t('Solo dati AV','AV data only'):t('In attesa di file','Waiting for files'))
  if(project.links.length){
   const landing=element('div',null,'rv-title'),scores=project.links.filter(x=>x.revision&&!x.historical)
   landing.append(element('h3',scores.length?t('Partiture AV','AV scores'):t('Mappe audio','Timing maps')),
    element('p',t('Nessuna anteprima visiva disponibile. Apri una versione audio dall’archivio.','No visual preview available. Choose an audio version in the archive.')))
   at('view').append(landing)
  }
 }
 return {close}
}
