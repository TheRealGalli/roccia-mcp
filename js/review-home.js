import {attach} from './archive-store.js'
import {t} from './lingua.js'
import {escapeHtml as esc} from './model.js'
import {roots} from './review-roots.js'
import {scan} from './review-index.js'
import {openReview} from './review.js'
const names={all:t('Tutti','All'),audio:'Audio',video:'Video',model:t('Modelli','Models'),image:t('Immagini','Images'),other:t('Altri / AV','Other / AV')}
const category=p=>p.visual?.kind||'audio'
export const stamp=p=>JSON.stringify([p.title,p.kind,p.links,p.files.map(f=>[f.path,f.modified,f.size])])
export function reviewHome({el,api,redraw,active,openAudio}){
 let paired=null,resolved=false,message=''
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
  epoch++;clearTimeout(timer);dir=null;paired=null;resolved=false;message='';mode='';selected='all';projects=[];seen.clear()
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
   const rows=vision?await scan(vision):[]
   if(run!==epoch||viewer||!active())return
   const phase=vision?'ready':placeholder?'empty':'audio'
   const updated=new Map(rows.map(p=>[p.id,stamp(p)]))
   if(mode!==phase||updated.size!==seen.size||rows.some(p=>seen.get(p.id)!==updated.get(p.id))){
    projects=rows.map(p=>({p:'vision/'+p.id,visual:p,titolo:p.title,genere:names[p.kind],search:'Vision '+p.id+' '+p.links.map(l=>l.project+' '+l.version).join(' ')+' '+p.files.map(f=>f.path).join(' ')}))
    mode=phase;seen=updated
    if(selected!=='all'&&selected!=='audio'&&!projects.some(p=>category(p)===selected))selected='all'
    redraw()
   }
  }catch(e){
   if(run!==epoch)return
   const state=e.name==='NotAllowedError'?'permission':'retry'
   if(mode!==state){
    if(state==='permission'){projects=[];seen.clear();selected='all'}
    mode=state;redraw()
   }
  }finally{schedule(run,mode==='ready'?4500:8000)}
 }
 function bar(list){
  const filters=Object.entries(names).map(([k,label])=>{
   const n=k==='all'?list.length:list.filter(p=>category(p)===k).length
   return !n&&k==='other'?'':'<button data-category="'+k+'" aria-pressed="'+(k===selected)+'">'+label+' <small>'+n+'</small></button>'
  }).join('')
  const status=mode==='permission'?t('Accesso scaduto · Riapri la cartella','Access expired · Reopen folder'):
   mode==='retry'?t('Elenco incompleto · Nuovo tentativo','Incomplete list · Retrying'):
   mode==='loading'?t('Lettura…','Reading…'):
   mode==='ready'?(projects.length?t('Vision · Sola lettura','Vision · Read only'):t('Vision · Nessun progetto','Vision · No projects')):
   mode==='empty'?t('Vision da aggiungere','Vision not installed'):t('Solo Audio','Audio only')
  return '<div class="rv-filter" role="group" aria-label="'+t('Tipo di progetto','Project type')+'">'+filters+
   '<button data-depot>'+t('Archivio ↗','Archive ↗')+'</button>'+'<span>'+esc(message||status)+'</span>'+((paired||['empty','audio','permission'].includes(mode))&&!api()?.visionOnly?'<button data-vision-folder>'+ (paired?t('Scollega Vision','Disconnect Vision'):t('Collega Vision ↗','Link Vision ↗'))+'</button>':'')+'</div>'
 }
 function row(p,when){
  const v=p.visual,versions=v.files.filter(f=>f.version&&f.kind==='scene').length
  const files=v.files.filter(f=>!f.path.endsWith('.matter.json')).length
  return '<button class="av-brano rv-visual" '+(files?'':'data-empty')+' data-az="review" data-p="'+esc(p.p)+'">'+
   [ ['titolo',p.titolo.toUpperCase()],['genere',p.genere],['bpm',v.links?.length?(v.links[0].revision?'AV · ':'Mappa · ')+v.links[0].version:'Vision'],['key',files?files+' FILE':t('SOLO DATI','DATA ONLY')],
    ['v',versions?versions+' '+t(versions===1?'REVISIONE':'REVISIONI',versions===1?'REVISION':'REVISIONS'):(files?t('VEDI','REVIEW'):t('MAPPE','MAPS'))+' ↗'],['data',when(v.updated/1000)]]
    .map(([k,value])=>'<span class="b-'+k+'">'+esc(value)+'</span>').join('')+'</button>'
 }
 const controller={start,stop,bar,row,filtered:()=>selected!=='all',viewing:()=>!!viewer,
  accepts:p=>selected==='all'||category(p)===selected,
  bind(){
   const depot=el.querySelector('[data-depot]')
   if(depot)depot.onclick=async()=>{const {archive}=await import('./archive-view.js');archive()}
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
     attach(dir,vision);epoch++;paired=vision;resolved=true;message='';mode='loading';projects=[];seen.clear()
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
   return projects.flatMap(item=>item.visual.links.filter(l=>'progetti/'+l.project===path).map(l=>({key:item.p,title:item.titolo,link:l})))
  },
  open(key){
   const item=projects.find(p=>p.p===key)
   if(!item||viewer)return
   const run=epoch
   viewer=openReview(item.visual,paired||dir,()=>{
    viewer=null
    if(run===epoch){schedule(run,0);redraw()}
   },{audioDir:dir,openAudio:async link=>{
    if(run!==epoch||!viewer)return
    await openAudio(link,()=>viewer?.close())
   }})
  }
 }
 return controller
}
