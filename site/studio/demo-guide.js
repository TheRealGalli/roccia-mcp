import {t} from './lingua.js'

// Times are relative to the silent cut. Keep the playhead when the user
// inspects the actual model or the still that belongs to the same piece.
const cuts=[
 [0,'00:00',t('Apertura','Opening'),t('La camera arretra per mostrare il profilo e l’apertura del bracciale.','The camera pulls back to reveal the bracelet’s profile and opening.')],
 [4,'00:04',t('Le griffe','The prongs'),t('La camera si avvicina alla montatura. Segui i riflessi sulle quattro griffe.','The camera moves close to the setting. Follow the highlights on the four prongs.')],
 [9,'00:09',t('La fenditura','The split'),t('Guarda il centro. A 00:10,25 le particelle si separano. A 00:14 la forma si ricompone intorno alla pietra.','Watch the centre. The particles separate at 00:10.25 and regroup around the stone at 00:14.')]
]
const prompts={
 film:t('Con Roccia Vision crea un film verticale di un bracciale su fondo prugna. Mostra il profilo, avvicinati alle griffe e separa le particelle attorno alla pietra centrale. Salva ogni inquadratura nel progetto prima di montare il film.',
        'Use Roccia Vision to make a vertical film of a bracelet on a plum background. Show the profile, move in on the prongs and separate the particles around the centre stone. Save each shot in the project before assembling the film.'),
 model:t('In Roccia Vision crea un bracciale 3D a due file con una pietra ottagonale. Separa metallo, griffe e pietre. Salva il modello e mostrami il profilo prima di muovere la camera.',
         'In Roccia Vision, build a two-row 3D bracelet with an octagonal centre stone. Keep metal, prongs and stones separate. Save the model and show me its profile before moving the camera.'),
 render:t('Con Roccia Vision fai una macro delle griffe dello stesso bracciale. Conserva la geometria, usa un fondo prugna e sposta la luce finché i bordi delle pietre si distinguono dal metallo. Salva il fotogramma.',
          'Use Roccia Vision to make a close-up of the prongs on the same bracelet. Keep the geometry, use a plum background and move the light until the stones stand out against the metal. Save the frame.')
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
 let position=0,fromFilm=false,restoreFocus=false
 return (root,item,project,select,files)=>{
  const mode=item.file.example
  const video=mode==='film'?item.media:null
  const listeners=new AbortController()
  root.replaceChildren()
  root.dataset.mode=mode
  const heading=node('h3',t('Dal modello al film','From model to film'))
  heading.tabIndex=-1
  const intro=t('Crea con Claude o un’altra AI collegata a Vision. Qui puoi controllare i file salvati nella cartella del progetto e confrontare le versioni.',
    'Create with Claude or another AI connected to Vision. Use this archive to review files saved in the project folder and compare versions.')
  root.append(node('small',t('Vision / Archivio demo','Vision / Demo archive')),heading,node('p',intro))
  const actions=node('nav')
  actions.setAttribute('aria-label',t('Materiali di Faglia','Faglia assets'))
  const assets=[
   ['model',t('Bracciale','Bracelet'),'3D'],
   ['render',t('Quattro griffe','Four prongs'),t('Macro','Close-up')],
   ['film',t('Film','Film'),t('3 estratti · 16,5 s','3 excerpts · 16.5 s')]
  ]
  function show(f){
   if(video){position=video.currentTime;fromFilm=true;video.pause()}
   if(select(f.path)){restoreFocus=true;root.inert=true}
  }
  for(const [name,label,detail] of assets){
   const f=files.find(f=>f.example===name)
   if(!f)continue
   const b=button('',()=>{if(mode!==name)show(f)},name)
   b.setAttribute('aria-pressed',String(mode===name))
   b.append(node('strong',label),node('span',detail))
   actions.append(b)
  }
  root.append(actions)
  const tools=node('section',null,'rv-tools')
  if(video){
   if(fromFilm){video.pause();video.currentTime=position}
   tools.append(node('p',t('Tre estratti muti del film di 2 min 18 s. Scegli un momento per studiare la camera.',
    'Three silent excerpts from the 2 min 18 s film. Pick a moment to inspect the camera move.')))
   const hint=node('p')
   const buttons=cuts.map(([seconds,time,title])=>{
    const jump=button('',()=>{video.pause();video.currentTime=seconds;update()},'cut')
    jump.append(node('span',time),node('strong',title))
    tools.append(jump)
    return jump
   })
   function update(){
    const active=video.currentTime>=9?2:video.currentTime>=4?1:0
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===active)))
    if(hint.textContent!==cuts[active][3])hint.textContent=cuts[active][3]
   }
   for(const event of ['timeupdate','seeking','seeked'])video.addEventListener(event,update,{signal:listeners.signal})
   update()
   tools.append(hint)
  }else if(mode==='model'){
   tools.append(node('p',t('Ruota il modello e scegli una parte sotto il bracciale. Questa copia leggera conserva le 242 parti. Il film usa il modello completo.',
    'Rotate the model and select a part below the bracelet. This lightweight copy keeps all 242 parts. The film uses the full model.')))
   for(const [name,yaw,pitch] of [[t('Frontale','Front'),0,0],[t('Profilo','Profile'),90,0],[t('Tre quarti','Three-quarter'),42,-24]]){
    tools.append(button(name,()=>item.viewer.angle(yaw,pitch),'angle'))
   }
  }else{
   tools.append(node('p',t('Osserva come la luce disegna il bordo di ogni griffa. Confronta questo studio con il movimento della camera nel secondo estratto.',
    'Notice how the light traces each prong. Compare this study with the camera move in the second excerpt.')))
   const film=files.find(f=>f.example==='film')
   if(film)tools.append(button(t('Confronta nel film · 00:04 ↗','Compare in film · 00:04 ↗'),()=>{
    position=4;fromFilm=true;show(film)
   },'compare'))
  }
  const prompt=node('footer')
  const copy=button(t('Copia prompt','Copy prompt'),async()=>{
   try{await navigator.clipboard.writeText(prompts[mode]);copy.textContent=t('Copiato','Copied')}
   catch{if(copy.isConnected){const value=node('p',prompts[mode]);copy.replaceWith(value);window.getSelection()?.selectAllChildren(value)}}
  },'copy')
  copy.title=prompts[mode]
  prompt.append(node('p',t('Con «Segui modifiche» vedi i fotogrammi durante il render e il video appena è pronto.',
   '“Follow changes” shows frames during rendering and the video once it’s ready.')),copy)
  root.append(tools,prompt)
  root.scrollTop=0
  if(restoreFocus){
   actions.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
   restoreFocus=false
  }
  return ()=>listeners.abort()
 }
}
