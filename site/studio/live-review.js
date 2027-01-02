// Fixed local paths only. A receipt can select an indexed export, never a URL.
// Older, hand-authored live projects continue to work independently.
async function automatic(p,record){
 if(!record.size||record.size>4096)return
 const dir=await p.directory.getDirectoryHandle('studio')
 const file=await (await dir.getFileHandle('vision-live.json')).getFile()
 if(file.size!==record.size||file.lastModified!==record.modified)return
 const d=JSON.parse(await file.text())
 if(d.schema!=='roccia.preview/1'||!['model','video'].includes(d.kind)||
    !['preparing','draft','render','ready','stopped'].includes(d.phase)||
    !Number.isSafeInteger(d.frames)||d.frames<1||d.frames>10000000||
    !Number.isSafeInteger(d.frame)||d.frame<0||d.frame>d.frames||
    !Number.isFinite(d.fps)||d.fps<=0||d.fps>240)return
 const final=d.phase==='ready'&&p.files.find(f=>f.kind==='video'&&f.size&&f.path===d.final&&/^out\/(?:[^/]+\.mp4|av-edit\/[\w-]+\/edit\.mp4)$/i.test(f.path)&&!/\.part\.mp4$/i.test(f.path))
 const still=p.files.find(f=>f.kind==='image'&&f.path==='studio/vision-live.jpg')
 const preview=still&&d.size===still.size&&still.size>0&&still.size<=4194304?still.path:undefined
 if(!preview&&!final)return
 // A newer standalone model takes precedence over a past production.
 if(d.phase!=='render'&&p.files.some(f=>f.kind==='model'&&f.modified>record.modified))return
 return {auto:true,kind:d.kind,phase:d.phase,modified:record.modified,frame:d.frame,
  frames:d.frames,fps:d.fps,preview,final:final?.path}
}
export async function liveReview(p){
 const record=p.files.find(f=>f.path==='studio/vision-live.json')
 const manual=p.files.find(f=>f.path==='studio-live.json')
 if(record){
  try{
   if(!manual||record.modified>=manual.modified)p.live=await automatic(p,record)
  }catch(e){if(e.name==='NotAllowedError')throw e}
  // Keep superseded live stills available separately from finished media.
  if(!p.live?.preview||p.live.final){
   p.working=p.files.filter(f=>f.path==='studio/vision-live.jpg')
   p.files=p.files.filter(f=>f.path!=='studio/vision-live.jpg')
  }
  if(p.live)return p
 }
 const manifest=manual
 if(!manifest||manifest.size>8192)return p
 try{
  const file=await (await p.directory.getFileHandle(manifest.path)).getFile()
  if(file.size>8192)return p
  const d=JSON.parse(await file.text())
  if(d.schema!=='roccia.live/1'||typeof d.title!=='string'||!d.title.trim()||d.title.length>96||
   !Number.isSafeInteger(d.frames)||d.frames<=0||d.frames>10000000||!Number.isFinite(d.fps)||d.fps<=0||d.fps>240)return p
  const final=p.files.find(f=>f.kind==='video'&&f.size&&f.path===d.final&&/^(film|out)\//.test(f.path)&&!/[.]part[.]mp4$/i.test(f.path))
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
  const format=/[.](mp4|webm|mov)$/i.exec(typeof d.final==='string'?d.final:'')?.[1].toUpperCase()
  p.live={kind:'video',phase:final?'ready':'render',format,frame,modified:modified||preview?.modified||manifest.modified,
   frames:d.frames,fps:d.fps,preview:preview?.path,final:final?.path}
  p.title=d.title.trim()
  p.updated=Math.max(p.updated,modified)
 }catch{}
 return p
}
export function liveLabel(live,it){
 if(!live)return ''
 if(live.final)return it?'Film disponibile':'Film available'
 if(live.phase==='stopped')return it?'Render interrotto':'Render stopped'
 if(live.phase==='draft'||live.phase==='ready')return it?'Anteprima':'Preview'
 if(live.phase==='preparing')return it?'Preparazione':'Preparing'
 if(!live.frame&&live.phase==='render')return it?'Avvio render':'Starting render'
 if(!live.frame)return it?'Anteprima':'Preview'
 const percent=Math.floor(100*live.frame/live.frames)
 const state=Date.now()-live.modified>120000?(it?'Ultimo dato':'Last update'):(it?'Render':'Render')
 return state+' '+percent+'% · '+live.frame+'/'+live.frames
}
