import {liveLabel} from './live-review.js?v=8c2e4d0146aca6'
import {t,language} from './lingua.js'
import {archiveIndex,context} from './review-context.js?v=8c2e4d0146aca6'
import {watch} from './review-watch.js?v=8c2e4d0146aca6'
import {cloud} from './review-cloud.js?v=8c2e4d0146aca6'
import {clock,timing,coordinates,markPicture,technical} from './review-note.js?v=8c2e4d0146aca6'
import {feedback,plain} from './review-diff.js?v=8c2e4d0146aca6'
import {sceneInfo} from './review-scene.js?v=8c2e4d0146aca6'
import {source,featured,report,previews,sections,reviewGroups} from './previews.js?v=8c2e4d0146aca6'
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
const snapshot=f=>f.path.startsWith('versions/')||f.path.startsWith('revisions/')||f.path.startsWith('.monitor/')
async function locationOf(p,f){
 const parts=f.path.split('/'),name=parts.pop()
 if([...parts,name].some(x=>!x||x==='.'||x==='..'||/[\\:]/.test(x)))throw Error()
 let dir=p.directory
 for(const part of parts)dir=await dir.getDirectoryHandle(part)
 return {dir,name}
}
async function read(p,f){
 const {dir,name}=await locationOf(p,f)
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
 if(/\.rvp$/i.test(file.path))return (await import('./review-rvp.js?v=8c2e4d0146aca6')).decode(blob,limit)
 if(/\.gl(b|tf)$/i.test(file.path))return (await import('./review-glb.js?v=8c2e4d0146aca6')).glb(blob,limit)
 return (await import('./review-geometry.js?v=8c2e4d0146aca6')).geometry(blob,limit)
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

export function openReview(initial,workspace,onclose,{section,vision,audioDir,openAudio}={}){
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
   <div class="rv-copy">
    <div class="rv-line"><strong>${t('Nota per la tua AI','Note for your AI')}</strong><span data-r="time"></span></div>
    <textarea data-r="note" rows="2" maxlength="400" placeholder="${t('Cosa vuoi cambiare?','What would you change?')}" aria-label="${t('Nota per la tua AI','Note for your AI')}"></textarea>
    <div data-r="ref"></div>
    <details data-r="details"><summary>${t('Riferimento','Reference')}</summary><pre data-r="preview"></pre></details>
    <div class="rv-line">
     <button data-r="mark" aria-pressed="false">
      <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 1v7m0 8v7M1 12h7m8 0h7"/></svg>
      <span></span>
     </button>
     <button data-r="copy">${t('Copia per AI','Copy for AI')} ↗</button>
    </div>
    <div data-r="notice" role="status"></div>
    <textarea data-r="manual" readonly hidden></textarea>
   </div>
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
 let retryCount=0,project=initial,chosen,loaded=null,token=0,live=true,dead=false,failed=false,shot=0,part=null,pose='',archive,blocked=false
 const status=s=>{at('status').textContent=s}
 const watching=()=>liveLabel(project.live,it)||t('In ascolto','Watching')
 const log=msg=>{at('notice').textContent=msg}
 let area=null,unmark
 const mark=at('mark'),note=at('note'),drafts=new Map()
 const draftKey=()=>loaded?.file.path+'#'+(loaded?.shot||0)
 function message(){
  if(!loaded||blocked)return ''
  const {file,info}=loaded
  const request=feedback({project:project.id,file:file.path,version:file.version,
   scene:info?.shots[shot]?.label,pose:loaded.data?.expressions?.[pose],
   part:loaded.data?(loaded.data.parts?.[part]||part):null,note:note.value},it)
  if(note.value.trim()&&!request.includes('«'+note.value.trim().replace(/\s+/gu,' ')+'»'))return ''
  const paths=[]
  for(const path of new Set([file.path,loaded.modelPath].filter(Boolean))){
   if(path.split('/').every(s=>plain(s,255)===s))paths.push('projects/'+project.id+'/'+path)
  }
  return [request,...paths,...technical(loaded,project,shot,area,it)].join('\n')
 }
 const invalidNote=t('Usa testo semplice senza link o percorsi.','Use plain text without links or paths.')
 function preview(){
  at('preview').textContent=loaded?message()||invalidNote:''
 }
 function reference(){
  if(at('details').open)preview()
  const {seconds,frame}=timing(loaded,project.live,shot)
  at('time').textContent=[Number.isFinite(seconds)?clock(seconds):'',frame!=null?'#'+frame:''].filter(Boolean).join(' · ')
  const spatial=coordinates(area,it)
  at('ref').textContent=spatial||(unmark?t('Clic per un punto, trascina per un’area.','Click for a point, drag for an area.'):
    loaded?.data?(part==null?t('Tocca il modello per indicare un punto.','Pick a point on the model.'):loaded.data.parts?.[part]||t('Parte ','Part ')+part):'')
  mark.hidden=!loaded?.media&&part==null
  press(mark,!!unmark||part!=null)
  mark.querySelector('span').textContent=unmark||part!=null?t('Rimuovi','Clear'):t('Indica','Mark')
 }
 function clearArea(){
  unmark?.();unmark=null;area=null
  at('manual').hidden=true;log('')
 }
 mark.onclick=()=>{
  if(!loaded||blocked)return
  if(unmark||loaded.data){clearArea();if(loaded.data)pickPart(null);reference();return}
  if(live)follow(false)
  loaded.media.pause?.();loaded.fx?.pause()
  unmark=markPicture(loaded,v=>{area=v;reference()})
  reference()
 }
 function pin(){
  if(!loaded||blocked)return
  if(live)follow(false)
  loaded.media?.pause?.();loaded.fx?.pause();reference()
 }
 note.onfocus=pin
 note.oninput=()=>{log('');at('manual').hidden=true;if(at('details').open)preview()}
 at('details').ontoggle=()=>{if(at('details').open)pin();else at('preview').textContent=''}
 const still=n=>!dead&&n===token
 const get=path=>project.files.find(f=>f.path===path)
 const folder=at('folder'),trash=at('trash')
 trash.hidden=!vision
 trash.onclick=async()=>{
  const {openBin}=await import('./vision-bin.js?v=8c2e4d0146aca6')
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
 const labels={video:t('Altri video','More videos'),model:t('Modelli','Models'),image:t('Immagini','Images'),
  banner:'Banner',scene:t('Scene','Scenes'),history:t('Revisioni','Revisions'),technical:t('Dati tecnici','Technical data')}
 function index(){
  modal.querySelector('h2').textContent=project.title
  const files=at('files'),y=files.scrollTop
  const opened=new Set([...files.querySelectorAll('details[open][data-group]')].map(d=>d.dataset.group))
  const focus=document.activeElement
  const rows=previews(project).filter(viewable)
  rows.push(...project.files.filter(f=>f.kind==='scene'&&viewable(f)))
  const selected=chosen?.path,groups=reviewGroups(rows,selected,project.live)
  files.replaceChildren()
  function row(f){
   const b=button('',()=>{follow(false);choose(f)})
   b.dataset.path=f.path;b.title=f.path
   b.append(element('span',basename(f.path)),element('small',f.version||(/\.rvp$/i.test(f.path)?t('Particelle','Particles'):names[f.kind])))
   press(b,f.path===selected)
   return b
  }
  if(chosen)files.append(row(chosen))
  const tech=element('details'),audio=element('div',null,'rv-linked')
  const links=project.links||[]
  context(audio,{...project,links:links.filter(l=>!l.historical)},workspace,openAudio,log,archive,audioDir)
  const prior=links.filter(l=>l.historical)
  if(prior.length){
   const history=element('details')
   history.append(element('summary',t('Versioni audio precedenti','Previous audio versions')+' · '+prior.length))
   context(history,{...project,links:prior},workspace,openAudio,log,null,audioDir)
   tech.append(history)
  }
  const components=audio.querySelector('details')
  if(components)tech.append(components)
  if(audio.childElementCount)files.append(audio)
  function fold(key,count){
   const d=key==='technical'?tech:element('details')
   const summary=element('summary',key==='video'&&chosen?.kind!=='video'?'Video':labels[key])
   if(count)summary.append(element('small',String(count)))
   d.dataset.group=key;d.open=opened.has(key)
   d.prepend(summary);files.append(d)
   return d
  }
  for(const key of ['video','banner','model','image','scene','history','technical']){
   const group=groups.get(key)||[]
   if(!group.length&&key!=='technical')continue
   const d=fold(key,key==='technical'?0:group.length)
   const duplicates=new Set(),seen=new Set()
   for(const f of group){
    const name=basename(f.path)
    if(seen.has(name))duplicates.add(name)
    seen.add(name)
   }
   for(const f of group){
    const b=row(f)
    if(duplicates.has(b.firstChild.textContent))b.firstChild.textContent=f.path
    d.append(b)
   }
  }
  tech.append(button(t('Dati archiviati ↗','Archived data ↗'),async()=>{const d=await import('./archive-view.js?v=8c2e4d0146aca6');d.archive(project.id)}))
  if(focus?.dataset.path||focus?.parentNode?.dataset?.group){
   const target=[...files.querySelectorAll('[data-path],summary')].find(el=>
    focus.dataset.path?el.dataset.path===focus.dataset.path:el.parentNode.dataset.group===focus.parentNode.dataset.group)
   if(target)target.focus({preventScroll:true})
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
  chosen=f;failed=false;folder.disabled=true;folder.title='';mark.disabled=at('copy').disabled=true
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
   }else if(['image','video'].includes(f.kind)){
    if(/\.svg$/i.test(f.path))throw Error('format')
    const media=await readyMedia(await read(project,f),f.kind==='video')
    next.node=element('div',null,'rv-media')
    next.media=media.node;next.release=media.release;next.node.append(media.node)
    const side=f.path+'.matter.json';next.deps.add(side)
    if(get(side)){
     next.ink=element('canvas');next.node.append(next.ink)
     const {overlay}=await import('./review-overlay.js?v=8c2e4d0146aca6')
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
   if(prev){
    if(note.value)drafts.set(draftKey(),note.value)
    else drafts.delete(draftKey())
   }
   next.shot=shot
   clearArea()
   selection(next,prev)
   loaded=next;retryCount=0;dispose(prev)
   note.value=drafts.get(draftKey())||''
   folder.disabled=mark.disabled=at('copy').disabled=false;folder.title=relative(f)
   if(next.media?.controls){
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
   status(live?watching():t('Vista fissata','Pinned view'))
  }catch(e){
   dispose(next)
   if(!still(n))return
   if(!loaded){
    invalid.add(stamp(f))
    const fallback=featured({...project,files:project.files.filter(viewable)},section||f.kind)
    if(fallback&&invalid.size<8)return choose(fallback)
    close(true);return
   }
   shot=loaded.shot;chosen=loaded.file;folder.disabled=mark.disabled=at('copy').disabled=false;folder.title=relative(chosen);index()
   const limit=e instanceof RangeError||e.code==='LIMIT'||e.code==='RVP_LIMIT'||e.message==='size'
   const unavailable=limit||e.message==='format'||e.code==='RVP_UNSUPPORTED'
   failed=!unavailable&&++retryCount<=2
   status((limit?t('Oltre i limiti di anteprima','Preview limit exceeded'):failed?t('File incompleto','Incomplete file'):t('Anteprima non disponibile','Preview unavailable'))+(loaded?t(' · Resta la vista precedente',' · Previous view retained'):''))
  }
 }
 async function refresh(p,changes){
  if(dead||!live)return
  const progress=JSON.stringify(project.live)!==JSON.stringify(p.live)
  if(JSON.stringify(project.links)!==JSON.stringify(p.links)) {
   project=p;index()
  }
  project=p
  if(blocked){blocked=false;failed=true}
  if(progress)status(watching())
  if(!changes.length&&!failed&&!progress)return
  if(changes.length){retryCount=0;await inspectScenes();if(dead||!live)return}
  const next=changes.find(c=>c.type!=='removed'&&viewable(c.file)&&!snapshot(c.file)&&
   (!section||c.file.kind==='scene'&&section==='model'||sections({files:[c.file]}).includes(section)))?.file
  const current=get(chosen?.path),held=viewable(current)?current:null
  const related=changes.some(c=>loaded?.deps.has(c.file.path))
  const primary=featured({...p,files:p.files.filter(viewable)},section)
  if(!primary){close();return}
  const keep=held&&(related||held.kind==='video'&&next?.kind!=='video')
  const target=section==='video'&&p.live||!held||snapshot(chosen)?primary:keep?held:next||held
  if(failed||stamp(chosen)!==stamp(target)||changes.some(c=>loaded?.deps.has(c.file.path)))
   await choose(target,target.path===chosen?.path)
  else index()
 }
 const watcher=watch(project,workspace,refresh,state=>{
  blocked=true
  if(state==='permission'){
   ++token;dispose(loaded);loaded=null;folder.disabled=true;folder.title='';clearArea();part=null;reference();drafts.clear();note.value='';at('manual').value='';at('preview').textContent=''
   for(const k of ['view','files','shots','controls','type'])at(k).replaceChildren()
   status(t('Accesso revocato · Riapri la cartella','Access revoked · Reopen folder'))
  }else status(t('In attesa della cartella','Waiting for folder'))
 })
 const close=(unavailable=false)=>{
  if(dead)return
  dead=true;token++;watcher.stop();clearArea();dispose(loaded);modal.close();modal.remove();onclose(unavailable)
 }
 at('exit').onclick=()=>close()
 modal.oncancel=e=>{e.preventDefault();close()}
 modal.onkeydown=e=>e.stopPropagation()
 at('follow').onclick=()=>follow(!live)
 at('copy').onclick=async()=>{
  if(!loaded||blocked)return
  if(loaded.media?.seeking){log(t('Attendi il fotogramma.','Wait for the frame.'));return}
  pin()
  const msg=message()
  if(!msg){log(invalidNote);return}
  const manual=at('manual')
  try{await navigator.clipboard.writeText(msg);manual.hidden=true;log(t('Riferimento copiato','Reference copied'))}
  catch{manual.hidden=false;manual.value=msg;manual.select()}
 }
 const first=featured(project,section)
 if(!first){modal.remove();watcher.stop();return null}
 index();inspectScenes()
 archiveIndex(project).then(value=>{if(!dead&&!blocked&&value){archive=value;index()}})
 choose(first)
 return {close}
}
