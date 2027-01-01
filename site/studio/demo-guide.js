import {t} from './lingua.js'

// Times are relative to the silent cut. Keep the playhead when the user
// inspects the actual model or the still that belongs to the same piece.
const cuts=[
 [0,'00:00',t('Apertura','Opening'),t('La camera arretra per mostrare il profilo e l’apertura del bracciale.','The camera pulls back to reveal the bracelet’s profile and opening.')],
 [4,'00:04',t('Le griffe','The prongs'),t('La camera si avvicina alla montatura. Segui i riflessi sulle quattro griffe.','The camera moves close to the setting. Follow the highlights on the four prongs.')],
 [9,'00:09',t('La fenditura','The split'),t('Le particelle si separano. La pietra centrale resta il punto di riferimento mentre la forma si ricompone.','The particles separate. The centre stone anchors the shot as the shape comes back together.')]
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
  const heading=node('h3',mode==='film'?t('Dal modello al film','From model to film'):
   mode==='model'?t('La forma in 3D','The shape in 3D'):t('Quattro griffe','Four prongs'))
  heading.tabIndex=-1
  const intro=mode==='film'?
   t('Con Vision collegato a Claude, descrivi il gioiello e come vuoi riprenderlo. Qui vedi tre inquadrature di Faglia, senza audio.',
     'With Vision connected to Claude, describe the piece and how to film it. Here are three shots from Faglia, without sound.'):
   mode==='model'?t('Trascina per ruotare il bracciale. Usa la rotella per avvicinarti e scegli una parte sotto il modello. Il film usa una versione più dettagliata.',
     'Drag to rotate the bracelet. Scroll to zoom and select a part below the model. The film uses a more detailed version.'):
   t('Questo dettaglio mostra come la luce separa le pietre dal metallo. Il fondo è un colore della scena. Le immagini di studio servono a scegliere l’inquadratura.',
     'This close-up shows how light separates the stones from the metal. The background is a scene colour. Stills help you choose the framing.')
  root.append(node('small',mode==='film'?t('Vision / Regia','Vision / Direction'):mode==='model'?'Vision / 3D':'Vision / Render'),heading,node('p',intro))
  const tools=node('section',null,'rv-tools')
  if(video){
   if(fromFilm){video.pause();video.currentTime=position}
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
   for(const [name,yaw,pitch] of [[t('Frontale','Front'),0,0],[t('Profilo','Profile'),90,0],[t('Tre quarti','Three-quarter'),42,-24]]){
    tools.append(button(name,()=>item.viewer.angle(yaw,pitch),'angle'))
   }
  }else{
   tools.append(node('p',t('Prova a chiedere in chat «Avvicinati alla pietra e rallenta il passaggio sulle griffe».',
    'Try asking in chat “Move closer to the stone and slow down as you pass the prongs.”')))
  }
  const actions=node('nav')
  for(const [name,label] of [['film',t('Torna al film','Back to film')],['model',t('Esplora in 3D','Explore in 3D')],['render',t('Osserva le griffe','Inspect the prongs')]]){
   const f=files.find(f=>f.example===name)
   if(!f||mode===name)continue
   const b=button(label,()=>{
    if(video){position=video.currentTime;fromFilm=true;video.pause()}
    if(select(f.path)){restoreFocus=true;root.inert=true}
   },name)
   b.append(node('span','↗'));actions.append(b)
  }
  const prompt=node('footer')
  const copy=button(t('Copia prompt','Copy prompt'),async()=>{
   try{await navigator.clipboard.writeText(prompts[mode]);copy.textContent=t('Copiato','Copied')}
   catch{if(copy.isConnected){const value=node('p',prompts[mode]);copy.replaceWith(value);window.getSelection()?.selectAllChildren(value)}}
  },'copy')
  copy.title=prompts[mode]
  prompt.append(node('p',t('Nei tuoi progetti, «Segui modifiche» mostra le prove che Claude salva sul tuo computer.',
   'In your own projects, “Follow changes” shows the previews Claude saves on your computer as you work.')),copy)
  root.append(tools,actions,prompt)
  root.scrollTop=0
  if(restoreFocus){heading.focus({preventScroll:true});restoreFocus=false}
  return ()=>listeners.abort()
 }
}
