import {t} from './lingua.js'
import {movable,moveBatch} from './vision-bin.js?v=399a2fea5b0569'

function node(tag,text,cls){
 const el=document.createElement(tag)
 if(text)el.textContent=text
 if(cls)el.className=cls
 return el
}

// Keep only the visible rows and a short look-ahead decoded, even on a large project.
function thumbnails(list,read){
 const queue=new Set(),visible=new Set()
 let active=0,stopped=false
 async function paint(tile){
  const {f,frame}=tile
  let image,bitmap,url
  try{
   const file=await read(f)
   if(!visible.has(tile))return
   if(/\.svg$/i.test(f.path)&&f.size>4194304)throw Error('size')
   image=new Image()
   url=URL.createObjectURL(/\.svg$/i.test(f.path)?new Blob([file],{type:'image/svg+xml'}):file)
   image.src=url
   await image.decode()
   if(!visible.has(tile)||!image.naturalWidth)return
   const scale=Math.min(420/image.naturalWidth,300/image.naturalHeight,1)
   bitmap=node('canvas')
   bitmap.width=Math.max(1,Math.round(image.naturalWidth*scale))
   bitmap.height=Math.max(1,Math.round(image.naturalHeight*scale))
   bitmap.getContext('2d').drawImage(image,0,0,bitmap.width,bitmap.height)
   frame.replaceChildren(bitmap)
  }catch{
   if(visible.has(tile))frame.textContent=t('Anteprima non disponibile','Preview unavailable')
  }finally{
   if(url)URL.revokeObjectURL(url)
   if(image)image.removeAttribute('src')
  }
 }
 function pump(){
  while(!stopped&&active<3&&queue.size){
   const tile=queue.values().next().value
   queue.delete(tile);active++
   paint(tile).finally(()=>{active--;pump()})
  }
 }
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const tile=entry.target
   if(entry.isIntersecting){
    visible.add(tile);queue.add(tile)
   }else{
    visible.delete(tile);queue.delete(tile);tile.frame.replaceChildren()
   }
  }
  pump()
 },{root:list,rootMargin:'240px 0px'})
 return {
  add:tile=>observer.observe(tile),
  remove(tile){observer.unobserve(tile);queue.delete(tile);visible.delete(tile);tile.frame.replaceChildren()},
  stop(){stopped=true;observer.disconnect();queue.clear();visible.clear()}
 }
}

