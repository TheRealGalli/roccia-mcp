import {liveLabel} from './live-review.js?v=e84d5aabc741f1'
import {archiveOnly,previews,sections} from './previews.js?v=e84d5aabc741f1'
import {attach} from './archive-store.js?v=e84d5aabc741f1'
import {t,language} from './lingua.js'
import {escapeHtml as esc} from './model.js'
import {roots} from './review-roots.js?v=e84d5aabc741f1'
import {scan} from './review-index.js?v=e84d5aabc741f1'
import {openReview} from './review.js?v=e84d5aabc741f1'
const names={all:t('Tutti','All'),audio:'Audio',vision:'Vision'}
const media={video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images')}
const keywords={video:'video film',model:'3D modello modelli models',image:'foto immagine immagini images photos'}
const matches=(p,key)=>key==='all'||key===(p.visual?'vision':'audio')
export const stamp=p=>JSON.stringify([p.title,p.kind,p.updated,p.live,p.links,p.files.map(f=>[f.path,f.kind,f.modified,f.size,f.title,f.description])])
function describe(item){
 const {visual:p,sections:types}=item
 // One route per project. The current live output takes priority over an
 // older film in the same folder, without hiding its other media.
 const kind=types.includes(p.live?.kind)?p.live.kind:types[0]
 item.visual={...p,kind}
 item.genere=types.map(k=>media[k]).join(' + ')
 item.search=['Vision',p.id,...types.map(k=>keywords[k]),...p.links.map(l=>l.project+' '+l.version),
  ...p.files.map(f=>[f.path,f.title,f.description].join(' '))].join(' ')
}
export function reviewHome({el,api,redraw,active,openAudio}){
 let visualRoot=null,paired=null,resolved=false,message='',deferred=false
 let directoryRows=[],unreadable=new Map(),progressText='',scanId=0
 let dir=null,projects=[],selected='all',timer,epoch=0,mode='',viewer=null,seen=new Map(),related=null
 const start=()=>{
  related=null;deferred=false
  const next=api()?.demo?null:api()?.reviewDirectory||null
  if(dir!==next){
   stop();dir=next
   if(dir){mode='loading';poll(epoch)}else attach(null)
  }
  return {workspace:!!dir,projects}
 }
 function stop(){
  related=null;deferred=false
  epoch++;scanId++;progressText='';clearTimeout(timer);visualRoot=null;dir=null;paired=null;resolved=false;message='';mode='';selected='all';projects=[];directoryRows=[];unreadable.clear();seen.clear()
  viewer?.close();viewer=null
 }
 function schedule(run,ms){
  if(dir&&run===epoch){clearTimeout(timer);timer=setTimeout(()=>poll(run),ms)}
 }
 function checkFilter(){
  if(mode!=='loading'&&selected==='vision'&&!projects.length)selected='all'
 }
 // Opening Audio versions while Vision is still scanning must not lose the
 // links or redraw a title the user may be editing.
 function renderRelated(){
  if(!related?.anchor.isConnected)return
  // The revision menu is positioned against its row. Inserting a new block
  // above it while open would move the row out from under the pointer.
  const menu=document.querySelector('dialog.rv-pop[open]')
  if(menu){
   menu.addEventListener('close',renderRelated,{once:true})
   return
  }
  const {anchor,path}=related
  const linked=directoryRows.flatMap(item=>{
   // The index yields current edits, history, then standalone timing maps.
   // Keep one route per arrangement, just as in the Vision versions panel.
   const routes=new Map()
   for(const link of item.visual.links){
    if('progetti/'+link.project!==path)continue
    const key=link.version+'/'+link.arrangementSha256
    if(!routes.has(key))routes.set(key,link)
   }
   return [...routes.values()].map(link=>({key:item.p,title:(projects.includes(item)?'':t('Archivio · ','Archive · '))+item.titolo,link}))
  })
  const signature=JSON.stringify(linked)
  if(signature===related.signature)return
  related.signature=signature
  related.box?.remove()
  if(!linked.length)return
  const box=related.box=document.createElement('div')
  box.className='rv-links'
  box.setAttribute('role','group')
  box.setAttribute('aria-label',t('Progetti Vision collegati','Linked Vision projects'))
  linked.forEach(({title,key,link},index)=>{
   const button=document.createElement('button')
   button.type='button'
   button.style.overflowWrap='anywhere'
   button.dataset.visualLink=index
   button.textContent=title+' · '+link.version+' · '+(link.revision?link.name+' R'+link.revision:t('Mappa','Timing map'))+' ↗'
   button.onclick=()=>controller.open(key)
   box.append(button)
  })
  anchor.after(box)
 }
 function refresh(){
  if(active())redraw()
  else if(related?.anchor.isConnected)renderRelated()
  else deferred=true
 }
 // Keep an active filter even when its first matching project is still in flight.
 function display(rows,hidden,phase){
  const updated=new Map(rows.map(p=>[p.id,Number(hidden.has(p.id))+stamp(p)]))
  if(mode===phase&&updated.size===seen.size&&!rows.some(p=>seen.get(p.id)!==updated.get(p.id)))return
  const next=rows.map(p=>({p:'vision/'+p.id,visual:p,titolo:p.title}))
  const visible=next.filter(item=>{
   const p=item.visual
   if(hidden.has(p.id))return false
   item.sections=sections(p).filter(k=>unreadable.get(p.id+'/'+k)!==updated.get(p.id))
   if(!item.sections.length)return false
   // Do not change the scanner's kind: the same row can appear in the next batch.
   describe(item)
   return true
  })
  directoryRows=next;projects=visible;message='';mode=phase;seen=updated
  checkFilter()
  const focused=document.activeElement
  const filter=focused?.dataset?.category,path=focused?.dataset?.p
  refresh()
  if(filter||path){
   const buttons=el.querySelectorAll(filter?'[data-category]':'.av-brano[data-p]')
   const match=[...buttons].find(b=>filter?b.dataset.category===filter:b.dataset.p===path)
   if(match&&!match.disabled)match.focus({preventScroll:true})
   else if(filter)el.querySelector('[data-category][aria-pressed=true]')?.focus({preventScroll:true})
  }
 }
 const loadingLabel=()=>t('Lettura cartelle Vision','Reading Vision folders')+(progressText?' · '+progressText:'…')
 async function poll(run){
  if(!dir||run!==epoch)return
  if((!active()&&!related?.anchor.isConnected)||viewer||document.hidden){schedule(run,1800);return}
  const job=++scanId,current=()=>run===epoch&&job===scanId
  let flush
  try{
   const modules=await roots(dir)
   if(!current())return
   if(!resolved){
    const previous=modules.vision?null:await Promise.resolve(api()?.pairedVision?.(dir)).catch(()=>null)
    if(!current())return
    if(!modules.vision)paired=previous
    attach(dir,paired)
    resolved=true
   }
   const vision=paired||modules.vision,placeholder=modules.placeholder
   const hidden=vision?await archiveOnly(vision):new Set()
   if(!current()||viewer)return
   visualRoot=vision
   // Publish completed projects early only on first connection. Future polls
   // replace the last complete list atomically so files never appear deleted.
   let painted=-Infinity,announced=-Infinity
   function progress(done,total,snapshot,row){
    if(!current()||viewer||mode!=='loading')return
    const now=performance.now()
    progressText=done+' / '+total
    if(now-announced>=400){
     announced=now
     const node=el.querySelector('[data-vision-status]')
     if(node)node.textContent=loadingLabel()
    }
    if(flush||!row||hidden.has(row.id)||!sections(row).length)return
    // Flush the latest batch even if the remaining readers are blocked.
    const paint=()=>{
     flush=null
     if(!current()||viewer||mode!=='loading')return
     painted=performance.now()
     display(snapshot(),hidden,'loading')
    }
    const wait=400-(now-painted)
    if(wait>0)flush=setTimeout(paint,wait)
    else paint()
   }
   const rows=vision?await scan(vision,{progress,archived:hidden,cancelled:()=>!current()}):[]
   if(!current()||viewer)return
   progressText=''
   display(rows,hidden,vision?'ready':placeholder?'empty':'audio')
  }catch(e){
   if(!current())return
   const state=e.name==='NotAllowedError'?'permission':'retry'
   if(mode!==state){
    if(state==='permission'||mode==='loading'){
     projects=[];directoryRows=[];unreadable.clear();seen.clear();visualRoot=null
    }
    message='';progressText='';mode=state;checkFilter();refresh()
   }
  }finally{clearTimeout(flush);if(current())schedule(run,mode==='ready'?4500:8000)}
 }
 function bar(list){
  if(selected==='audio'&&!list.some(p=>matches(p,'audio')))selected='all'
  const unique=t('Ogni progetto conta una volta, anche se contiene più file.','Each project counts once, even if it contains multiple files.')
  const filters=Object.entries(names).map(([k,label])=>{
   const n=k==='all'?list.length:list.filter(p=>matches(p,k)).length
   const count=!n&&mode==='loading'&&k!=='audio'?'…':n
   if(!n&&k==='audio'&&api()?.visionOnly)return ''
   return '<button title="'+esc(unique)+'" data-category="'+k+'" aria-pressed="'+(k===selected)+'"'+(!n&&k!=='all'&&(mode!=='loading'||k==='audio')?' disabled':'')+'>'+label+' <small>'+count+'</small></button>'
  }).join('')
  const status=mode==='permission'||(!dir&&api()?.visionOnly)?t('Accesso scaduto · Riapri la cartella','Access expired · Reopen folder'):
   mode==='retry'?t('Elenco incompleto · Nuovo tentativo','Incomplete list · Retrying'):
   mode==='loading'?loadingLabel():
   mode==='ready'?(projects.length?t('Vision · Locale','Vision · Local'):t('Vision · Nessun progetto','Vision · No projects')):
   mode==='empty'?t('Vision da aggiungere','Vision not installed'):t('Solo Audio','Audio only')
  return '<div class="rv-filter" role="group" aria-label="'+t('Tipo di progetto','Project type')+'">'+filters+
   (mode==='ready'?'<button data-vision-bin>'+t('Cestino','Trash')+'</button>':'')+'<button data-depot>'+t('Archivio ↗','Archive ↗')+'</button>'+'<span role="status" data-vision-status title="'+esc(unique)+'">'+esc(message||status)+'</span>'+((paired||['empty','audio','permission'].includes(mode))&&!api()?.visionOnly?'<button data-vision-folder>'+ (paired?t('Scollega Vision','Disconnect Vision'):t('Collega Vision ↗','Link Vision ↗'))+'</button>':'')+'</div>'
 }
 function row(p,when){
  const v=p.visual,files=previews(v).length
  return '<button class="av-brano rv-visual" data-az="review" data-p="'+esc(p.p)+'">'+
   [ ['titolo',p.titolo.toUpperCase()],['genere',p.genere],['bpm',v.live?liveLabel(v.live,language==='it'):v.links?.length?(v.links[0].revision?'AV · ':t('Mappa · ','Timing · '))+v.links[0].version:'Vision'],
    ['key',files+' '+t(files===1?'ANTEPRIMA':'ANTEPRIME',files===1?'PREVIEW':'PREVIEWS')],
    ['v',t('VEDI','REVIEW')+' ↗'],['data',when(v.updated/1000)]]
    .map(([k,value])=>'<span class="b-'+k+'">'+esc(value)+'</span>').join('')+'</button>'
 }
 const controller={start,stop,bar,row,
  // A scan can finish behind the demo. On return publish the result even
  // when the next poll sees exactly the same files and skips its redraw.
  resume(){
   if(!deferred||!active())return
   const demo=el.querySelector('[data-az=demo]')?.matches(':focus')
   redraw()
   if(demo)el.querySelector('[data-az=demo]')?.focus({preventScroll:true})
  },
  loading:()=>mode==='loading',
  count:(shown,total,searching)=>{
   if(!dir)return searching?shown+'/'+total:String(total).padStart(2,'0')
   if(mode==='loading')return (shown||'')+'…'
   return searching||selected!=='all'?shown+t(' di ',' of ')+total:String(total).padStart(2,'0')
  },
  filtered:()=>selected!=='all',viewing:()=>!!viewer,
  accepts:p=>matches(p,selected),
  bind(){
   const bin=el.querySelector('[data-vision-bin]')
   if(bin)bin.onclick=async()=>{
    const run=epoch,{openBin}=await import('./vision-bin.js?v=e84d5aabc741f1')
    if(run===epoch&&active()&&visualRoot)openBin(visualRoot,null,()=>schedule(run,0))
   }
   const depot=el.querySelector('[data-depot]')
   if(depot)depot.onclick=async()=>{
    const run=epoch,{archive}=await import('./archive-view.js?v=e84d5aabc741f1')
    if(run===epoch&&active())archive()
   }
   const pair=el.querySelector('[data-vision-folder]')
   if(pair)pair.onclick=async()=>{
    const run=epoch
    pair.disabled=true
    try{
     const picked=paired?null:await window.showDirectoryPicker({id:'roccia-vision',mode:'read'})
     if(run!==epoch)return
     const vision=picked?(await roots(picked)).vision:null
     if(picked&&!vision)throw Error('Vision')
     if(run!==epoch)return
     await Promise.resolve(api()?.pairedVision?.(dir,vision)).catch(()=>{})
     if(run!==epoch)return
     attach(dir,vision);epoch++;scanId++;progressText='';paired=vision;resolved=true;message='';mode='loading';projects=[];directoryRows=[];unreadable.clear();seen.clear()
     selected='all';clearTimeout(timer);redraw();poll(epoch)
    }catch(e){
     if(run===epoch&&e.name!=='AbortError'){message=t('Scegli Roccia Vision','Select Roccia Vision');redraw()}
    }finally{pair.disabled=false}
   }
   const buttons=el.querySelectorAll('[data-category]')
   for(const b of buttons)b.onclick=()=>{
    selected=b.dataset.category
    for(const x of buttons)x.setAttribute('aria-pressed',String(x===b))
    controller.onfilter?.()
   }
   const field=el.querySelector('.king-find input')
   if(field){field.placeholder=t('Titolo, tipo o file','Title, type or file');field.setAttribute('aria-label',field.placeholder)}
  },
  bindRelated(anchor,path){
   related?.box?.remove()
   related=anchor&&dir?{anchor,path}:null
   renderRelated()
  },
  async open(key){
   const item=projects.find(p=>p.p===key)
   if(viewer)return
   const run=epoch
   if(!item){
    const archived=directoryRows.find(p=>p.p===key)
    if(archived){
     const {archive}=await import('./archive-view.js?v=e84d5aabc741f1')
     if(run===epoch)archive(archived.visual.id)
    }
    return
   }
   const section=item.visual.kind
   scanId++;clearTimeout(timer)
   const closed=unavailable=>{
    if(run!==epoch)return
    viewer=null
    if(unavailable){
     unreadable.set(item.visual.id+'/'+section,seen.get(item.visual.id))
     item.sections=item.sections.filter(k=>k!==section)
     if(item.sections.length)describe(item)
     else projects=projects.filter(p=>p!==item)
     checkFilter()
     message=t('Anteprima non disponibile','Preview unavailable')
    }
    schedule(run,0);refresh()
   }
   const modal=openReview(item.visual,paired||dir,closed,{section,vision:visualRoot,audioDir:dir,openAudio:async link=>{
    if(run!==epoch||viewer!==modal)return
    await openAudio(link,()=>modal.close())
   }})
   // A preview can disappear between its discovery and the click.
   if(modal)viewer=modal
   else closed(true)
  }
 }
 return controller
}

// A scan may publish several batches while Audio is already on screen.
// Keep the mounted stage, its animation clock and the list's delegated handlers.
export function projectList(el,view,{variant,shell,actions,heading,filters,archive,rows,keys,bind,mount}){
 if(!view||view.variant!==variant||view.list.parentNode?.parentNode!==el){
  el.innerHTML=shell()
  const list=el.querySelector('.av-lista')
  // Parse the initial list once, including Audio project wrappers.
  list.innerHTML=rows.join('')
  const items=new Map()
  Array.from(list.children).forEach((node,i)=>items.set(keys[i],{node,html:rows[i]}))
  view={list,variant,actions,items}
  bind(list)
  mount()
 }
 const {list,items}=view
 const root=list.parentNode
 if(actions!==view.actions){
  root.querySelector('.king-actions').innerHTML=actions
  view.actions=actions
 }
 // Search handlers capture the current list. Replace only their controls.
 root.querySelector('.king-location').innerHTML=heading
 if(filters!==view.filters){
  root.querySelector('.rv-filter')?.remove()
  if(filters)list.insertAdjacentHTML('beforebegin',filters)
  view.filters=filters
 }
 if(archive!==view.archive){
  root.querySelector('[data-audio-archive]')?.remove()
  if(archive)list.insertAdjacentHTML('afterend',archive)
  view.archive=archive
 }
 const next=new Map()
 for(let i=0;i<rows.length;i++){
  const key=keys[i],html=rows[i],old=items.get(key)
  if(old?.html===html){
   next.set(key,old)
   items.delete(key)
  }else next.set(key,{html})
 }
 for(const {node} of items.values())node.remove()
 let cursor=list.firstElementChild
 for(const item of next.values()){
  if(!item.node){
   if(cursor)cursor.insertAdjacentHTML('beforebegin',item.html)
   else list.insertAdjacentHTML('beforeend',item.html)
   item.node=cursor?cursor.previousElementSibling:list.lastElementChild
  }else if(item.node===cursor)cursor=cursor.nextElementSibling
  else list.insertBefore(item.node,cursor)
 }
 view.items=next
 return view
}
