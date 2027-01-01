import {language,t} from './lingua.js'
const it=language==='it'
const choices=[
 ['audio','Audio','Supercastle',t('Ascolta le tracce e prova il mixer.','Listen to individual tracks and try the mixer.'),'#79f8ba'],
 ['vision','Vision',t('Video · 3D · Immagini','Video · 3D · Images'),t('Entra nell’archivio di Roccia Karats Faglia. Ruota il modello, esamina le griffe e guarda il film.','Open the Roccia Karats Faglia archive. Rotate the model, inspect the prongs and watch the film.'),'#ffbc74']
]
// Decorative point studies. The project is created only after a choice.
function artwork(canvas,index){
 const ctx=canvas.getContext('2d')
 if(!ctx)return
 const [, , , ,accent]=choices[index]
 ctx.clearRect(0,0,800,540)
 const points=[],tau=2*Math.PI
 for(let j=0;j<68;j++)for(let k=0;k<110;k++){
  const u=j/67,v=k/110,a=tau*v
  let x,y,z
  if(index===1){
   const [cx,cy,r,aspect]=[[0,80,113,1],[-77,-48,68,.59],[70,-55,67,.59],[-176,35,68,.71],[170,35,68,.7],[-181,-134,91,.31],[160,-154,96,.31]][j%7]
   const ring=j<20?1:.87-.65*u
   x=cx+Math.cos(a)*r*ring;y=cy+Math.sin(a)*r*ring*aspect;z=.4+Math.cos(a*18)*.9-u
  }else{
   const p=(u-.5)*2,r=205+28*p
   const wave=Math.sin(5*a+2*p)+Math.sin(3*a-p*2)*.7+Math.sin(a*12+p)*.35
   x=r*Math.cos(a)
   y=r*Math.sin(a)*.35+p*65+wave*48-x*.08
   z=Math.sin(a)+.32*wave
  }
  points.push([x,y,z])
 }
 points.sort((a,b)=>a[2]-b[2])
 for(const [x,y,z] of points){
  ctx.fillStyle=z>1.03?'#fff5ce':accent
  ctx.globalAlpha=Math.min(.99,Math.max(.09,.46+.32*z))
  ctx.beginPath();ctx.arc(400+x,270+y,Math.max(.6,1.46+.47*z),0,tau);ctx.fill()
 }
 ctx.globalAlpha=1
}

