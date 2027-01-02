import {report} from './previews.js?v=399a2fea5b0569'
// Only the granted workspace is writable. Source handles, including a paired
// Vision folder, are read-only here. Project text is inert, never imported.
import {roots} from './review-roots.js?v=399a2fea5b0569'
import {t} from './lingua.js'
const encoder=new TextEncoder()
const hex=/^[a-f0-9]{64}$/
const limit=32*1024*1024
const doc=/\.(?:jsonl?|ya?ml|toml|txt|md|visions|py|[cm]?js|tsx?|metal|cpp|h|m|mm|inc|in|template|css|swift|csv|vtt|srt|glsl|wgsl|sh|svg|html|xml|mtl|mid[i]?|cam|cue|u32)$/i
const binary=/\.(?:midi?|cam|cue|u32)$/i
const unsafe=/(?:^|[ ./_-])(?:secret|password|credential|private.key|token|keychain|oauth|service.account|cookies?|session|auth|config\.local)(?:$|[ ./_-])/i
const media=/\.(?:mp4|mov|m4v|mkv|webm|wav|flac|mp3|rvp|bin|glb|gltf|ply|obj|stl|png|jpe?g|npz|heic|heif|avif|gif|m4a|webp)$/i
const groups=['Vision','Audio','Storico','Consegne']
const key=r=>r.group+'/'+r.name
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('')
async function child(dir,name){
 try{return await dir?.getDirectoryHandle(name)}
 catch(e){if(e.name!=='NotFoundError')throw e}
}
async function folder(dir,name){return dir.getDirectoryHandle(name,{create:true})}
async function read(dir,name){
 try{return await (await dir.getFileHandle(name)).getFile()}
 catch(e){if(e.name!=='NotFoundError')throw e}
}
async function write(dir,name,bytes){
 const h=await dir.getFileHandle(name,{create:true})
 const out=await h.createWritable()
 try{await out.write(bytes);await out.close()}
 catch(e){await out.abort().catch(()=>{});throw e}
 return h.getFile()
}
async function unpack(file,size){
 if(!file||file.size>limit+65536||!Number.isInteger(size)||size<0||size>limit)throw Error('Size')
 const reader=file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
 const b=new Uint8Array(size)
 let n=0
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   b.set(value,n);n+=value.length
  }
 }finally{await reader.cancel().catch(()=>{})}
 if(n!==size)throw Error('Incomplete')
 return b
}
async function itemBytes(store,item){
 const {hash,size}=item
 if(!hex.test(hash))throw Error('Hash')
 const d=await (await store.getDirectoryHandle('objects')).getDirectoryHandle(hash.slice(0,2))
 const bytes=await unpack(await read(d,hash+'.gz'),size)
 if(await digest(bytes)!==hash)throw Error('Integrity')
 return bytes
}
async function put(store,bytes,hash){
 const d=await folder(await folder(store,'objects'),hash.slice(0,2))
 const name=hash+'.gz',prior=await read(d,name)
 if(!prior?.size){
  const stream=new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  await write(d,name,await new Response(stream).blob())
 }
 await itemBytes(store,{hash,size:bytes.length})
}
async function load(f){
 if(!f.size||f.size>8*1024*1024)throw Error('Index')
 const b=await f.arrayBuffer()
 const id=await digest(b)
 if(f.name!==id+'.json')throw Error('Integrity')
 const r=JSON.parse(new TextDecoder().decode(b))
 if(r.schema!=='roccia.local/2'||!groups.includes(r.group)||typeof r.name!=='string'||!Number.isSafeInteger(r.date)||
    !Array.isArray(r.files)||!r.files.every(v=>v&&typeof v.path==='string'&&hex.test(v.hash)&&Number.isSafeInteger(v.size)))throw Error('Index')
 if(r.assets!==undefined&&(!Array.isArray(r.assets)||!r.assets.every(a=>a&&typeof a.path==='string'&&Number.isSafeInteger(a.size)&&Number.isFinite(a.time))))throw Error('Asset list')
 return {...r,id}
}
async function inventory(root,group){
 const rows=[],assets=[],stack=[[root,'']]
 let count=0,heavy=0
 while(stack.length){
  const [dir,prefix]=stack.pop()
  for await(const [name,h] of dir.entries()){
   if(++count>25000)throw Error('Limit')
   if(h.symlink||h.isSymlink===true||h.isSymbolicLink===true||name.startsWith('.')&&name!=='.monitor'&&
      !(group==='Vision'&&h.kind==='directory'&&['.prove','.ritirati','.rvp-imports'].includes(name))||unsafe.test(name)||/[\\:\x00-\x1f]/.test(name))continue
   const path=prefix+name
   if(h.kind==='directory'){
    if(!['node_modules','venv','__pycache__','vendor','dist','cache','frames','tmp'].includes(name)){
     if(path.split('/').length>24)throw Error('Depth')
     stack.push([h,path+'/'])
    }
   }else if(doc.test(name)&&!(group==='Vision'&&report(path))){
    const file=await h.getFile()
    rows.push({path,file,h,size:file.size,time:file.lastModified})
   }else if(media.test(name)){
    heavy++
    if(group==='Vision'&&!/(^|\/)(?:vision-live|live)\.jpg$/i.test(path)){
     const file=await h.getFile()
     if(file.size)assets.push({path,size:file.size,time:file.lastModified})
    }
   }
  }
 }
 rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 assets.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 const signature=await digest(encoder.encode(JSON.stringify([rows.map(r=>[r.path,r.size,r.time]),assets])))
 return {rows,signature,heavy,assets}
}
function valid(path,bytes){
 if(binary.test(path))return true
 if(bytes.includes(0))return false
 const text=new TextDecoder().decode(bytes)
 if(/data:(?:audio|video|image)\/[^,]{1,70};base64,|-----BEGIN [A-Z ]*PRIVATE KEY/i.test(text))return false
 // Reject embedded media in linear time.
 const chunks=/[a-zA-Z0-9+/]+/g
 let m
 if(text.length>=30000)while((m=chunks.exec(text)))if(m[0].length>=30000)return false
 if(/\.json$/i.test(path))try{JSON.parse(text)}catch{return false}
 return true
}
async function capture(job,group,dir){
 const {rows,signature,heavy,assets}=await inventory(dir,group)
 const name=dir.name,id=group+'/'+name
 const last=job.latest.get(id)
 if(!rows.length&&!assets.length||job.signatures.get(id)===signature)return
 let skipped=0,total=0
 const files=[],changed=[]
 const old=new Map(last?.files.map(f=>[f.path,f]))
 for(const row of rows){
  if(job.closed)return
  const {path,size,time,h}=row
  if(size>limit){skipped++;continue}
  const prior=old.get(path)
  if(prior?.size===size&&prior.time===time&&job.checked.has(prior.hash)){files.push(prior);continue}
  if((total+=size)>256*1024*1024)throw Error('Budget')
  const bytes=new Uint8Array(await row.file.arrayBuffer())
  if(bytes.length!==size)throw Error('Busy')
  if(!valid(path,bytes)){skipped++;continue}
  const hash=await digest(bytes)
  if(!job.checked.has(hash)){await put(job.store,bytes,hash);job.checked.add(hash)}
  files.push({path,size,time,hash})
  changed.push({h,size,time})
 }
 if(skipped)job.excluded.add(id);else job.excluded.delete(id)
 if(!files.length&&!assets.length)return
 // Recheck touched files immediately before committing a new, immutable index.
 for(const {h,size,time} of changed){
  const f=await h.getFile()
  if(f.size!==size||f.lastModified!==time)throw Error('Busy')
 }
 if(job.closed)return
 if(JSON.stringify(last?.assets||[])!==JSON.stringify(assets)||last?.files.length!==files.length||files.some(f=>old.get(f.path)?.hash!==f.hash)){
  const r={schema:'roccia.local/2',group,name,date:Date.now(),files,skipped,heavy,assets}
  const bytes=encoder.encode(JSON.stringify(r))
  if(bytes.length>8*1024*1024)throw Error('Limit')
  const filename=(await digest(bytes))+'.json'
  const saved=await load(await write(job.index,filename,bytes))
  job.latest.set(id,saved);job.rows.unshift(saved)
 }
 job.signatures.set(id,signature)
}
let current
function status(job,msg){
 if(job!==current)return
 job.message=msg
 for(const n of document.querySelectorAll('[data-archive-state]'))n.textContent=msg
}
async function sync(job){
 if(job.closed||job.running)return
 job.running=true
 clearTimeout(job.timer)
 try{
  if(document.hidden)return
  if(job.workspace.queryPermission&&await job.workspace.queryPermission({mode:'readwrite'})!=='granted')throw Error('Permission')
  const {audio,vision}=await roots(job.workspace)
  const visual=job.pair||vision
  const sources=[['Audio',audio,'progetti'],['Vision',visual,'projects']]
  const active=new Set(),pending=[]
  for(const [group,base,sub] of sources){
   if(!base)continue
   const projects=await child(base,sub)
   if(!projects)continue
   for await(const [name,h] of projects.entries()){
    if(h.kind!=='directory'||name.startsWith('.')||unsafe.test(name))continue
    if(active.size>=512)throw Error('Limit')
    if(group==='Audio'&&!await read(h,'project.json'))continue
    active.add(group+'/'+name)
    pending.push([group,h])
   }
  }
  job.active=active
  job.connected={Audio:!!audio,Vision:!!visual}
  if(job.closed)return
  // A new installation stays empty until the first real project exists.
  // An existing archive must remain readable after the last project is removed.
  if(!job.store&&!pending.length){
   const studio=await child(job.workspace,'.studio')
   job.store=studio&&await child(studio,'archivio-live')
   if(!job.store){status(job,t('In attesa di progetti','Waiting for projects'));return}
  }
  if(!job.store){
   job.store=await folder(await folder(job.workspace,'.studio'),'archivio-live')
  }
  job.index=await folder(job.store,'revisions')
  let errors=0
  const known=new Set(job.rows.map(r=>r.id+'.json'))
  for await(const [name,h] of job.index.entries()){
   if(job.closed)return
   if(!/^[a-f0-9]{64}\.json$/.test(name)||known.has(name))continue
   try{
    const r=await load(await h.getFile())
    job.rows.push(r)
    if((job.latest.get(key(r))?.date??-1)<r.date)job.latest.set(key(r),r)
   }catch{errors++}
  }
  job.rows.sort((a,b)=>b.date-a.date)
  for(const [group,h] of pending){
   if(job.closed)return
   try{await capture(job,group,h)}catch{errors++}
  }
  status(job,errors?t('Archivio incompleto · riprovo','Archive incomplete · retrying'):
   job.excluded.size?t('Salvato con esclusioni','Saved with exclusions'):t('Aggiornato','Up to date'))
 }catch(e){status(job,t('Verifica spazio e permessi','Check space and access'))}
 finally{
  job.running=false
  if(!job.closed)job.timer=setTimeout(()=>run(job),20000)
 }
}
function run(job){
 if(!job||job.closed||job.running||job.waiting)return
 job.waiting=true
 const work=()=>sync(job)
 const task=navigator.locks?navigator.locks.request('roccia.archive.live',work):work()
 task.finally(()=>{job.waiting=false})
}
export function attach(workspace,pair=null){
 if(current?.workspace===workspace&&current?.pair===pair)return
 if(current){current.closed=true;clearTimeout(current.timer);current=null}
 if(!workspace)return
 const job=current={workspace,pair,active:new Set(),closed:false,rows:[],latest:new Map(),signatures:new Map(),checked:new Set(),excluded:new Set(),connected:{},message:t('Lettura…','Reading…')}
 job.timer=setTimeout(()=>run(job),350)
}
export function library(){
 const job=current
 if(!job)return null
 return {rows:job.rows,message:job.message,read:item=>itemBytes(job.store,item),
  active:r=>job.active.has(key(r)),connected:r=>job.connected[r.group],refresh:()=>run(job)}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)run(current)})
window.addEventListener('focus',()=>run(current))
