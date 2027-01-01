import {liveLabel} from './live-review.js?v=8cf9e9e43a0620'
import {archiveOnly,previews,sections} from './previews.js?v=8cf9e9e43a0620'
import {attach} from './archive-store.js?v=8cf9e9e43a0620'
import {t,language} from './lingua.js'
import {escapeHtml as esc} from './model.js'
import {roots} from './review-roots.js?v=8cf9e9e43a0620'
import {scan} from './review-index.js?v=8cf9e9e43a0620'
import {openReview} from './review.js?v=8cf9e9e43a0620'
const names={all:t('Tutti','All'),audio:'Audio',video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images'),lab:t('Laboratorio','Lab'),other:t('Altri / AV','Other / AV')}
const matches=(p,key)=>key==='all'||(p.visual?p.sections.includes(key):key==='audio')
export const stamp=p=>JSON.stringify([p.title,p.kind,p.live,p.links,p.files.map(f=>[f.path,f.modified,f.size])])
export function reviewHome({el,api,redraw,active,openAudio}){
 let visualRoot=null,paired=null,resolved=false,message=''
 let directoryRows=[],unreadable=new Map(),progressText='',scanId=0
 let dir=null,projects=[],selected='all',timer,epoch=0,mode='',viewer=null,seen=new Map()
 const start=()=>{
  const next=api()?.demo?null:api()?.reviewDirectory
  if(dir!==next){
   stop();dir=next
   if(dir){mode='loading';poll(epoch)}else attach(null)
  }
  return {workspace:!!dir,projects}
 }
 function stop(){
  epoch++;scanId++;progressText='';clearTimeout(timer);visualRoot=null;dir=null;paired=null;resolved=false;message='';mode='';selected='all';projects=[];directoryRows=[];unreadable.clear();seen.clear()
  viewer?.close();viewer=null
 }
 function schedule(run,ms){
  if(dir&&run===epoch){clearTimeout(timer);timer=setTimeout(()=>poll(run),ms)}
 }
 function checkFilter(){
  if((selected==='lab'||selected==='other')&&!projects.some(p=>matches(p,selected)))selected='all'
 }
 // Keep an active filter even when its first matching project is still in flight.
 function display(rows,hidden,phase){
  const updated=new Map(rows.map(p=>[p.id,Number(hidden.has(p.id))+stamp(p)]))
  if(mode===phase&&updated.size===seen.size&&!rows.some(p=>seen.get(p.id)!==updated.get(p.id)))return
  const next=rows.map(p=>({p:'vision/'+p.id,visual:p,titolo:p.title,genere:names[p.kind],search:'Vision '+p.id+' '+p.links.map(l=>l.project+' '+l.version).join(' ')+' '+p.files.map(f=>f.path).join(' ')}))
  const visible=next.filter(item=>{
   const p=item.visual
   if(hidden.has(p.id))return false
   item.sections=sections(p).filter(k=>unreadable.get(p.id+'/'+k)!==updated.get(p.id))
   if(!item.sections.length)return false
   // Do not change the scanner's kind: the same row can appear in the next batch.
   item.visual={...p,kind:item.sections[0]}
   item.genere=item.sections.map(k=>names[k]).join(' + ')
   return true
  })
  directoryRows=next;projects=visible;message='';mode=phase;seen=updated
  checkFilter()
  const focused=document.activeElement
  const filter=focused?.dataset?.category,path=focused?.dataset?.p
  redraw()
  if(filter||path){
   const buttons=el.querySelectorAll(filter?'[data-category]':'.av-brano[data-p]')
   const match=[...buttons].find(b=>filter?b.dataset.category===filter:b.dataset.p===path)
   match?.focus({preventScroll:true})
  }
 }
 const loadingLabel=()=>t('Lettura cartelle Vision','Reading Vision folders')+(progressText?' · '+progressText:'…')
 async function poll(run){
  if(!dir||run!==epoch)return
  if(!active()||viewer||document.hidden){schedule(run,1800);return}
  const job=++scanId,current=()=>run===epoch&&job===scanId
  try{
   const modules=await roots(dir)
   if(!current())return
   if(!resolved){
    const previous=modules.vision?null:await api()?.pairedVision?.(dir).catch(()=>null)
    if(!current())return
    if(!modules.vision)paired=previous
    attach(dir,paired)
    resolved=true
   }
   const vision=paired||modules.vision,placeholder=modules.placeholder
   const hidden=vision?await archiveOnly(vision):new Set()
   if(!current()||viewer||!active())return
   visualRoot=vision
   // Publish completed projects early only on first connection. Future polls
   // replace the last complete list atomically so files never appear deleted.
   let painted=0,announced=0
   function progress(done,total,snapshot){
    if(!current()||viewer||!active()||mode!=='loading')return
    const now=performance.now()
    if(!announced||now-announced>=400){
     announced=now
     progressText=done+' / '+total
     const node=el.querySelector('[data-vision-status]')
     if(node)node.textContent=loadingLabel()
    }
    if(painted&&now-painted<400)return
    const partial=snapshot()
    if(!partial.some(p=>!hidden.has(p.id)&&sections(p).length))return
    painted=now
    display(partial,hidden,'loading')
   }
   const rows=vision?await scan(vision,{progress,archived:hidden,cancelled:()=>!current()}):[]
   if(!current()||viewer||!active())return
   progressText=''
   display(rows,hidden,vision?'ready':placeholder?'empty':'audio')
  }catch(e){
   if(!current())return
   const state=e.name==='NotAllowedError'?'permission':'retry'
   if(mode!==state){
    if(state==='permission'||mode==='loading'){
     projects=[];directoryRows=[];unreadable.clear();seen.clear();visualRoot=null;checkFilter()
    }
    message='';progressText='';mode=state;redraw()
   }
  }finally{if(current())schedule(run,mode==='ready'?4500:8000)}
 }
 function bar(list){
  const overlap=list.some(item=>item.sections?.length>1)
  const unique=t('Ogni progetto conta una volta in Tutti e può comparire in più filtri.','All counts each project once. A project can appear under multiple filters.')
  const filters=Object.entries(names).map(([k,label])=>{
   const n=k==='all'?list.length:list.filter(p=>matches(p,k)).length
   const count=!n&&mode==='loading'&&k!=='audio'?'…':n
   return !n&&(k==='other'||k==='lab')?'':'<button title="'+esc(unique)+'" data-category="'+k+'" aria-pressed="'+(k===selected)+'">'+label+' <small>'+count+'</small></button>'
  }).join('')
  const status=mode==='permission'?t('Accesso scaduto · Riapri la cartella','Access expired · Reopen folder'):
   mode==='retry'?t('Elenco incompleto · Nuovo tentativo','Incomplete list · Retrying'):
   mode==='loading'?loadingLabel():
   mode==='ready'?(projects.length?(overlap?t('Progetti unici · Filtri sovrapponibili','Unique projects · Filters overlap'):t('Vision · Locale','Vision · Local')):t('Vision · Nessun progetto','Vision · No projects')):
   mode==='empty'?t('Vision da aggiungere','Vision not installed'):t('Solo Audio','Audio only')
  return '<div class="rv-filter" role="group" aria-label="'+t('Tipo di progetto','Project type')+'">'+filters+
   (mode==='ready'?'<button data-vision-bin>'+t('Cestino','Trash')+'</button>':'')+'<button data-depot>'+t('Archivio ↗','Archive ↗')+'</button>'+'<span role="status" data-vision-status title="'+esc(unique)+'">'+esc(message||status)+'</span>'+((paired||['empty','audio','permission'].includes(mode))&&!api()?.visionOnly?'<button data-vision-folder>'+ (paired?t('Scollega Vision','Disconnect Vision'):t('Collega Vision ↗','Link Vision ↗'))+'</button>':'')+'</div>'
 }
 function row(p,when){
  const v=p.visual,files=previews(v).length
  return '<button class="av-brano rv-visual" data-az="review" data-p="'+esc(p.p)+'">'+
   [ ['titolo',p.titolo.toUpperCase()],['genere',p.genere],['bpm',v.live?liveLabel(v.live,language==='it'):v.links?.length?(v.links[0].revision?'AV · ':'Mappa · ')+v.links[0].version:'Vision'],
    ['key',files+' '+t(files===1?'ANTEPRIMA':'ANTEPRIME',files===1?'PREVIEW':'PREVIEWS')],
    ['v',t('VEDI','REVIEW')+' ↗'],['data',when(v.updated/1000)]]
    .map(([k,value])=>'<span class="b-'+k+'">'+esc(value)+'</span>').join('')+'</button>'
 }
 const controller={start,stop,bar,row,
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
    const run=epoch,{openBin}=await import('./vision-bin.js?v=8cf9e9e43a0620')
    if(run===epoch&&visualRoot)openBin(visualRoot,null,()=>schedule(run,0))
   }
   const depot=el.querySelector('[data-depot]')
   if(depot)depot.onclick=async()=>{const {archive}=await import('./archive-view.js?v=8cf9e9e43a0620');archive()}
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
     await api()?.pairedVision?.(dir,vision).catch(()=>{})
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
  related(path){
   return directoryRows.flatMap(item=>item.visual.links.filter(l=>'progetti/'+l.project===path).map(l=>({key:item.p,title:(projects.includes(item)?'':t('Archivio · ','Archive · '))+item.titolo,link:l})))
  },
  async open(key){
   const item=projects.find(p=>p.p===key)
   if(viewer)return
   const run=epoch
   if(!item){
    const archived=directoryRows.find(p=>p.p===key)
    if(archived){
     const {archive}=await import('./archive-view.js?v=8cf9e9e43a0620')
     if(run===epoch)archive(archived.visual.id)
    }
    return
   }
   const section=item.sections.includes(selected)?selected:item.sections[0]
   scanId++;clearTimeout(timer)
   viewer=openReview(item.visual,paired||dir,unavailable=>{
    viewer=null
    if(run===epoch&&unavailable){
     unreadable.set(item.visual.id+'/'+section,seen.get(item.visual.id))
     item.sections=item.sections.filter(k=>k!==section)
     item.genere=item.sections.map(k=>names[k]).join(' + ')
     if(!item.sections.length)projects=projects.filter(p=>p!==item)
     checkFilter()
     message=t('Anteprima non disponibile','Preview unavailable')
    }
    if(run===epoch){schedule(run,0);redraw()}
   },{section,vision:visualRoot,audioDir:dir,openAudio:async link=>{
    if(run!==epoch||!viewer)return
    await openAudio(link,()=>viewer?.close())
   }})
  }
 }
 return controller
}
