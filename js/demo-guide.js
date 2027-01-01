import {t} from './lingua.js'

// Each step drives an actual review action. The projects and their sources
// stay untouched. A user can also leave the guide and browse independently.
function story(project){
 const step=(title,text,file=0,frame=null)=>({title,text,file,frame})
 switch(project.id){
 case 'demo-drums':return [
  step(t('Accendi la batteria','Light the kit'),t('Guarda il film con l’audio attivo. I punti disegnano i tamburi. Le luci sui bordi rendono leggibili i colpi.','Play the film with the sound on. Points trace the drums. Lights along the rims reveal the hits.')),
  step(t('Dentro la scena','Inside the scene'),t('A 2,5 s vedi il kit dall’alto. Per costruirlo, chiedi alla tua AI di separare piatti, fusti e pelli in gruppi di particelle.','At 2.5 s you see the kit from above. Ask your AI to build separate particle groups for cymbals, shells and drumheads.'),0,75),
  step(t('Segui il colpo','Follow the hit'),t('A 5 s la cassa è di fronte. Usa le frecce sotto il video per trovare il fotogramma in cui la luce supera il bordo.','At 5 s the kick faces you. Use the controls below the film to find the frame where the lights pass the rim.'),0,150),
  step(t('Controlla la camera','Check the camera'),t('Confronta l’inquadratura a 7,5 s con quella frontale. Riprendi la riproduzione per vedere come cambia la profondità.','Compare this angle at 7.5 s to the front view. Resume playback to see the change in depth.'),0,225),
  step(t('Prova con la tua AI','Try it with your AI'),t('Chiedi un’anteprima breve. In un tuo progetto puoi copiare il riferimento tecnico del fotogramma e chiedere una nuova versione.','Ask for a short preview. In your own project you can copy a frame reference and request another version.'),0,300)
 ]
 case 'demo-faglia':return [
  step(t('Esplora Faglia','Explore Faglia'),t('Trascina per ruotare il bracciale. Fermati per vedere luci e ombre dalla stessa angolazione. Con la rotella avvicini la pietra.','Drag to rotate the bracelet. Pause to see the lighting settle from that same angle. Scroll to move closer to the stone.')),
  step(t('Dal pezzo all’insieme','From parts to a whole'),t('Parti da due metà articolate. Disponi 31 pietre tonde per fila e fai convergere le due file intorno all’ottagono. Clicca una parte per evidenziarla.','Start with two hinged halves. Set 31 round stones per row and bring both rows together at the octagon. Click a part to highlight it.')),
  step(t('Guarda il render','See the render'),t('Questa macro del progetto mostra le griffe e i riflessi sul metallo. È una vista già renderizzata. La vista 3D usa un campione interattivo.','This rendered close-up shows the prongs and metal reflections. It has a fixed camera. The interactive 3D view uses a sample.'),1),
  step(t('Scegli una vista','Choose a view'),t('Ruota la pietra verso la luce. Nei tuoi progetti il riferimento tecnico conserva orientamento, zoom e parte selezionata per la tua AI.','Turn the stone toward the light. In your projects the technical reference captures orientation, zoom and the selected part for your AI.'))
 ]
 case 'demo-image':return [
  step(t('Ambra','Amber'),t('Segui le venature dal centro alle punte. Il fiore nasce da tre corone sfalsate, con undici petali per corona.','Follow the veins out to the tips. The flower is built from three offset rings, each with eleven petals.')),
  step(t('Ghiaccio','Ice'),t('Sette petali a punta per corona, con luce fredda lungo i bordi. Usa le frecce per confrontare il profilo con Ambra.','Seven pointed petals per ring, with cool light along their edges. Use the arrows to compare the outline with Amber.'),1),
  step(t('Corallo','Coral'),t('Diciannove petali per corona. La curva più stretta lascia emergere la spirale di semi al centro. Apri a schermo intero per osservarla.','Each ring has nineteen petals. A tighter curve reveals the spiral of seeds at the center. Open fullscreen for a closer look.'),2),
  step(t('Varia una cosa','Change one thing'),t('Torna a Ghiaccio. Per studiare solo la forma, chiedi alla tua AI una nuova versione a colori e inquadratura invariati.','Back to Ice. To examine shape alone, ask your AI for a new version with the same colors and framing.'),1)
 ]
 default:return [
  step(t('Marea','Tide'),t('Due onde percorrono in versi opposti un nastro di 49 filamenti. Il browser calcola ogni istante del ciclo di tre secondi.','Two waves travel in opposite directions along 49 strands. The browser computes every moment of the three-second loop.')),
  ...project.files.map((file,i)=>file.kind==='image'?step(t('Istante ','Time ')+file.seconds+' s',t('Questo fotogramma viene dalla sequenza continua. Confrontalo con il successivo e segui la cresta blu.','This frame was taken from the continuous sequence. Compare it with the next one and follow the blue crest.'),i):null).filter(Boolean)
 ]
 }
}
function prompt(id){
 switch(id){
 case 'demo-drums':return t('Con Roccia Vision crea un’anteprima verticale a 30 fps. Costruisci una batteria 3D di particelle, separa piatti, pelli e cassa. Usa gli attacchi della traccia che ti confermerò per accendere i bordi. Passa dal dettaglio alla vista frontale, poi ruota la camera. Fammi vedere un’anteprima prima del render finale.','Use Roccia Vision for a vertical 30 fps preview. Build a particle drum kit with separate cymbals, heads and kick. Use the transients of the track I confirm to light the rims. Move from a close-up to a front view, then orbit the camera. Show a preview before the final render.')
 case 'demo-faglia':return t('Con Roccia Vision prepara uno studio di bracciale a due file con pietra centrale ottagonale. Separa il metallo, le pietre e le griffe. Mostrami il modello 3D e una macro renderizzata dell’incastonatura per controllare i riflessi.','Use Roccia Vision to design a two-row bracelet with an octagonal center stone. Separate metal, stones and prongs. Show me the 3D model and a rendered macro of the setting so I can check reflections.')
 case 'demo-image':return t('Genera un fiore di luce su nero con tre corone di sette petali azzurri a punta. Crea una seconda versione con punte arrotondate. Mantieni luce, colore e camera identici. Mostrami entrambe le versioni.','Create a luminous flower on black, with three rings of seven pointed blue petals. Make a second version with rounded tips. Keep the lighting, color and camera fixed. Show both versions.')
 default:return t('Crea un nastro 3D di 49 filamenti. Fai viaggiare due onde in direzioni opposte. Esporta un ciclo di 3 secondi ed estrai un fotogramma per secondo.','Make a 3D ribbon of 49 strands with two counter-traveling waves. Render a three-second loop and extract a frame every second.')
 }
}
export function demoGuide(project){
 const steps=story(project)
 let index=0,collapsed=false,focus=false,finished=false
 return function mount(root,item,_,selectFile){
  const controller=new AbortController()
  const file=project.files.findIndex(f=>f.path===item.file.path)
  // Browsing via thumbnails or arrows keeps the lesson and preview in sync.
  if(steps[index].file!==file)index=Math.max(0,steps.findIndex(s=>s.file===file))
  const button=(label,fn,name)=>{
   const b=document.createElement('button')
   b.textContent=label;b.type='button';b.dataset.guide=name;b.onclick=fn
   return b
  }
  function visit(i){
   if(i<0||i>=steps.length)return
   index=i;focus=true
   if(steps[i].file!==file&&selectFile(project.files[steps[i].file].path))return
   if(item.media?.controls){
    const time=steps[i].frame
    item.media.pause()
    item.media.currentTime=time==null?0:(time+.02)/project.live.fps
   }
   render()
  }
  function render(){
   const step=steps[index],last=index===steps.length-1
   root.replaceChildren()
   root.classList.toggle('rv-compact',collapsed)
   if(collapsed){
    const again=button((finished?t('Rivedi la guida','Restart guide'):t('Riprendi la guida','Resume guide'))+' ↗',()=>{collapsed=false;focus=true;if(finished){finished=false;visit(0)}else render()},'resume')
    root.append(again);if(focus){again.focus({preventScroll:true});focus=false}return
   }
   const head=document.createElement('div'),label=document.createElement('span')
   label.textContent=t('Guida','Guide')+'   0'+(index+1)+' / 0'+steps.length
   head.append(label,button(t('Salta ×','Skip ×'),()=>{collapsed=true;focus=true;render()},'skip'))
   const title=document.createElement('h3'),text=document.createElement('p')
   title.textContent=step.title;text.textContent=step.text
   const nav=document.createElement('div')
   const back=button('←',()=>visit(index-1),'back')
   back.setAttribute('aria-label',t('Indietro','Previous'))
   back.disabled=!index
   const next=button(last?t('Fine','Finish'):t('Avanti →','Next →'),()=>{
    if(last){collapsed=true;finished=true;focus=true;render()}else visit(index+1)
   },'next')
   nav.append(back)
   if(last){
    const copy=button(t('Copia prompt','Copy prompt'),async()=>{
     const value=prompt(project.id)
     try{await navigator.clipboard.writeText(value);copy.textContent=t('Copiato','Copied')}
     catch{if(!controller.signal.aborted){text.textContent=value;window.getSelection()?.selectAllChildren(text)}}
    },'copy')
    copy.title=prompt(project.id);nav.append(copy)
   }
   nav.append(next)
   root.append(head,title,text,nav)
   root.scrollTop=0
   if(focus){next.focus({preventScroll:true});focus=false}
  }
  render()
  return ()=>controller.abort()
 }
}
