import {t} from './lingua.js'

const prompts={
 drums:t('Con Roccia Vision crea una batteria 3D di particelle su fondo nero. Separa cassa, piatti e tamburi. Chiedimi quale traccia usare, poi illumina i bordi a ogni colpo. Salva nel progetto una prova dall’alto e una frontale. Aspetta il mio parere prima del render finale.',
         'Use Roccia Vision to build a 3D particle drum kit on black. Keep kick, cymbals and drums separate. Ask which track to use, then light the rims on each hit. Save overhead and front previews in the project. Wait for my feedback before the final render.'),
 model:t('Con Roccia Vision crea un bracciale a due file con una pietra ottagonale. Mantieni separati metallo, griffe e pietre. Salva nel progetto il modello 3D e una macro dell’incastonatura. Conserva anche le misure e la posizione delle parti in un file JSON. Aspetta il mio parere prima del render finale.',
         'Use Roccia Vision to make a two-row bracelet with an octagonal stone. Keep metal, prongs and stones separate. Save the 3D model and a close-up of the setting in the project. Record dimensions and part positions in a JSON file too. Wait for my feedback before the final render.'),
 flower:t('Con Roccia Vision disegna un fiore di particelle su nero con tre corone di petali. Salva tre prove separate in ambra, azzurro e corallo, con la stessa inquadratura. Conserva nel progetto le forme e i parametri in JSON. Mostrami le prove prima del render finale.',
          'Use Roccia Vision to draw a particle flower on black with three rings of petals. Save separate amber, ice blue and coral previews with the same framing. Keep the shapes and parameters in the project as JSON. Show me the previews before rendering the final image.'),
 tide:t('Con Roccia Vision crea un nastro di 49 filamenti attraversato da due onde opposte. Salva una prova di tre secondi e un fotogramma al secondo nel progetto.',
        'Use Roccia Vision to create a ribbon of 49 strands with two opposing waves. Save a three-second preview and one still per second in the project.')
}

// Each chapter points to real media. Never simulate a connection to Claude
// or a render in progress. Omit a chapter if its example failed to load.
function story(files){
 const steps=[]
 function add(file,title,text,frame){
  steps.push({file,title,text,frame})
 }
 add(files[0],t('Parti da un’idea','Start with an idea'),
  t('Con Vision installato e collegato a Claude via MCP, descrivi in chat il video, il modello o l’immagine che vuoi. Claude usa Vision sul tuo computer. Non serve aprire un editor 3D.',
    'With Vision installed and connected to Claude via MCP, describe the video, model or image you want in chat. Claude runs Vision on your computer. You don’t need to open a 3D editor.'))
 for(const file of files){
  switch(file.example){
   case 'drums':
    add(file,t('La batteria si accende','Light up the kit'),
     t('«Voglio una batteria di luce. A ogni colpo accendi il bordo del tamburo che suona.» Vision costruisce la scena con particelle 3D. A 2,5 secondi la vedi dall’alto.',
       '“Build a drum kit out of light. On each hit, light up the rim of the drum being played.” Vision builds the scene with 3D particles. Here it is from above at 2.5 seconds.'),75)
    add(file,t('Cambia la camera','Move the camera'),
     t('Ora sei davanti alla cassa. Puoi cambiare il punto di vista e tenere lo stesso strumento. Avanza di un fotogramma o premi Play per seguire le luci.',
       'Now you’re facing the kick drum. You can move the camera around the same instrument. Step forward one frame or press Play to follow the lights.'),150)
    add(file,t('Intervieni durante il lavoro','Give feedback as you go'),
     t('Qui vedi un video già pronto. Nei tuoi progetti, apri la cartella Roccia MCP su rocciamcp.com e attiva «Segui modifiche». Vedrai le anteprime man mano che Claude le salva. In chat puoi dirgli «A 7,5 secondi rallenta la camera».',
       'This demo uses a finished video. For your own work, open your Roccia MCP folder on rocciamcp.com and turn on “Follow changes”. Previews appear as Claude saves them. In chat, try “Slow the camera down at 7.5 seconds.”'),225)
    break
   case 'model':
    add(file,t('Ruota Faglia','Rotate Faglia'),
     t('Trascina il bracciale. Quando ti fermi, la luce rivela i dettagli. Seleziona un pezzo e chiedi a Claude di cambiare solo quello. «Ingrandisci solo la pietra centrale.»',
       'Drag the bracelet. Pause to let the lighting reveal the details. Pick a part to see how specific you can be in chat. “Enlarge just the center stone.”'))
    add(file,t('Riusa le parti','Reuse the parts'),
     t('Chiedi a Claude di tenere separati pietre e metallo e di salvare misure, posizioni e movimenti in un file JSON del progetto. L’archivio locale può conservare questi dati. Tieni anche gli originali per ricreare il pezzo.',
       'Ask Claude to keep stones and metal separate and save dimensions, positions and motion in a project JSON file. The local archive can keep those details. Keep the originals too if you want to rebuild the piece.'))
    break
   case 'render':
    add(file,t('Guarda il render','See the render'),
     t('Ecco le griffe che tengono la pietra. Questa macro è un render già pronto di Faglia. Chiedi una prova così per controllare i riflessi prima di far renderizzare tutto il video.',
       'Look at the prongs holding the stone. This is a finished close-up render of Faglia. Ask for a still like this to check reflections before rendering the entire film.'))
    break
   case 'flower0':
    add(file,t('Disegna con la luce','Draw with light'),
     t('«Voglio un fiore d’ambra su nero.» Qui undici petali per corona si sovrappongono. Segui una venatura dal centro alla punta.',
       '“I want an amber flower on black.” Eleven petals overlap in each ring. Follow a vein from the center to the tip.'))
    break
   case 'flower1':
    add(file,t('Confronta le varianti','Compare variations'),
     t('«Prova sette petali a punta e una luce fredda.» Con le frecce sopra l’immagine puoi confrontare Ghiaccio e Ambra. Chiedi a Claude di salvare una versione per ogni prova.',
       '“Try seven pointed petals and a cool light.” Use the arrows above the image to compare Ice and Amber. Ask Claude to save each version separately.'))
    break
   case 'flower2':
    add(file,t('Scegli cosa tenere','Choose what to keep'),
     t('In Corallo i petali sono più fitti. Per combinare due prove puoi dire «Tieni il colore di Corallo e usa la forma di Ghiaccio».',
       'Coral has more densely packed petals. To combine two studies, try “Keep Coral’s color and use the shape of Ice.”'))
    break
   case 'tide':
    add(file,file.caption,t('Due onde percorrono il nastro in direzioni opposte. Segui la cresta blu e confronta i fotogrammi salvati nella galleria.',
                            'Two waves travel along this ribbon in opposite directions. Follow the blue crest and compare the saved frames in the gallery.'))
  }
 }
 add(files.at(-1),t('Prova con Claude','Try it with Claude'),
  t('Copia la richiesta e incollala in Claude. Cambia il soggetto e chiedi una prima prova. Questa demo usa esempi pronti e lascia intatta la tua cartella.',
    'Copy the prompt into Claude. Change the subject and ask for a first preview. This demo uses prepared examples and leaves your folder untouched.'))
 return steps
}

