import {report} from './previews.js?v=544003646d638c'
import {library} from './archive-store.js?v=544003646d638c'
import {trajectory} from './regia.js?v=544003646d638c'
import {language,t} from './lingua.js'
const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n}
const action=(text,fn)=>{const b=el('button',text);b.onclick=fn;return b}
const ago=value=>new Date(value).toLocaleString(language,{dateStyle:'short',timeStyle:'short'})
const types=[[t('Immagini','Images'),/\.(?:png|jpe?g|svg|webp|gif|heic|heif|avif)$/i],
 [t('Modelli e film','Models and films'),/\.(?:mp4|webm|mov|m4v|mkv|rvp|glb|gltf|obj|stl|ply)$/i],
 [t('Codice','Code'),/\.(?:mjs|js|py|cjs|metal|mm|swift|cpp|sh)$/i],[t('Istruzioni','Instructions'),/\.md$|istruzioni|brief|notes|readme/i],
 [t('Regia','Direction'),/regia|camera|film|shot|inquadr|scen|timeline|percor|dolly|orbit/i],
 [t('Movimento','Motion'),/movi|motion|curve|gest|pose|meccanic|rig\b|anim|\.cam$|path|keyframe/i],
 [t('Calibrazione','Calibration'),/calib|ottica|lenti|geometr|luce|profil|param|materi|misur/i],
 [t('Audio e AV','Audio and AV'),/arrangement|timing|^av\/|\.mid|beat|audio|\.cue$/i]]