export function openGrid({project,vision,images,read,current,done}){
 const sheet=node('dialog',null,'rv-grid')
 const header=node('div',null,'rg-head'),tools=node('div',null,'rg-tools')
 const back=node('button',t('← Progetto','← Project')),title=node('h2',project.title)
 const count=node('span'),filter=node('input'),all=node('input'),bulk=node('label')
 const list=node('div',null,'rg-list'),foot=node('div',null,'rg-foot')
 const state=node('span'),notice=node('span'),reset=node('button',t('Deseleziona','Clear selection'))
 const go=node('button',t('Sposta nel cestino','Move to trash'),'rg-trash')
 const empty=node('p',t('Nessuna immagine','No images'))
 const tiles=[],removed=new Set()
 let anchor=null,busy=false,closed=false
 const previews=thumbnails(list,read)
 sheet.setAttribute('aria-label',t('Griglia immagini','Image grid'))
 all.type='checkbox'
 bulk.append(all,t('Seleziona visibili','Select visible'))
 filter.type='search';filter.placeholder=t('Titolo, file o cartella','Title, file or folder')
 filter.setAttribute('aria-label',filter.placeholder)
 state.setAttribute('role','status');notice.setAttribute('role','status')
 header.append(back,title,count)
 tools.append(filter,bulk,node('small',t('Maiusc + clic per un intervallo','Shift + click for a range')))
 foot.append(state,notice,reset,go)
 sheet.append(header,tools,list,foot)
 function close(open){
  if(closed||busy)return
  closed=true;previews.stop();sheet.close();sheet.remove();done(removed,open)
 }
 back.onclick=()=>close()
 sheet.oncancel=e=>{e.preventDefault();close()}
 sheet.onkeydown=e=>{
  e.stopPropagation()
  if(e.key==='Escape'&&filter.value){
   e.preventDefault();filter.value='';filter.oninput()
  }
 }
 const selected=()=>tiles.filter(x=>x.box.checked)
 function sync(){
  const picked=selected(),shown=tiles.filter(x=>!x.hidden),eligible=shown.filter(x=>x.allowed)
  const n=eligible.filter(x=>x.box.checked).length,hidden=picked.filter(x=>x.hidden).length
  count.textContent=t('Immagini','Images')+' · '+(shown.length===tiles.length?'':shown.length+' / ')+tiles.length
  empty.hidden=shown.length>0
  all.indeterminate=n>0&&n<eligible.length
  all.checked=n>0&&n===eligible.length
  all.disabled=busy||!eligible.length
  go.disabled=reset.disabled=busy||!picked.length
  const size=(picked.reduce((sum,x)=>sum+x.f.size,0)/1e6).toFixed(2)
  state.textContent=picked.length+' '+t('selezionate','selected')+' · '+size+' MB'+(hidden?' · '+hidden+t(' fuori filtro',' outside filter'):'')
 }
 filter.oninput=()=>{
  const q=filter.value.trim().toLowerCase()
  anchor=null;notice.textContent=''
  for(const tile of tiles)tile.hidden=!tile.key.includes(q)
  list.scrollTop=0;sync()
 }
 all.onchange=()=>{
  for(const tile of tiles)if(tile.allowed&&!tile.hidden)tile.box.checked=all.checked
  anchor=null;notice.textContent='';sync()
 }
 reset.onclick=()=>{
  for(const tile of tiles)tile.box.checked=false
  anchor=null;notice.textContent='';sync()
 }
 for(const f of images){
  const tile=node('div',null,'rg-tile'),label=node('label'),box=node('input')
  const frame=node('span',null,'rg-frame'),name=f.path.split('/').pop()
  const caption=node('span',f.title||name,'rg-caption')
  const allowed=!!vision&&movable(f,project)
  const open=node('button','↗','rg-open')
  open.title=t('Apri nel progetto','Open in project')+' · '+f.path
  open.setAttribute('aria-label',open.title)
  open.onclick=()=>close(f)
  box.type='checkbox';box.disabled=!allowed;box.setAttribute('aria-label',f.path)
  label.title=f.path
  label.append(frame,caption,box)
  if(!allowed){
   label.append(node('small',t('Protetta','Protected')))
   label.onclick=()=>close(f)
  }
  tile.append(label,open)
  Object.assign(tile,{box,frame,f,allowed,key:((f.title||'')+' '+f.path).toLowerCase()})
  let shift=false
  label.addEventListener('click',e=>{
   if(e.target!==box)shift=e.shiftKey
  },true)
  box.onclick=e=>{
   if((shift||e.shiftKey)&&anchor){
    const a=tiles.indexOf(anchor),b=tiles.indexOf(tile)
    for(const x of tiles.slice(Math.min(a,b),Math.max(a,b)+1)){
     if(x.allowed&&!x.hidden)x.box.checked=box.checked
    }
   }
   shift=false;anchor=tile;notice.textContent='';sync()
  }
  tiles.push(tile);list.append(tile);previews.add(tile)
 }
 list.append(empty)
 go.onclick=async()=>{
  const batch=selected()
  if(busy||!batch.length||!confirm(go.textContent+' · '+project.title+'\n'+state.textContent+'?'))return
  busy=true;list.inert=tools.inert=true;back.disabled=true;sync()
  const byFile=new Map(batch.map(tile=>[tile.f,tile]))
  let moved=0
  try{
   await moveBatch(vision,project,[...byFile.keys()],()=>{
    notice.textContent=(moved+1)+' / '+batch.length
   },f=>{
    const tile=byFile.get(f)
    removed.add(f.path);moved++
    previews.remove(tile);tile.remove();tiles.splice(tiles.indexOf(tile),1)
   },current)
   notice.textContent=moved+t(' nel Cestino',' moved to trash')
  }catch{
   notice.textContent=moved+' / '+batch.length+t(' spostate. Controlla file e permessi.',' moved. Check files and permissions.')
  }finally{
   anchor=null;busy=false;back.disabled=false;list.inert=tools.inert=false;sync()
   if(!sheet.open)close()
  }
 }
 document.body.append(sheet);sync();sheet.showModal()
 return ()=>{if(busy)sheet.close();else close()}
}
