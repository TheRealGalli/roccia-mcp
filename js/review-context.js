import {t} from './lingua.js'
import {verifyLink} from './review-links.js?v=71e3cc9cf9d3a3'
import {roots} from './review-roots.js?v=71e3cc9cf9d3a3'

// Review only. No path in the archive index can trigger a read.
const labels={camera:'Camera',motion:t('Movimento','Motion'),effect:t('Effetti','Effects'),scene:t('Regia','Direction'),audio:'Audio',link:'AV',recipe:t('Ricetta','Recipe'),version:t('Versione','Version')}
export async function archiveIndex(project){
 try {
  const d=await project.directory.getDirectoryHandle('.roccia-archive')
  const file=await (await d.getFileHandle('index.json')).getFile()
  if(file.size>16*1024*1024)return
  const doc=JSON.parse(await file.text())
  if(doc.schema!=='roccia.archive/1'||doc.project!==project.id||doc.module!=='vision'||!Array.isArray(doc.components)||!/^[a-f0-9]{64}$/.test(doc.revision))return
  const groups=new Map()
  doc.components.forEach((v,i)=>{
   if(!v||!Object.hasOwn(labels,v.kind)||typeof v.path!=='string'||typeof v.pointer!=='string'||v.path.length+v.pointer.length>400)return
   if(!groups.has(v.kind))groups.set(v.kind,[])
   groups.get(v.kind).push({i,path:v.path,pointer:v.pointer})
  })
  return {groups,revision:doc.revision}
 }catch{return null}
}

export function context(files,project,workspace,openAudio,log,archive,audioDir){
 function tag(el,name,label){
  const child=document.createElement(name)
  child.textContent=label;el.append(child);return child
 }
 if(project.links?.length){
  tag(files,'h3',t('Versioni Audio','Audio versions'))
  for(const link of project.links){
   const b=tag(files,'button','')
   const title=link.project+' · '+link.version
   tag(b,'span',title)
   const kind=link.revision?link.name+' · R'+link.revision:t('Mappa','Timing map')
   tag(b,'small',kind+' ↗')
   b.title=title+' · '+kind
   b.onclick=async()=>{
    b.disabled=true
    try{
     const {audio}=await roots(audioDir||workspace)
     const result=await verifyLink(audio,link)
     if(!b.isConnected)return
     if(result==='verified'&&openAudio)await openAudio(link)
     else log(title+' · '+(result==='changed'?t('Versione modificata','Version changed'):t('Versione non disponibile','Version unavailable')))
    }catch{log(t('Riapri la cartella Audio','Reopen the Audio folder'))}
    finally{b.disabled=false}
   }
  }
 }
 if(!archive?.groups.size)return
 const group=tag(files,'details','')
 tag(group,'summary',t('Elementi archiviati','Archived elements'))
 for(const [key,items] of archive.groups){
  const details=tag(group,'details','')
  tag(details,'summary',labels[key]+' · '+items.length)
  let start=0
  const more=tag(details,'button',t('Mostra altri','Show more'))
  function page(){
   for(const item of items.slice(start,start+40)){
    const b=tag(details,'button','')
    tag(b,'span',item.path.split('/').at(-1)+' · '+(item.pointer||labels[key]))
    tag(b,'small',t('Copia','Copy'))
    b.title=item.path+item.pointer
    b.onclick=async()=>{
     try{
      const msg=t('Recupera dal progetto Vision ','Retrieve from Vision project ')+project.id+
       t(' la revisione ',' revision ')+archive.revision+t(', componente ',', component ')+item.i+
       ' ('+labels[key]+'). '+t('Conserva i dati originali.','Keep the originals.')
      await navigator.clipboard.writeText(msg)
      log(t('Riferimento copiato','Reference copied'))
     }catch{log(t('Copia non disponibile','Clipboard unavailable'))}
    }
   }
   start+=40
   if(start>=items.length)more.remove();else details.append(more)
  }
  more.onclick=page
  details.ontoggle=()=>{if(details.open&&!start)page()}
 }
}