const human=n=>n.replace(/[-_]+/g,' ')
const matches=(q,s)=>human(s).toLowerCase().includes(human(q.trim().toLowerCase()))
const input=label=>{const n=el('input');n.type='search';n.placeholder=label;n.setAttribute('aria-label',label);return n}
export function archive(query=''){
 const db=library()
 if(!db)return
 const dialog=el('dialog'),head=el('header'),left=el('section'),middle=el('section'),right=el('article'),layout=el('div')
 dialog.className='depot';layout.className='d-grid'
 let anim=null,serial=0,timer,chosen,historySize
 function clear(){++serial;anim?.destroy();anim=null;right.replaceChildren()}
 function close(){clearInterval(timer);clear();dialog.close();dialog.remove()}
 const q=input(t('Progetto o file','Project or file'));q.value=query
 const state=el('small',db.message);state.dataset.archiveState=''
 head.append(action(t('← Torna','← Back'),close),el('h2',t('Archivio','Archive')),state,q)
 layout.append(left,middle,right);dialog.append(head,layout)
 dialog.oncancel=e=>{e.preventDefault();close()};dialog.onkeydown=e=>e.stopPropagation()
 document.body.append(dialog);dialog.showModal()
 const select=(container,btn)=>{for(const n of container.querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===btn))}
 async function inspect(row,item){
  clear()
  const file=item.path,request=serial
  const heading=el('h3',file),trace=el('p',ago(row.date)+' · '+row.id.slice(0,12))
  right.append(heading,trace)
  try{
   if(item.reference){
    const ref='Vision/'+row.name+'/'+file+' · '+item.size+' B · '+ago(item.time)
    const copy=action(t('Copia riferimento','Copy reference'),async()=>{
     try{await navigator.clipboard.writeText(ref);copy.textContent=t('Copiato','Copied')}catch{trace.textContent=ref}
    })
    right.append(el('p',ref),el('p',t('Percorso registrato con il codice. Apri il progetto per vedere il file, oppure il Cestino Vision per ripristinarlo.','Path recorded with the code. Open the project to view the file or Vision trash to restore it.')),copy)
    return
   }
   const data=await db.read(item)
   if(request!==serial)return
   const ref='Roccia MCP · '+row.group+'/'+row.name+' · '+file+' · .studio/archivio-live/revisions/'+row.id+'.json · objects/'+item.hash.slice(0,2)+'/'+item.hash+'.gz'
   const copy=action(t('Copia riferimento','Copy reference'),async()=>{try{await navigator.clipboard.writeText(ref);copy.textContent=t('Copiato','Copied')}catch{trace.textContent=ref}})
   const save=action(t('Recupera copia','Recover copy'),()=>{
    const link=el('a')
    const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}))
    link.href=url
    // Deliver source as inert text. Never overwrite or execute a project file.
    link.download=file.split('/').pop()+'.'+row.id.slice(0,8)+'.txt'
    link.click();setTimeout(()=>URL.revokeObjectURL(url),60000)
   })
   right.append(copy,save)
   if(/\.(midi?|cam|u32|cue)$/i.test(file)){right.append(el('p',t('Dati di controllo verificati','Control data verified')));return}
   let text=new TextDecoder().decode(data)
   if(/\.json$/i.test(file)&&text.length<4000000){
    try{
     const obj=JSON.parse(text),canvas=el('canvas')
     right.append(canvas)
     anim=trajectory(canvas,obj)
     if(anim){
      const a=anim,slider=el('input')
      const play=action('▶ / Ⅱ  Camera',()=>{if(a.playing)a.pause();else{a.play();update()}})
      slider.type='range';slider.min=0;slider.max=a.duration;slider.step='0.01';slider.value=0
      slider.setAttribute('aria-label',t('Tempo in secondi','Time in seconds'));slider.oninput=()=>a.seek(+slider.value)
      function update(){if(serial===request&&a.playing){slider.value=a.time;requestAnimationFrame(update)}}
      right.append(play,slider)
     }else canvas.remove()
     text=JSON.stringify(obj,null,2)
    }catch{right.querySelector('canvas')?.remove()}
   }
   right.append(el('pre',text.slice(0,60000)+(text.length>60000?t('\n… Anteprima parziale','\n… Partial preview'):'')))
  }catch{if(serial===request)right.append(el('p',t('Impossibile verificare il file.','Unable to verify this file.')))}
 }
 function choose(row,history){
  clear();middle.replaceChildren();chosen=row.id;historySize=history.length
  const revisions=el('select')
  revisions.setAttribute('aria-label',t('Revisioni','Revisions'))
  for(const [i,r] of history.entries())revisions.add(new Option((i?'':t('Ultima','Latest')+' · ')+ago(r.date),r.id))
  revisions.value=row.id
  revisions.onchange=()=>choose(history[revisions.selectedIndex],history)
  if(history.length>1)middle.append(revisions)
  const title=el('h3',human(row.name)),f=input(t('Cerca nei file','Search files')),mode=el('select'),box=el('div')
  mode.setAttribute('aria-label',t('Categoria per nome file','Category by file name'))
  mode.add(new Option(t('Tutti i file','All files')+' · '+row.files.length,''))
  types.forEach(([label,re],i)=>{const n=row.files.filter(s=>re.test(s.path)).length;if(n)mode.add(new Option(label+' · '+n,i))})
  middle.append(title,el('p',ago(row.date)+' · '+(row.assets?.length?t('Codice locale e percorsi dei media.','Local code and media paths.'):t('Dati locali.','Local data.'))+(row.skipped?' · '+row.skipped+t(' omessi',' skipped'):'')),f,mode,box)
  function files(){
   clear();box.replaceChildren()
   const list=row.files.filter(({path})=>matches(f.value,path)&&(!mode.value||types[Number(mode.value)][1].test(path)))
   const important=/^(?:[^/]+\.md$|(?:camera|regia|film\d*|inquadrature|arrangements\/v\d+)\.json$)/i
   list.sort((a,b)=>Number(important.test(b.path))-Number(important.test(a.path)))
   for(const item of list){const b=action(item.path,()=>{select(box,b);inspect(row,item)});box.append(b)}
   if(list.length)box.firstChild.click()
   else box.append(el('p',row.files.length?t('Nessun file trovato','No matching files'):t('Solo inventario','Inventory only')))
  }
  f.oninput=mode.onchange=files;files()
 }
 let previous=''
 function index(reset=false){
  const signature=db.rows.map(r=>r.id+db.active(r)+db.connected(r)).join()
  if(!reset&&signature===previous&&left.childNodes.length)return
  previous=signature
  const y=left.scrollTop
  left.replaceChildren()
  let selected,first,exact,updated
  for(const g of ['Vision','Audio','Storico','Consegne']){
   const group=db.rows.filter(r=>r.group===g).map(r=>g==='Vision'?{...r,files:[...r.files.filter(s=>!report(s.path)),...(r.assets||[]).map(a=>({...a,reference:true}))]}:r)
    .filter(r=>r.files.length&&(matches(q.value,r.name)||r.files.some(s=>matches(q.value,s.path))))
   if(!group.length)continue
   const category={Storico:t('Storico','History'),Consegne:t('Consegne','Exports')}[g]||g
   left.append(el('h3',category+' · '+new Set(group.map(x=>x.name)).size))
   const projects=new Map()
   for(const r of group){
    if(!projects.has(r.name))projects.set(r.name,[])
    projects.get(r.name).push(r)
   }
   for(const history of projects.values()){
    const r=history[0]
    const b=action('',()=>{select(left,b);choose(r,history)})
    const label=!db.active(r)&&db.connected(r)===false?t('Scollegato','Disconnected'):
     t('Archivio','Archive')+' · '+r.files.length+t(' file',' files')
    if(!db.active(r))b.className='d-muted'
    b.title=r.name
    b.append(el('span',human(r.name)),el('small',label));left.append(b)
    if(!first)first=b
    if(!exact&&r.name===q.value)exact=b
    if(history.some(item=>item.id===chosen)){
     if(history.length===historySize)selected=b
     else updated=b
    }
   }
  }
  if(!first){clear();middle.replaceChildren();left.append(el('p',t('Nessun dato archiviato per questa ricerca.','No archived data for this search.')));chosen=null}
  else if(selected&&!reset){select(left,selected);left.scrollTop=y}
  else if(updated&&!reset){updated.click();left.scrollTop=y}
  else (exact||first).click()
 }
 q.oninput=()=>index(true);index(true);timer=setInterval(()=>index(),1500)
 db.refresh()
 return true
}
