import {language,t} from './lingua.js'
const it=language==='it'
const choices=[
 ['audio','Audio','Supercastle',t('Ascolta le tracce e prova il mixer.','Listen to individual tracks and try the mixer.'),'#79f8ba'],
 ['video','Video',t('Marea','Tide'),t('Segui una breve sequenza di particelle.','Watch a short particle sequence.'),'#83dafa'],
 ['model',t('Modelli 3D','3D models'),t('Prisma','Prism'),t('Ruota il gioiello e ispeziona le sue parti.','Rotate the ring and inspect its parts.'),'#7aefcd'],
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
  }else if(index===2){
   const r=177+31*Math.cos(u*tau)
   x=r*Math.cos(a);y=r*Math.sin(a)*.64+55*Math.sin(u*tau);z=Math.sin(a)-Math.cos(u*tau)*.55
   if(j<18){
    const b=a%(tau/9)-tau/18,h=(43+u*138)/Math.cos(b)
    x=h*Math.cos(a);y=h*Math.sin(a)*.55-150+u*210;z=1+Math.sin(a)
   }
   const q=x;x=.89*x+.45*y;y=.89*y-.45*q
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

export async function openDemo(){
 const picker=document.createElement('dialog')
 picker.className='rc-picker'
 picker.setAttribute('aria-labelledby','rc-heading')
 picker.innerHTML=`
 <div class="rc-top"><strong>Roccia MCP <i>/</i> Demo</strong><button type="button" class="rc-close">${t('Chiudi','Close')} ×</button></div>
 <div class="rc-deck">
 <div><h1 id="rc-heading">${t('Scegli una demo','Choose a demo')}<i>.</i></h1>
 <div class="rc-options"></div></div>
 <div class="rc-sample"><canvas width="800" height="540" aria-hidden="true"></canvas>
 <div class="rc-id"></div><p></p></div></div>
 <footer><span>${t('Progetti di prova · Nessun accesso alla tua cartella','Sample projects · No access to your folder')}</span>
 <span role="status"></span></footer>`
 const $=s=>picker.querySelector(s),buttons=[]
 let active=-1,busy=false,closed=false,stopEngine
 const select=i=>{
  if(i===active||busy)return
  active=i
  const [,label,title,desc,c]=choices[i]
  picker.style.setProperty('--tone',c)
  for(const [j,b] of buttons.entries())b.classList.toggle('rc-active',j===i)
  $('.rc-id').textContent=label+'  /  '+title
  $('.rc-sample p').textContent=desc
  artwork($('canvas'),i)
 }
 const showPicker=()=>{picker.showModal();buttons[active].focus({preventScroll:true})}
 function reset(){
  busy=false
  picker.removeAttribute('aria-busy')
  $('[role=status]').textContent=''
 }
 async function start(i){
  if(busy||closed)return
  select(i)
  busy=true
  picker.setAttribute('aria-busy','true')
  $('[role=status]').textContent=t('Preparazione…','Preparing…')
  const [kind]=choices[i]
  try{
   if(kind==='audio'){
    const audio=await import('./demo-host.js?v=8cf9e9e43a0620')
    if(closed)return
    picker.close()
    await audio.openDemo()
    if(!closed)showPicker()
   }else if(kind==='engine'){
    const {mountEngine}=await import('./demo-engine.js?v=8cf9e9e43a0620')
    if(closed)return
    const wrap=document.createElement('div')
    wrap.className='rc-engine'
    picker.append(wrap)
    picker.classList.add('rc-immersive')
    $('.rc-close').textContent=t('← Demo','← Demos')
    stopEngine=()=>wrap.remove()
    const cleanup=mountEngine(wrap,it)
    stopEngine=()=>{cleanup();wrap.remove()}
    $('.rc-close').focus()
   }else{
    const [{demoProject},{openReview}]=await Promise.all([import('./demo-media.js?v=8cf9e9e43a0620'),import('./review.js?v=8cf9e9e43a0620')])
    const project=await demoProject(kind,it)
    if(closed)return
    await new Promise((ok,fail)=>{
     if(!openReview(project,null,ok,{section:project.files[0].kind,demo:true}))fail(Error())
    })
   }
   reset()
  }catch(e){
   if(closed)return
   if(stopEngine)back()
   if(!picker.open)showPicker()
   reset()
   $('[role=status]').textContent=t('Demo non disponibile. Riprova.','Demo unavailable. Try again.')
  }
 }
 for(const [i,[kind,label,title,desc]] of choices.entries()){
  const b=document.createElement('button')
  b.type='button'
  b.dataset.sample=kind
  b.innerHTML=`<small>0${i+1}</small><b>${label}</b><span>${title}</span><em>↗</em>`
  b.title=desc
  b.onfocus=b.onpointerenter=()=>select(i)
  b.onclick=()=>start(i)
  buttons.push(b);$('.rc-options').append(b)
 }
 const previous=document.activeElement
 let finish
 const done=new Promise(resolve=>{finish=resolve})
 function back(){
  if(stopEngine){
   stopEngine();stopEngine=null
   picker.classList.remove('rc-immersive')
   $('.rc-close').textContent=t('Chiudi ×','Close ×')
   buttons[active].focus()
   return
  }
  closed=true;picker.close();picker.remove()
  previous?.focus({preventScroll:true})
  window.dispatchEvent(new Event('studio-demo-closed'))
  finish()
 }
 $('.rc-close').onclick=back
 picker.oncancel=e=>{e.preventDefault();back()}
 document.body.append(picker)
 select(0);showPicker()
 return done
}
