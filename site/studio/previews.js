// The review list describes playable content. Archive capture uses the original tree.
export const report=path=>/(?:^|[/])(?:\d+[-_](?:check|delivery|suono-ok)|validation-report)\.json$/i.test(path)
export function source(f){
 if(!f?.size)return false
 if(f.kind==='video')return !/^(?:assets|references|studio|sources)\//i.test(f.path)
 if(f.kind==='image')return !/\.svg$/i.test(f.path)
 return f.kind==='model'
}
export function featured(p){
 const rows=p.files.filter(source)
 const film=rows.find(f=>f.kind==='video'&&/(film-finito|finale?|master|definitivo)\./i.test(f.path))
 return film||rows.find(f=>f.kind==='video')||
  rows.find(f=>/\.glb$/i.test(f.path)&&rows.some(g=>g.path===f.path.slice(0,-4)+'.rvp'))||
  rows.find(f=>f.kind==='model')||rows[0]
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