export function openDemo(){
 if(document.querySelector('.rc-picker'))return
 const previous=document.activeElement
 const picker=document.createElement('dialog')
 picker.className='rc-picker'
 picker.setAttribute('aria-labelledby','rc-heading')
 picker.innerHTML=`
 <div class="rc-top"><strong>Roccia MCP <i>/</i> Demo</strong><button type="button" class="rc-close"></button></div>
 <div class="rc-deck">
 <div><h1 id="rc-heading">${t('Scegli una demo','Choose a demo')}<i>.</i></h1>
 <div class="rc-options"></div></div>
 <div class="rc-sample"><canvas width="800" height="540" aria-hidden="true"></canvas>
 <div class="rc-id"></div><p></p></div></div>
 <footer><span>${t('Progetti di prova · Nessun accesso alla tua cartella','Sample projects · No access to your folder')}</span>
 <span aria-hidden="true">${t('↑ ↓ Scegli   ↵ Apri','↑ ↓ Select   ↵ Open')}</span></footer>`
 const $=s=>picker.querySelector(s),buttons=[],art=new Map()
 const close=$('.rc-close'),canvas=$('canvas'),deck=$('.rc-deck')
 const closeLabel=t('Chiudi ×','Close ×')
 close.textContent=closeLabel
 let active=-1,pending,frame,closed=false,showing=false
 let finish
 const done=new Promise(resolve=>{finish=resolve})
 function select(i){
  if(i===active)return
  active=i
  const [,label,title,desc,c]=choices[i]
  picker.style.setProperty('--tone',c)
  for(const [j,b] of buttons.entries())b.classList.toggle('rc-active',j===i)
  $('.rc-id').textContent=label+'  /  '+title
  $('.rc-sample p').textContent=desc
  cancelAnimationFrame(frame)
  frame=requestAnimationFrame(()=>{
   if(!art.has(i)){
    const sheet=canvas.cloneNode()
    artwork(sheet,i)
    art.set(i,sheet)
   }
   const ctx=canvas.getContext('2d')
   ctx?.clearRect(0,0,canvas.width,canvas.height)
   ctx?.drawImage(art.get(i),0,0)
  })
 }
 function reset(error=false){
  if(!pending)return
  const {controller,index}=pending
  pending=null
  controller.abort()
  const b=buttons[index]
  b.removeAttribute('aria-busy')
  b.querySelector('span').textContent=error?t('Riprova','Try again'):choices[index][2]
 }
 function restore(i){
  showing=false
  if(!closed&&picker.open){
   select(i)
   buttons[i].focus({preventScroll:true})
  }
 }
 async function start(i){
  if(closed||showing||pending?.index===i)return
  reset()
  select(i)
  const controller=new AbortController(),{signal}=controller
  pending={index:i,controller}
  const b=buttons[i]
  b.setAttribute('aria-busy','true')
  b.querySelector('span').textContent=t('Preparazione…','Preparing…')
  const [kind]=choices[i]
  try{
   if(kind==='audio'){
    const audio=await import('./demo-host.js?v=e84d5aabc741f1')
    if(signal.aborted)return
    showing=true
    await audio.openDemo()
   }else{
    const [{visionProject},{openReview},{demoGuide}]=await Promise.all([import('./demo-media.js?v=e84d5aabc741f1'),import('./review.js?v=e84d5aabc741f1'),import('./demo-guide.js?v=e84d5aabc741f1')])
    if(signal.aborted)return
    const project=await visionProject(it,signal)
    if(signal.aborted)return
    showing=true
    await new Promise((ok,fail)=>{
     if(!openReview(project,null,unavailable=>unavailable?fail(Error()):ok(),{section:project.files[0].kind,demo:true,onDemoMedia:demoGuide(project)}))fail(Error())
    })
   }
   if(!signal.aborted){reset();restore(i)}
  }catch(e){
   if(signal.aborted)return
   reset(true)
   restore(i)
  }
 }
 for(const [i,[kind,label,title,desc]] of choices.entries()){
  const b=document.createElement('button')
  b.type='button'
  b.autofocus=i===0
  b.dataset.sample=kind
  b.innerHTML=`<small>0${i+1}</small><b>${label}</b><span role="status">${title}</span><em aria-hidden="true">↗</em>`
  b.title=desc
  b.onfocus=()=>{if(!showing)select(i)}
  // Returning from a demo can generate pointerenter under a stationary mouse.
  b.onpointermove=event=>{
   if(!showing&&!pending&&event.pointerType==='mouse'&&(event.movementX||event.movementY)&&document.activeElement!==b)b.focus({preventScroll:true})
  }
  b.onclick=()=>start(i)
  buttons.push(b);$('.rc-options').append(b)
 }
 deck.onkeydown=e=>{
  if(e.ctrlKey||e.altKey||e.metaKey||showing)return
  const n=buttons.length
  const next={ArrowDown:(active+1)%n,ArrowUp:(active+n-1)%n,Home:0,End:n-1}[e.key]
  if(!Number.isInteger(next))return
  e.preventDefault()
  buttons[next].focus()
 }
 function dismiss(){
  if(closed)return
  closed=true
  reset()
  cancelAnimationFrame(frame)
  art.clear()
  picker.close();picker.remove()
  const target=previous?.isConnected?previous:document.querySelector('#avvio [data-az=demo]')
  target?.focus({preventScroll:true})
  window.dispatchEvent(new Event('studio-demo-closed'))
  finish()
 }
 close.onclick=dismiss
 picker.oncancel=e=>{e.preventDefault();close.onclick()}
 picker.onclose=dismiss
 document.body.append(picker)
 select(0)
 picker.showModal()
 return done
}
