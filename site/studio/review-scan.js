// The same bounded parser serves one-project watches and the full library.
// Share the installation's budgets across the pool, including JSON and AV reads.
export async function scanProjects(vision,{only,progress,archived,cancelled=()=>false}={},parser){
 const {readProject,entries,child,permission,temporary,compare,PROJECT,LIMITS}=parser
 if(vision?.kind!=='directory'||link(vision))throw new TypeError('Vision · directory')
 if(only!==undefined&&(typeof only!=='string'||!PROJECT.test(only)))throw new TypeError('Vision · id')
 const budget={entries:0,bytes:0,linkBytes:0,lookups:0}
 function check(){if(cancelled())throw new DOMException('Vision','AbortError')}
 check()
 await permission(vision)
 check()
 const home=vision.name==='projects'?vision:await child(vision,'projects',budget)
 check()
 if(!home||link(home))return []
 if(home!==vision){await permission(home);check()}
 const list=only===undefined?await entries(home,budget):[[only,await child(home,only,budget)]]
 check()
 const pending=new Map()
 for(const [id,dir] of list){
  if(dir?.kind!=='directory'||dir.name!==id||link(dir)||!PROJECT.test(id)||pending.has(id))continue
  pending.set(id,dir)
  if(pending.size>LIMITS.projects)throw new RangeError('Vision · project limit')
 }
 // Read active work before projects hidden by the local archive. They still
 // share the global limits and remain available for historical Audio links.
 const ordered=Array.from(pending)
 if(archived?.size)ordered.sort(([a],[b])=>Number(archived.has(a))-Number(archived.has(b)))
 const queue=ordered.values(),rows=[]
 let finished=0,stopped=false
 const order=(a,b)=>b.updated-a.updated||compare(a.id,b.id)
 const snapshot=()=>rows.slice().sort(order)
 async function worker(){
  try{
   while(!stopped&&!cancelled()){
    const next=queue.next()
    if(next.done)return
    const [id,dir]=next.value
    let row
    try{row=await readProject(id,dir,budget);rows.push(row)}
    catch(error){if(!temporary(error))throw error}
    finished++
    if(!stopped&&!cancelled()&&finished<pending.size)progress?.(finished,pending.size,snapshot,row)
   }
  }catch(error){stopped=true;throw error}
 }
 await Promise.all(Array.from({length:Math.min(4,pending.size)},worker))
 check()
 await permission(vision)
 check()
 return rows.sort(order)
}

// Use only handles returned by directory enumeration. The caller shares its
// entry limits, visited paths, file classifier and global read budget with
// this traversal. Unknown and deeply nested areas contribute only media.
const internal=/^(?:node_modules|venv|__pycache__|vendor|dist|cache|caches|tmp|temp|frames?|fotogrammi|__MACOSX|\$RECYCLE\.BIN|System Volume Information)$|\.(?:source|tmp|part|cache)$/i
const component=/^[^.\\/:\x00-\x1f\x7f][^\\/:\x00-\x1f\x7f]*$/
const incomplete=/\.(?:part|tmp|temp|partial|crdownload)\.[^.]+$|^~/i
const media=new Set(['image','video','model'])
function link(handle){
 // File System Access exposes only 'file'/'directory' handles. Native
 // adapters can additionally mark links; never follow an indicated alias.
 return handle.symlink||
  (typeof handle.isSymlink==='function'?handle.isSymlink():handle.isSymlink)||
  (typeof handle.isSymbolicLink==='function'?handle.isSymbolicLink():handle.isSymbolicLink)
}
export function reviewEntry(handle,parts,name){
 if(!handle||handle.name!==name||typeof name!=='string'||link(handle))return false
 const folder=handle.kind==='directory'
 if(!folder&&handle.kind!=='file')return false
 if(folder&&!parts.length&&name==='.monitor')return true
 // Only the two named production folders are visible, never other dotfiles.
 if(folder&&parts.length<16&&parts[0]!=='av'&&parts[0]!=='.monitor'&&
   (name==='.prove'||(!parts.length&&name==='.ritirati')))return true
 if(!component.test(name))return false
 if(!folder)return !incomplete.test(name)
 if(parts.length>=16||internal.test(name))return false
 // Preserve the restricted one-level exchange and revision namespaces.
 if(parts[0]==='.monitor')return parts.length===1&&/^d-[a-z0-9][a-z0-9_-]{0,60}$/.test(name)
 if(parts[0]==='av')return parts.length===1&&/^[a-z0-9][\w-]{0,60}$/i.test(name)
 return true
}
export function mediaKind(name,fileKind){
 const kind=fileKind(name)
 return media.has(kind)?kind:null
}
