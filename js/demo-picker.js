import {language,t} from './lingua.js'
const it=language==='it'
const choices=[
 ['audio','Audio','Supercastle',t('Ascolta le tracce e prova il mixer.','Listen to individual tracks and try the mixer.'),'#79f8ba'],
 ['video','Video','La batteria',t('Segui le luci e confronta le inquadrature.','Follow the lights and compare camera angles.'),'#ffbc74'],
 ['model',t('Modelli 3D','3D models'),'Faglia',t('Ruota il bracciale e osserva il render delle griffe.','Rotate the bracelet and inspect the rendered prongs.'),'#fcaaab'],
 ['image',t('Immagini','Images'),t('Fioritura','Bloom'),t('Sfoglia tre studi botanici.','Browse three botanical studies.'),'#ffa4b6'],
 ['engine',t('Laboratorio','Lab'),t('Motore R4','R4 engine'),t('Esplora i quattro tempi, un grado alla volta.','Explore four strokes, one degree at a time.'),'#ff923f']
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
  if(index===3){
   const b=a+u*.48,r=222*Math.pow(u,.74)*(.84+.16*Math.cos(9*b))
   x=r*Math.cos(a);y=r*Math.sin(a);z=Math.sin(9*b)*u+.3*Math.cos(r/27)
   y=y*.89-z*31
  }else if(index===1){
   const [cx,cy,r,aspect]=[[0,80,113,1],[-77,-48,68,.59],[70,-55,67,.59],[-176,35,68,.71],[170,35,68,.7],[-181,-134,91,.31],[160,-154,96,.31]][j%7]
   const ring=j<20?1:.87-.65*u
   x=cx+Math.cos(a)*r*ring;y=cy+Math.sin(a)*r*ring*aspect;z=.4+Math.cos(a*18)*.9-u
  }else if(index===2){
   const r=227+6*Math.cos(u*6*tau)
   x=r*Math.cos(a);y=112*Math.sin(a)+38*Math.sin(tau*u)
   z=Math.sin(a)-.45*Math.cos(u*tau)
   if(j<14){
    const facet=(a+tau/16)%(tau/8)-tau/16
    const h=(33+u*125)/Math.cos(facet)
    x=h*Math.cos(a)*1.32;y=h*Math.sin(a)*.94+112;z=1+Math.cos(a)
   }
   const q=x;x=.91*x+.42*y;y=.91*y-.42*q
  }else if(index===4){
   const n=j%4,h=Math.floor(j/4)/16
   const r=(h<.48?55:14)
   x=(n-1.5)*133+r*Math.cos(a);y=(h-.56)*291+Math.sin(a)*r*.39+Math.cos(n*tau/3)*40-x*.26;z=Math.sin(a)
  }else{
   const p=(u-.5)*2,r=205+28*p
   const wave=Math.sin(5*a+2*p)+Math.sin(3*a-p*2)*.7+Math.sin(a*12+p)*.35
   x=r*Math.cos(a)*(index===0?1:1.28)
   y=r*Math.sin(a)*(index===0?.35:.48)+p*65+wave*(index===0?48:26)+x*(index===0?-.08:-.22)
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
 let active=-1,pending,stopEngine,frame,closed=false,showing=false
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
 function leaveEngine(){
  if(!stopEngine)return
  const stop=stopEngine
  stopEngine=null
  try{stop()}finally{
   picker.classList.remove('rc-immersive')
   close.textContent=closeLabel
   restore(active)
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
    const audio=await import('./demo-host.js?v=4c69757a00a22a')
    if(signal.aborted)return
    showing=true
    await audio.openDemo()
   }else if(kind==='engine'){
    const {mountEngine}=await import('./demo-engine.js?v=4c69757a00a22a')
    if(signal.aborted)return
    showing=true
    const wrap=document.createElement('div')
    wrap.className='rc-engine'
    picker.append(wrap)
    picker.classList.add('rc-immersive')
    close.textContent=t('← Demo','← Demos')
    let cleanup
    stopEngine=()=>{try{cleanup?.()}finally{wrap.remove()}}
    cleanup=mountEngine(wrap,it)
    close.focus()
    reset()
    return
   }else{
    const [{showcaseProject},{openReview},{demoGuide}]=await Promise.all([import('./demo-media.js?v=4c69757a00a22a'),import('./review.js?v=4c69757a00a22a'),import('./demo-guide.js?v=4c69757a00a22a')])
    if(signal.aborted)return
    const project=await showcaseProject(kind,it,signal)
    if(signal.aborted)return
    showing=true
    await new Promise((ok,fail)=>{
     if(!openReview(project,null,ok,{section:project.files[0].kind,demo:true,onDemoMedia:demoGuide(project)}))fail(Error())
    })
   }
   if(!signal.aborted){reset();restore(i)}
  }catch(e){
   if(signal.aborted)return
   leaveEngine()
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
  leaveEngine()
  cancelAnimationFrame(frame)
  art.clear()
  picker.close();picker.remove()
  const target=previous?.isConnected?previous:document.querySelector('#avvio [data-az=demo]')
  target?.focus({preventScroll:true})
  window.dispatchEvent(new Event('studio-demo-closed'))
  finish()
 }
 close.onclick=()=>stopEngine?leaveEngine():dismiss()
 picker.oncancel=e=>{e.preventDefault();close.onclick()}
 picker.onclose=dismiss
 document.body.append(picker)
 select(0)
 picker.showModal()
 return done
}
