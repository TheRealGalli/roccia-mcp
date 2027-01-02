// The review list describes playable content. Archive capture uses the original tree.
export const report=path=>path==='studio/vision-live.json'||/(?:^|[/])(?:\d+[-_](?:check|delivery|suono-ok)|validation-report)\.json$/i.test(path)
export function source(f){
 if(!f?.size||/^[^/]+[/][^/]+[.]source[/]/i.test(f.path))return false
 if(f.kind==='video')return !/\.part\.mp4$/i.test(f.path)
 if(f.kind==='image')return !/\.svg$/i.test(f.path)||/^(?:images|assets)\//i.test(f.path)
 return f.kind==='model'
}
const footage=f=>f.kind==='video'&&/(?:^|\/)(?:assets|references?|studio|sources?|input|raw|originals?)\//i.test(f.path)
const banner=f=>f.kind==='image'&&/^film[/]banner[/]/i.test(f.path)
// Keep the real file type for decoding. A live JPEG belongs to the output
// it represents only when an indexed project receipt identifies it.
export const workFrame=(f,live)=>!!f&&f.kind==='image'&&f.path===live?.preview&&!live.final
export const proof=path=>/(?:^|\/)(?:\.prove|\.ritirati)\//.test(path)
export function previews(p){
 return p.files.filter(f=>source(f)&&!(p.live?.final&&
  (f.path==='images/live.jpg'||f.path==='studio/vision-live.jpg')))
}
export function sections(p){
 const rows=previews(p),result=[]
 if(p.live?.preview&&p.live.kind!=='model'||rows.some(f=>f.kind==='video'||banner(f)))result.push('video')
 if(p.live?.kind==='model'&&p.live.preview||rows.some(f=>f.kind==='model'))result.push('model')
 if(rows.some(f=>f.kind==='image'&&!workFrame(f,p.live)&&!banner(f)))result.push('image')
 return result
}
export function featured(p,section){
 const all=previews(p),active=all.filter(f=>!proof(f.path))
 const rows=active.length?active:all
 if(section==='image'){
  const images=rows.filter(f=>f.kind==='image'&&!workFrame(f,p.live)&&!banner(f))
  return images.find(f=>/^images[/]/i.test(f.path))||images[0]
 }
 if(p.live?.kind==='model'&&section!=='video'){
  const draft=rows.find(f=>f.path===p.live.preview)
  if(draft)return draft
 }
 if(section!=='model'){
  const live=rows.find(f=>f.path===p.live?.final)||rows.find(f=>f.path===p.live?.preview)
  if(live&&p.live.kind!=='model')return live
  const outputs=rows.filter(f=>f.kind==='video'&&!footage(f))
  const film=outputs.find(f=>/(film-finito|finale?|master|definitivo)\./i.test(f.path))
  const video=film||outputs.find(f=>/^(film|out)[/]/i.test(f.path))||outputs[0]||rows.find(banner)||rows.find(footage)
  if(video||section==='video')return video
 }
 const models=rows.filter(f=>f.kind==='model')
 // A new revision can be smaller than its predecessor. Prefer its
 // paired surface, then use size only to break ties between snapshots.
 const latest=models.filter(f=>/\.rvp$/i.test(f.path)).sort((a,b)=>
  (b.modified||0)-(a.modified||0)||b.size-a.size)[0]
 const pair=latest&&models.find(f=>/\.glb$/i.test(f.path)&&f.path.slice(0,-4)===latest.path.slice(0,-4))
 return pair||latest||models[0]||(section==='model'?undefined:rows[0])
}
// An optional local choice, never applied to a different Vision folder.
export async function archiveOnly(vision){
 try{
  const dir=await vision.getDirectoryHandle('.studio')
  const file=await (await dir.getFileHandle('archive-only.json')).getFile()
  if(file.size>65536)throw Error('Archive index too large')
  const ids=JSON.parse(await file.text())
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'))throw Error('Invalid archive index')
  return new Set(ids)
 }catch(e){if(e.name==='NotFoundError')return new Set();throw e}
}

// Sidebar presentation only. Never filter the project, watcher or archive inputs.
export function reviewGroups(rows,selected,live){
 const groups=new Map()
 for(const f of rows){
  if(f.path===selected)continue
  const key=workFrame(f,live)?live.kind==='model'?'model':'video':
   /^(versions|revisions|\.monitor)\//.test(f.path)||proof(f.path)&&f.kind!=='image'?'history':
   f.path==='images/live.jpg'&&live?.final?'technical':
   footage(f)?'source':banner(f)?'banner':f.kind
  if(!groups.has(key))groups.set(key,[])
  groups.get(key).push(f)
 }
 return groups
}
