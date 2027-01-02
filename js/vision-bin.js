// Browser-local recycling of explicitly selected exports. No system trash API,
// recursive deletes, executable manifests or paths supplied by a project file.
import {t} from './lingua.js'
const component=s=>s&&!s.startsWith('.')&&!/[\\/:\x00-\x1f\x7f]/.test(s)
const slug=s=>/^[a-z0-9][\w-]{0,60}$/i.test(s)
const extensions=/\.(?:mp4|mov|m4v|webm|mkv|avif|gif|png|jpe?g|webp|heic|heif|stl|glb|rvp|obj|ply)$/i
// Allow generated stills in work folders, never user inputs or private folders.
const proofFolder=(name,i)=>name==='.prove'||!i&&name==='.ritirati'
function study(path){
 const parts=path.split('/')
 if(parts.length<2||parts.length>17||!component(parts.at(-1))||
    !/\.(?:png|jpe?g|gif|webp|avif|heif|heic|svg)$/i.test(path))return false
 const folders=parts.slice(0,-1)
 if(!folders.every((v,i)=>(component(v)||proofFolder(v,i))&&
  !/^(?:originals?|sources?|assets|references?|input|raw|masters?|[^/]+\.source|av|studio|versions|revisions)$/i.test(v)))return false
 return folders.includes('.prove')||folders[0]==='.ritirati'||/^(?:images|film\d+|studio\d+|banco\d+|re\d+|proofs|studies|previews)$/i.test(folders[0])
}
export function output(path){
 if(path==='images/live.jpg')return false
 if(study(path))return true
 const parts=path.split('/')
 return parts.length<=4&&parts.every(component)&&/^(film|out|renders?|cinema|images)\//i.test(path)&&
  !parts.some(v=>/^(?:originals?|sources?|assets|references?|input|raw|masters?|[^/]+\.source)$/i.test(v))&&extensions.test(path)
}
const dir=(h,name,create=false)=>h.getDirectoryHandle(name,{create})
const binRoot=async (v,create=false)=>dir(await dir(v,'.studio',create),'cestino-vision',create)
const projects=v=>v.name==='projects'?v:dir(v,'projects')
async function location(root,path,create=false){
 const parts=path.split('/'),name=parts.pop()
 for(const part of parts)root=await dir(root,part,create)
 return [root,name]
}
async function liveFile(root,name,entry){
 const h=await root.getFileHandle(name)
 const file=await h.getFile()
 if(!file.size||file.size!==entry.size||file.lastModified!==entry.modified)throw Error('changed')
 return {h,file}
}
async function compare(a,b){
 if(a.size!==b.size)throw Error('size')
 const block=2*1024*1024
 for(let i=0;i<a.size;i+=block){
  const [x,y]=await Promise.all([a,b].map(f=>f.slice(i,i+block).arrayBuffer().then(v=>new Uint8Array(v))))
  if(x.length!==y.length)throw Error('size')
  for(let j=0;j<x.length;j++)if(x[j]!==y[j])throw Error('verify')
 }
}
// A bounded copy works on user-selected folders without FileSystemHandle.move.
// Keep the source on any error, including a conflicting destination.
async function transfer(from,to,entry){
 const [src,name]=await location(from,entry.path)
 const original=await liveFile(src,name,entry)
 const [dest]=await location(to,entry.path,true)
 try{await dest.getFileHandle(name);throw Error('exists')}catch(e){if(e.name!=='NotFoundError')throw e}
 const copy=await dest.getFileHandle(name,{create:true})
 if((await copy.getFile()).size)throw Error('exists')
 const writer=await copy.createWritable({mode:'exclusive'})
 try{
  await writer.write(original.file)
  await writer.close()
 }catch(e){await writer.abort().catch(()=>{});throw e}
 const saved=await copy.getFile()
 await compare(original.file,saved)
 const fresh=await liveFile(src,name,entry)
 if(!await fresh.h.isSameEntry(original.h))throw Error('changed')
 const final=await liveFile(dest,name,{size:saved.size,modified:saved.lastModified})
 if(!await final.h.isSameEntry(copy))throw Error('changed')
 await src.removeEntry(name)
}
async function list(vision){
 const entries=[]
 let root
 try{root=await binRoot(vision)}catch(e){if(e.name==='NotFoundError')return [];throw e}
 let budget=20000
 async function walk(h,prefix,group,id,home){
  for await(const [name,item] of h.entries()){
   if(--budget<0)throw Error('limit')
   if(!component(name)&&!(item.kind==='directory'&&proofFolder(name,prefix?1:0)))continue
   const path=prefix+name
   if(item.kind==='directory'&&path.split('/').length<17)await walk(item,path+'/',group,id,home)
   if(item.kind==='file'&&(output(path)||model(path))){
    const file=await item.getFile()
    if(file.size)entries.push({path,group,id,home,size:file.size,modified:file.lastModified})
   }
  }
 }
 for await(const [group,batch] of root.entries()){
  if(batch.kind!=='directory'||!/^\d{13}-[0-9a-f-]{36}$/.test(group))continue
  for await(const [id,home] of batch.entries()){
   if(home.kind==='directory'&&slug(id))await walk(home,'',group,id,home)
  }
 }
 return entries.sort((a,b)=>b.group.localeCompare(a.group))
}
const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n}
// Only a derived model with a receipt and its original still present is eligible.
// Never use the receipt to navigate outside the matching source folder.
const model=path=>/^assets[/][a-z0-9][a-z0-9_-]*[.]rvp$/i.test(path)
async function compiled(home,f,verify=false){
 if(!model(f.path)||f.size>64*1024*1024)return false
 try{
  const stem=f.path.slice(7,-4),assets=await dir(home,'assets')
  const receipts=await dir(assets,'.rvp-imports')
  const file=await (await receipts.getFileHandle(stem+'.json')).getFile()
  if(file.size>65536)return false
  const row=JSON.parse(await file.text())
  const prefix='assets/'+stem+'.source/'
  if(row.version!==1||!row.source.startsWith(prefix)||!/^[a-f0-9]{64}$/.test(row.output))return false
  const name=row.source.slice(prefix.length)
  if(!component(name))return false
  const folder=await dir(assets,stem+'.source')
  const original=await (await folder.getFileHandle(name)).getFile()
  if(!original.size)return false
  if(!verify)return true
  const data=await liveFile(assets,stem+'.rvp',f)
  const hash=await crypto.subtle.digest('SHA-256',await data.file.arrayBuffer())
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===row.output
 }catch{return false}
}
const mb=n=>(n/1e6).toFixed(2)+' MB'
export function movable(f,project){
 return !!f.size&&output(f.path)&&!(f.path===project.live?.preview&&['preparing','render'].includes(project.live?.phase))
}
// The list and the contact sheet share one locked, verified transfer path.
export async function moveBatch(vision,project,files,progress,moved,eligible=()=>true){
 const restore=!project
 if(vision.requestPermission&&await vision.requestPermission({mode:'readwrite'})!=='granted')throw Error('access')
 await navigator.locks.request('roccia-vision-trash',async()=>{
  const root=await projects(vision)
  const batch=restore?null:await dir(await binRoot(vision,true),Date.now()+'-'+crypto.randomUUID(),true)
  for(const f of files){
   const id=restore?f.id:project.id
   if(!slug(id)||!output(f.path)&&!model(f.path))throw Error('path')
   const home=await dir(root,id)
   if(!restore&&!await home.isSameEntry(project.directory))throw Error('changed')
   if(!restore&&model(f.path)&&!await compiled(home,f,true))throw Error('changed')
   if(!restore&&(!eligible(f)||(!model(f.path)&&!movable(f,project))))throw Error('changed')
   progress(f)
   if(restore)await transfer(f.home,home,f)
   else await transfer(home,await dir(batch,id,true),f)
   moved(f)
  }
 })
}
export async function openBin(vision,project,done,current){
 const restore=!project,modal=node('dialog'),head=node('h2',restore?t('Cestino Vision','Vision trash'):project.title)
 const note=node('p',restore?t('Locale in Roccia Vision/.studio/cestino-vision. I file occupano spazio fino alla rimozione dal disco. Il ripristino non sovrascrive i file esistenti.',
 'Local to Roccia Vision/.studio/cestino-vision. Files use space until removed from disk. Restore never overwrites existing files.'):
 t('Seleziona le esportazioni da spostare nel cestino locale di Vision. I modelli RVP derivati sono selezionabili se è presente la sorgente. Restano le sorgenti, le istruzioni e la regia. Le scene che usano un modello spostato richiederanno il ripristino.',
 'Choose exports to move to local Vision trash. Derived RVP models require a source. Source files, instructions and direction stay in the project. Scenes using a moved model will need it restored.'))
 const all=node('input'),label=node('label'),rows=node('section'),footer=node('footer'),info=node('p'),cancel=node('button',t('Chiudi','Close'))
 const action=restore?t('Ripristina','Restore'):t('Sposta nel cestino','Move to trash')
 const go=node('button',action)
 const options=[]
 let busy=false,changed=false
 all.type='checkbox';label.append(all,t('Seleziona tutti','Select all'))
 modal.className='rv-bin'
 modal.setAttribute('aria-label',t('Cestino Vision','Vision trash'))
 info.setAttribute('role','status')
 label.hidden=go.disabled=true
 footer.append(cancel,go)
 modal.append(head,note,label,rows,info,footer)
 document.body.append(modal)
 const close=()=>{if(!busy&&modal.isConnected){modal.close();modal.remove();done(changed)}}
 modal.oncancel=e=>{e.preventDefault();close()}
 modal.onkeydown=e=>e.stopPropagation()
 cancel.onclick=close
 modal.showModal()
 function sync(){
  const picked=options.filter(x=>x.box.checked)
  go.disabled=!picked.length
  all.indeterminate=picked.length>0&&picked.length<options.length
  all.checked=!!picked.length&&picked.length===options.length
  info.textContent=picked.length+' / '+options.length+' · '+mb(picked.reduce((n,x)=>n+x.f.size,0))
 }
 all.onchange=()=>{for(const x of options)x.box.checked=all.checked;sync()}
 try{
  const files=restore?await list(vision):project.files.filter(f=>movable(f,project))
  if(!restore){
   for(const f of project.files)if(await compiled(project.directory,f))files.push(f)
   // Make the reviewed output easy to identify. Never select files on the user's behalf.
   if(current)files.sort((a,b)=>Number(b.path===current)-Number(a.path===current))
  }
  if(!modal.isConnected)return
  if(!files.length){info.textContent=restore?t('Cestino vuoto','Trash is empty'):t('Nessuna esportazione separata. Il progetto contiene solo materiali protetti.','No separate exports. The project only contains protected files.');return}
  for(const f of files){
   const line=node('label'),box=node('input')
   box.type='checkbox';box.onchange=sync
   line.append(box,node('span',(current&&current===f.path?t('In revisione · ','In review · '):'')+(restore?f.id+' / ':'')+f.path+(model(f.path)?t(' · Modello',' · Model'):'')),node('small',mb(f.size)))
   rows.append(line);options.push({box,f})
  }
  label.hidden=false;sync()
 }catch{info.textContent=t('Accesso non disponibile. Riapri la cartella.','Access unavailable. Reopen the folder.');return}
 go.onclick=async()=>{
  if(busy)return
  const chosen=options.filter(x=>x.box.checked)
  if(!chosen.length||!confirm(action+' · '+info.textContent+'?'))return
  busy=true
  for(const b of modal.querySelectorAll('button,input'))b.disabled=true
  let count=0
  try{
   const boxes=new Map(chosen.map(x=>[x.f,x.box]))
   await moveBatch(vision,project,[...boxes.keys()],f=>{
    info.textContent=(count+1)+' / '+chosen.length+' · '+f.path
   },f=>{
    count++;changed=true;boxes.get(f).closest('label').remove()
   })
   busy=false;close()
  }catch(e){
   busy=false;cancel.disabled=false
   info.textContent=count+' / '+chosen.length+' · '+(e.message==='exists'?t('File già presente. Nessuna sovrascrittura.','File already exists. Nothing overwritten.'):
     t('Operazione interrotta. Verifica spazio, permessi e file modificati.','Stopped. Check space, permissions and modified files.'))
  }
 }
}
