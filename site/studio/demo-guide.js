import {t} from './lingua.js'

// Seconds in the final film. The comparison clip starts at exactly 01:00.
const cuts=[
 [0,'00:00',t('Il velo','The veil')],
 [14+10/30,'00:14',t('La sede','The setting')],
 [19.7,'00:19',t('Entra la voce','Vocals enter')],
 [63.2,'01:03',t('78 smeraldi in orbita','78 emeralds in orbit')],
 [70.1,'01:10',t('Il rientro','Return')],
 [3859/30,'02:08',t('La firma','Signature')]
]
const story={
 model:t('Ruota la maschera. Questa copia conserva 565 gruppi in 60.000 punti. Il modello usato nel film ne ha 1.986.804.',
 'Drag to rotate. This preview keeps 565 groups in 60,000 points. The film used 1,986,804 points.'),
 v11:t('Prima versione del ponte. Confronta la sede centrale con la revisione 12.',
 'An early bridge. Compare the centre setting with revision 12.'),
 v12:t('Il ponte viene ridisegnato intorno allo smeraldo centrale. Passa al distacco per vedere come si apre la montatura.',
 'The bridge was reshaped around the centre stone. Switch to Lift to see the setting open.'),
 v13:t('Le pietre si staccano lungo gli assi delle proprie sedi. Ogni pietra conserva il suo posto per il rientro.',
 'Each stone lifts along the axis of its setting and keeps its identity for the return.'),
 render:t('Fotogramma 430. La presa Metal sviluppata per RE01 calcola i riflessi e la rifrazione delle faccette.',
 'Frame 430. A custom Metal renderer for RE01 handles reflections and refraction through the facets.'),
 before:t('Velo 06 · 01:00–01:15,2. Confronta questo estratto muto con lo stesso istante nella versione finale.',
 'Velo 06 · 01:00–01:15.2. Compare this silent excerpt with the same instant in the final film.'),
 film:t('Il Sigillo · 2 min 18 s. A 01:08 segui la discesa degli smeraldi. Per questa revisione sono cambiati 272 fotogrammi su 4.140 rispetto a Volo 08.',
 'Il Sigillo · 2 min 18 s. At 01:08, watch the emeralds descend. This revision changed 272 of 4,140 frames from Volo 08.')
}
const prompts={
 model:t('Con Roccia Vision costruisci una maschera in argento con 79 smeraldi. Assegna a ogni pietra una sede e un asse. Salva il modello e mostrami il profilo.',
 'Use Roccia Vision to build a silver mask with 79 emeralds. Give each stone its own seat and axis. Save the model and show me its profile.'),
 render:t('Mostrami una macro del ponte. Apri la sede lungo il suo asse e salva la prova come nuova revisione dello stesso progetto.',
 'Show a close-up of the bridge. Open the setting along its axis and save the study as a new revision in this project.'),
 film:t('Tieni fermo lo smeraldo centrale. Fai orbitare gli altri 78 e riportali nelle loro sedi. Cambia la firma finale. Conserva voce, musica e inquadrature approvate. Verifica gli innesti e salva una nuova versione.',
 'Keep the centre emerald fixed. Send the other 78 into orbit, then return each to its seat. Change the final signature. Keep the approved shots, vocals and music. Check the joins and save a new version.')
}
function node(tag,text,cls){
 const el=document.createElement(tag)
 if(text)el.textContent=text
 if(cls)el.className=cls
 return el
}
function button(label,action,key){
 const b=node('button',label)
 b.type='button';b.dataset.guide=key;b.onclick=action
 return b
}
export function demoGuide(){
 let position=0,compareTime=5,restoreFocus=false
 return (root,item,project,select,files)=>{
  const mode=item.file.example,video=item.media?.controls?item.media:null
  const listeners=new AbortController()
  root.replaceChildren()
  root.dataset.mode=mode
  const heading=node('h3',t('Dal modello al film','From model to film'))
  const intro=t('Una maschera, 79 smeraldi. Il lavoro si dirige in chat. Qui puoi esplorare una selezione dei file salvati in Vision.',
   'One mask, 79 emeralds. Direct the project in chat. Explore a selection of its saved files here.')
  root.append(node('small',t('Vision / Archivio demo','Vision / Demo archive')),heading,node('p',intro))
  const actions=node('nav')
  actions.setAttribute('aria-label',t('Materiali di RE01','RE01 assets'))
  const find=name=>files.find(f=>f.example===name)
  function show(name,at){
   const f=find(name)
   if(!f||mode===name)return
   if(video){video.pause();if(mode==='film')position=video.currentTime}
   if(at!=null){if(name==='film')position=at;else compareTime=at}
   if(select(f.path)){restoreFocus=true;root.inert=true}
  }
  for(const [name,label,detail] of [
   ['model',t('Maschera','Mask'),'3D'],
   ['render',t('Studi e revisioni','Studies and revisions'),t('Macro','Close-up')],
   ['film','Il Sigillo','02:18']
  ]){
   if(!find(name))continue
   const b=button('',()=>show(name),name)
   b.setAttribute('aria-pressed',String(mode===name||name==='render'&&mode.startsWith('v')||name==='film'&&mode==='before'))
   b.append(node('strong',label),node('span',detail));actions.append(b)
  }
  root.append(actions)
  const tools=node('section',null,'rv-tools')
  if(video){
   const final=mode==='film'
   video.pause()
   video.currentTime=final?position:compareTime
   if(final)video.muted=false
   if(final&&find('before'))tools.append(button(t('Confronta con Velo 06 ↗','Compare with Velo 06 ↗'),()=>{
    const s=video.currentTime
    show('before',s>=60&&s<75.2?s-60:5)
   },'before'))
   if(!final&&find('film'))tools.append(button(t('Stesso istante in Discesa 09 ↗','Same instant in Discesa 09 ↗'),()=>show('film',60+video.currentTime),'after'))
   if(final){
    const buttons=cuts.map(([seconds,time,title])=>{
     const jump=button('',()=>{video.pause();video.currentTime=seconds;update()},'cut')
     jump.append(node('span',time),node('strong',title));tools.append(jump)
     return jump
    })
    function update(){
     const active=cuts.filter(([s])=>s<=video.currentTime+.001).length-1
     buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===active)))
    }
    for(const event of ['timeupdate','seeking','seeked'])video.addEventListener(event,update,{signal:listeners.signal})
    update()
   }
  }else if(mode==='model'){
   for(const [name,yaw,pitch] of [[t('Frontale','Front'),0,0],[t('Profilo','Profile'),90,0],[t('Tre quarti','Three-quarter'),42,-24]]){
    tools.append(button(name,()=>item.viewer.angle(yaw,pitch),'angle'))
   }
  }else{
   for(const key of ['v11','v12','v13','render']){
    const f=find(key)
    if(!f)continue
    const b=button(f.title,()=>show(key),'study')
    b.setAttribute('aria-pressed',String(mode===key));tools.append(b)
   }
   if(find('film'))tools.append(button(t('Macro nel film · 00:14 ↗','Close-up in film · 00:14 ↗'),()=>show('film',430/30),'compare'))
  }
  tools.append(node('p',story[mode]))
  const prompt=node('footer')
  const example=prompts[video?'film':mode==='model'?'model':'render']
  const copy=button(t('Copia prompt','Copy prompt'),async()=>{
   try{await navigator.clipboard.writeText(example);copy.textContent=t('Copiato','Copied')}
   catch{if(copy.isConnected){const value=node('p',example);copy.replaceWith(value);window.getSelection()?.selectAllChildren(value)}}
  },'copy')
  copy.title=example
  prompt.append(node('p',t('Nel tuo progetto, «Segui modifiche» mostra le prove che la tua AI salva sul computer.',
   'In your project, “Follow changes” shows the previews your AI saves locally.')),copy)
  root.append(tools,prompt)
  root.scrollTop=0
  if(restoreFocus){actions.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});restoreFocus=false}
  return ()=>listeners.abort()
 }
}