export function demoGuide(project){
 let steps=story(project.files),count=project.files.length
 let index=0,collapsed=false,focus=false,finished=false
 const number=n=>String(n).padStart(2,'0')
 return function mount(root,item,_,selectFile,gallery){
  if(gallery.length!==count){
   steps=story(gallery);count=gallery.length;index=0
  }
  const file=item.file
  let alive=true
  if(steps[index].file!==file)index=Math.max(0,steps.findIndex(s=>s.file===file))
  const button=(label,fn,name)=>{
   const b=document.createElement('button')
   b.textContent=label;b.type='button';b.dataset.guide=name;b.onclick=fn
   return b
  }
  function visit(i){
   if(!alive||i<0||i>=steps.length)return
   const target=steps[i].file
   if(target!==file){
    if(selectFile(target.path)){
     index=i;focus=true;root.inert=true
    }
    return
   }
   index=i;focus=true
   if(i===0&&item.media?.controls)item.media.currentTime=0
   sync()
  }
  function sync(){
   const frame=steps[index].frame
   if(!collapsed&&frame!=null&&item.media?.controls){
    item.media.pause()
    item.media.currentTime=(frame+.02)/project.live.fps
   }
   render()
  }
  function render(){
   const step=steps[index],last=index===steps.length-1
   root.inert=false
   root.replaceChildren()
   root.classList.toggle('rv-compact',collapsed)
   if(collapsed){
    const again=button((finished?t('Rivedi la guida','Restart guide'):t('Riprendi la guida','Resume guide'))+' ↗',()=>{
     collapsed=false;visit(finished?0:index);finished=false
    },'resume')
    root.append(again);if(focus){again.focus({preventScroll:true});focus=false}return
   }
   const head=document.createElement('div'),label=document.createElement('span')
   label.textContent='Vision   '+number(index+1)+' / '+number(steps.length)
   head.append(label,button(t('Salta ×','Skip ×'),()=>{collapsed=true;focus=true;render()},'skip'))
   const title=document.createElement('h3'),text=document.createElement('p')
   title.textContent=step.title;text.textContent=step.text
   const progress=document.createElement('div')
   progress.className='rv-progress'
   progress.style.setProperty('--done',100*(index+1)/steps.length+'%')
   const nav=document.createElement('div')
   const back=button('←',()=>visit(index-1),'back')
   back.setAttribute('aria-label',t('Indietro','Previous'))
   back.disabled=!index
   const next=button(last?t('Fine','Finish'):t('Avanti →','Next →'),()=>{
    if(last){collapsed=true;finished=true;focus=true;render()}else visit(index+1)
   },'next')
   const value=prompts[file.example]||prompts[file.example==='render'?'model':'flower']
   const copy=button(t('Copia prompt','Copy prompt'),async()=>{
    try{await navigator.clipboard.writeText(value);copy.textContent=t('Copiato','Copied')}
    catch{if(alive&&copy.isConnected){text.textContent=value;window.getSelection()?.selectAllChildren(text)}}
   },'copy')
   copy.title=value
   nav.append(back,copy,next)
   root.append(head,progress,title,text,nav)
   root.scrollTop=0
   if(focus){next.focus({preventScroll:true});focus=false}
  }
  const list=root.closest('aside').querySelector('[data-r=files]')
  const current=list.querySelector('[aria-pressed=true]')
  if(current){
   const box=current.getBoundingClientRect(),bounds=list.getBoundingClientRect()
   if(box.bottom>bounds.bottom)list.scrollTop+=box.bottom-bounds.bottom
   if(box.top<bounds.top)list.scrollTop+=box.top-bounds.top
  }
  sync()
  return ()=>{alive=false}
 }
}
