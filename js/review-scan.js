// The same bounded parser serves one-project watches and the full library.
// Share the installation's budgets across the pool, including JSON and AV reads.
export async function scanProjects(vision,{only,progress,archived,cancelled=()=>false}={},parser){
 const {readProject,entries,child,permission,temporary,compare,PROJECT,LIMITS}=parser
 if(vision?.kind!=='directory')throw new TypeError('Vision · directory')
 if(only!==undefined&&(typeof only!=='string'||!PROJECT.test(only)))throw new TypeError('Vision · id')
 const budget={entries:0,bytes:0,linkBytes:0,lookups:0}
 function check(){if(cancelled())throw new DOMException('Vision','AbortError')}
 check()
 await permission(vision)
 check()
 const home=vision.name==='projects'?vision:await child(vision,'projects',budget)
 check()
 if(!home)return []
 if(home!==vision){await permission(home);check()}
 const list=only===undefined?await entries(home,budget):[[only,await child(home,only,budget)]]
 check()
 const pending=new Map()
 for(const [id,dir] of list){
  if(dir?.kind!=='directory'||dir.name!==id||!PROJECT.test(id)||pending.has(id))continue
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
