import {liveLabel} from './live-review.js?v=8c2e4d0146aca6'
import {archiveOnly,previews,sections} from './previews.js?v=8c2e4d0146aca6'
import {attach} from './archive-store.js?v=8c2e4d0146aca6'
import {t,language} from './lingua.js'
import {escapeHtml as esc} from './model.js'
import {roots} from './review-roots.js?v=8c2e4d0146aca6'
import {scan} from './review-index.js?v=8c2e4d0146aca6'
import {openReview} from './review.js?v=8c2e4d0146aca6'
const names={all:t('Tutti','All'),audio:'Audio',video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images'),other:t('Altri / AV','Other / AV')}
const matches=(p,key)=>key==='all'||(p.visual?p.sections.includes(key):key==='audio')
export const stamp=p=>JSON.stringify([p.title,p.kind,p.live,p.links,p.files.map(f=>[f.path,f.modified,f.size])])
export function reviewHome({el,api,redraw,active,openAudio}){
 let visualRoot=null,paired=null,resolved=false,message=''
 let directoryRows=[],unreadable=new Map()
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
  epoch++;clearTimeout(timer);visualRoot=null;dir=null;paired=null;resolved=false;message='';mode='';selected='all';projects=[];directoryRows=[];unreadable.clear();seen.clear()
  viewer?.close();viewer=null
 }
 function schedule(run,ms){
  if(dir&&run===epoch){clearTimeout(timer);timer=setTimeout(()=>poll(run),ms)}
 }
 async function poll(run){
  if(!dir||run!==epoch)return
  if(!active()||viewer||document.hidden){schedule(run,1800);return}
  try{
   const modules=await roots(dir)
   if(run!==epoch)return
   if(!resolved){
    const previous=modules.vision?null:await api()?.pairedVision?.(dir).catch(()=>null)
    if(run!==epoch)return
    if(!modules.vision)paired=previous
    attach(dir,paired)
    resolved=true
   }
   const vision=paired||modules.vision,placeholder=modules.placeholder
   const hidden=vision?await archiveOnly(vision):new Set()
   const rows=vision?await scan(vision):[]
   if(run!==epoch||viewer||!active())return
   visualRoot=vision
   const phase=vision?'ready':placeholder?'empty':'audio'
   const updated=new Map(rows.map(p=>[p.id,Number(hidden.has(p.id))+stamp(p)]))
   if(mode!==phase||updated.size!==seen.size||rows.some(p=>seen.get(p.id)!==updated.get(p.id))){
    directoryRows=rows.map(p=>({p:'vision/'+p.id,visual:p,titolo:p.title,genere:names[p.kind],search:'Vision '+p.id+' '+p.links.map(l=>l.project+' '+l.version).join(' ')+' '+p.files.map(f=>f.path).join(' ')}))
    projects=directoryRows.filter(item=>{
     const p=item.visual
     if(hidden.has(p.id))return false
     item.sections=sections(p).filter(k=>unreadable.get(p.id+'/'+k)!==updated.get(p.id))
     if(!item.sections.length)return false
     p.kind=item.sections[0];item.genere=item.sections.map(k=>names[k]).join(' + ')
     return true
    })
    message='';mode=phase;seen=updated
    if(selected!=='all'&&selected!=='audio'&&!projects.some(p=>matches(p,selected)))selected='all'
    redraw()
   }
  }catch(e){
   if(run!==epoch)return
   const state=e.name==='NotAllowedError'?'permission':'retry'
   if(mode!==state){
    if(state==='permission'){projects=[];directoryRows=[];unreadable.clear();seen.clear();selected='all'}
    mode=state;redraw()
   }
  }finally{schedule(run,mode==='ready'?4500:8000)}
 }
 function bar(list){
  const filters=Object.entries(names).map(([k,label])=>{
   const n=k==='all'?list.length:list.filter(p=>matches(p,k)).length
   return !n&&k==='other'?'':'<button data-category="'+k+'" aria-pressed="'+(k===selected)+'">'+label+' <small>'+n+'</small></button>'
  }).join('')
  const status=mode==='permission'?t('Accesso scaduto · Riapri la cartella','Access expired · Reopen folder'):
   mode==='retry'?t('Elenco incompleto · Nuovo tentativo','Incomplete list · Retrying'):
   mode==='loading'?t('Lettura…','Reading…'):
   mode==='ready'?(projects.length?t('Vision · Locale','Vision · Local'):t('Vision · Nessun progetto','Vision · No projects')):
   mode==='empty'?t('Vision da aggiungere','Vision not installed'):t('Solo Audio','Audio only')
  return '<div class="rv-filter" role="group" aria-label="'+t('Tipo di progetto','Project type')+'">'+filters+
   (mode==='ready'?'<button data-vision-bin>'+t('Cestino','Trash')+'</button>':'')+'<button data-depot>'+t('Archivio ↗','Archive ↗')+'</button>'+'<span>'+esc(message||status)+'</span>'+((paired||['empty','audio','permission'].includes(mode))&&!api()?.visionOnly?'<button data-vision-folder>'+ (paired?t('Scollega Vision','Disconnect Vision'):t('Collega Vision ↗','Link Vision ↗'))+'</button>':'')+'</div>'
 }
 function row(p,when){
  const v=p.visual,files=previews(v).length
  return '<button class="av-brano rv-visual" data-az="review" data-p="'+esc(p.p)+'">'+
   [ ['titolo',p.titolo.toUpperCase()],['genere',p.genere],['bpm',v.live?liveLabel(v.live,language==='it'):v.links?.length?(v.links[0].revision?'AV · ':'Mappa · ')+v.links[0].version:'Vision'],
    ['key',files+' '+t(files===1?'ANTEPRIMA':'ANTEPRIME',files===1?'PREVIEW':'PREVIEWS')],
    ['v',t('VEDI','REVIEW')+' ↗'],['data',when(v.updated/1000)]]
    .map(([k,value])=>'<span class="b-'+k+'">'+esc(value)+'</span>').join('')+'</button>'
 }
 const controller={start,stop,bar,row,filtered:()=>selected!=='all',viewing:()=>!!viewer,
  accepts:p=>matches(p,selected),
  bind(){
   const bin=el.querySelector('[data-vision-bin]')
   if(bin)bin.onclick=async()=>{
    const run=epoch,{openBin}=await import('./vision-bin.js?v=8c2e4d0146aca6')
    if(run===epoch&&visualRoot)openBin(visualRoot,null,()=>schedule(run,0))
   }
   const depot=el.querySelector('[data-depot]')
   if(depot)depot.onclick=async()=>{const {archive}=await import('./archive-view.js?v=8c2e4d0146aca6');archive()}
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
     attach(dir,vision);epoch++;paired=vision;resolved=true;message='';mode='loading';projects=[];directoryRows=[];unreadable.clear();seen.clear()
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
     const {archive}=await import('./archive-view.js?v=8c2e4d0146aca6')
     if(run===epoch)archive(archived.visual.id)
    }
    return
   }
   const section=item.sections.includes(selected)?selected:item.sections[0]
   viewer=openReview(item.visual,paired||dir,unavailable=>{
    viewer=null
    if(run===epoch&&unavailable){
     unreadable.set(item.visual.id+'/'+section,seen.get(item.visual.id))
     item.sections=item.sections.filter(k=>k!==section)
     item.genere=item.sections.map(k=>names[k]).join(' + ')
     if(!item.sections.length)projects=projects.filter(p=>p!==item)
     if(selected!=='all'&&!projects.some(p=>matches(p,selected)))selected='all'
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
