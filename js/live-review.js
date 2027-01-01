// An opt-in work in progress. Resolve media only from already indexed files.
// Progress is a small local log in a single named production directory.
export async function liveReview(p,budget={labBytes:0}){
 const report=p.files.find(f=>f.kind==='lab')
 if(report){
  // A file name alone does not make an inspectable experiment.
  const bytes=budget.labBytes||0
  if(report.size>1048576||bytes+report.size>8388608)report.kind='other'
  else try{
   budget.labBytes=bytes+report.size
   const file=await (await p.directory.getFileHandle('studio-lab.json')).getFile()
   if(!file.size||file.size!==report.size)throw Error('writing')
   const {parseLab}=await import('./review-lab.js?v=8cf9e9e43a0620')
   const lab=parseLab(JSON.parse(await file.text()))
   if(p.title===p.id)p.title=lab.title
  }catch(e){
   if(e.name==='NotAllowedError')throw e
   report.kind='other'
  }
 }

 const manifest=p.files.find(f=>f.path==='studio-live.json')
 if(!manifest||manifest.size>8192)return p
 try{
  const file=await (await p.directory.getFileHandle(manifest.path)).getFile()
  if(file.size>8192)return p
  const d=JSON.parse(await file.text())
  if(d.schema!=='roccia.live/1'||typeof d.title!=='string'||!d.title.trim()||d.title.length>96||
   !Number.isSafeInteger(d.frames)||d.frames<=0||d.frames>10000000||!Number.isFinite(d.fps)||d.fps<=0||d.fps>240)return p
  const final=p.files.find(f=>f.kind==='video'&&f.size&&f.path===d.final&&f.path.startsWith('film/'))
  const stills=Array.isArray(d.stills)?d.stills.slice(0,40):[]
  const preview=p.files.find(f=>f.kind==='image'&&f.size&&f.path==='images/live.jpg'&&f.modified>=manifest.modified-3000)||
   p.files.find(f=>f.kind==='image'&&f.size&&f.path.startsWith('images/')&&stills.includes(f.path))
  let frame=0,modified=0
  if(!final&&/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(d.production)){
   try{
    const dir=await p.directory.getDirectoryHandle(d.production)
    const log=await (await dir.getFileHandle('avanzamento.log')).getFile()
    const rows=(await log.slice(-4096).text()).split(/\r?\n/).reverse()
    const latest=rows.map(s=>/^(\d+)\s*\|\s*[\d.]+ fps\s*$/.exec(s)).find(Boolean)
    if(latest){frame=Math.min(d.frames,Number(latest[1])+1);modified=log.lastModified}
   }catch{}
  }
  p.live={frame,modified,frames:d.frames,fps:d.fps,preview:preview?.path,final:final?.path}
  p.title=d.title.trim()
  p.updated=Math.max(p.updated,modified)
 }catch{}
 return p
}
export function liveLabel(live,it){
 if(!live)return ''
 if(live.final)return it?'Film disponibile':'Film available'
 if(!live.frame)return it?'Anteprima':'Preview'
 const percent=Math.floor(100*live.frame/live.frames)
 const state=Date.now()-live.modified>120000?(it?'Ultimo dato':'Last update'):(it?'Render':'Render')
 return state+' '+percent+'% · '+live.frame+'/'+live.frames
}
