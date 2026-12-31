// Display coordinates are relative to the actual picture, excluding letterboxing.
export function picture(box,width,height){
 const scale=Math.min(box.width/width,box.height/height)
 const w=width*scale,h=height*scale
 return {left:(box.width-w)/2,top:(box.height-h)/2,width:w,height:h}
}
export function region(a,b){
 const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y)
 return {x,y,w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)}
}
const pct=n=>Number((n*100).toFixed(2))+'%'
export function coordinates(area,it){
 if(!area)return ''
 if(area.xyz)return (it?'Punto 3D campionato':'Sampled 3D point')+' · XYZ '+area.xyz.map(n=>Number(n.toPrecision(6))).join(', ')
 const xy='X '+pct(area.x)+' · Y '+pct(area.y)
 return xy+(area.w&&area.h?' · '+pct(area.w)+' × '+pct(area.h):'')
}
export function clock(seconds){
 const ms=Math.round(seconds*1000)
 return [Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+String(ms%1000).padStart(3,'0')
}
export function timing(item,live,shot){
 if(!item)return {}
 const {media,file,fx,info}=item
 const video=!!media?.controls
 const seconds=video?media.currentTime:info?.shots[shot]?.start
 const final=live?.final&&live.final===file.path&&Number.isFinite(live.fps)
 const match=final&&(!Number.isFinite(media?.duration)||Math.abs(media.duration*live.fps-live.frames)<=1)
 const fps=match?live.fps:info?.fps
 const pts=video&&Number.isFinite(item.pts)&&Math.abs(seconds-item.pts)<=(fps?1.1/fps:0.1)?item.pts:undefined
 let frame=Number.isFinite(seconds)&&fps?
  (pts==null?Math.floor(seconds*fps+1e-6):Math.round(pts*fps)):undefined
 if(match&&frame!=null)frame=Math.min(live.frames-1,Math.max(0,frame))
 if(!video&&!info&&fx)frame=fx.frame
 return {seconds,frame,fps,pts}
}

export function technical(item,project,shot,area,it){
 const t=(a,b)=>it?a:b
 const {media,fx,info}=item
 const {seconds,frame,fps,pts}=timing(item,project.live,shot)
 const lines=[]
 if(Number.isFinite(seconds)){
  lines.push(t('Tempo ','Time ')+clock(seconds)+' · '+seconds.toFixed(3)+' s')
  if(pts!=null)lines.push(t('Fotogramma visibile a ','Displayed frame at ')+clock(pts)+' · '+pts.toFixed(6)+' s')
 }
 if(frame!=null&&fps)lines.push(t('Fotogramma ','Frame ')+frame+t(' (da 0) · ',' (zero-based) · ')+fps+' fps'+(media?.controls?t(' di progetto',' project rate'):''))
 if(media){
  const w=media.videoWidth||media.naturalWidth,h=media.videoHeight||media.naturalHeight
  const duration=Number.isFinite(media.duration)?' · '+clock(media.duration):''
  lines.push(w+' × '+h+' px'+duration)
  if(area&&!area.xyz){
   const x=Math.min(w-1,Math.round(area.x*w)),y=Math.min(h-1,Math.round(area.y*h))
   const size=area.w&&area.h?' · '+Math.min(w-x,Math.max(1,Math.round(area.w*w)))+' × '+Math.min(h-y,Math.max(1,Math.round(area.h*h)))+' px':''
   lines.push(coordinates(area,it)+t(' · origine in alto a sinistra',' · origin at top left'))
   lines.push('X '+x+' px · Y '+y+' px'+size)
  }
 }
 if(area?.xyz)lines.push(coordinates(area,it))
 if(info?.shots[shot])lines.push(t('Inquadratura ','Shot ')+(shot+1)+' · '+clock(seconds)+' – '+clock(seconds+info.shots[shot].duration))
 if(fx)lines.push(t('Livelli ','Layers ')+fx.layers+' · '+t('fotogramma effetto ','effect frame ')+fx.frame+' · '+fx.fps+' fps'+(item.ink.hidden?t(' · originale',' · original'):''))
 const links=(project.links||[]).filter(l=>!l.historical)
 for(const link of links.slice(0,8)){
  lines.push((link.revision?t('Audio collegato ','Linked audio '):t('Mappa audio ','Audio map '))+link.project+' · '+link.version+(link.revision?' · '+link.name+' R'+link.revision:''))
 }
 if(links.length>8)lines.push('+'+(links.length-8)+t(' altri collegamenti',' other links'))
 return lines
}

// Only the temporary marking layer handles gestures. Native playback controls,
// 3D navigation and the data on disk remain untouched.
export function markPicture(item,onChange){
 const {media,node}=item
 const layer=document.createElement('div'),mark=document.createElement('i')
 layer.className='rv-mark'
 layer.append(mark);node.append(layer)
 const resize=()=>{
  const r=picture(node.getBoundingClientRect(),media.videoWidth||media.naturalWidth,media.videoHeight||media.naturalHeight)
  for(const key of Object.keys(r))layer.style[key]=r[key]+'px'
 }
 const observer=new ResizeObserver(resize)
 observer.observe(node);resize()
 const point=e=>{
  const r=layer.getBoundingClientRect()
  const clamp=n=>Math.min(1,Math.max(0,n))
  return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}
 }
 let start,id
 function draw(e){
  if(e.pointerId!==id)return
  const area=region(start,point(e))
  if(area.w*layer.clientWidth<4||area.h*layer.clientHeight<4)Object.assign(area,start,{w:0,h:0})
  mark.className=area.w?'box':'point'
  Object.assign(mark.style,{left:pct(area.x),top:pct(area.y),width:pct(area.w),height:pct(area.h)})
  onChange(area)
 }
 layer.onpointerdown=e=>{
  if(e.button!==0||id!=null)return
  id=e.pointerId;layer.setPointerCapture(id);start=point(e);draw(e)
 }
 layer.onpointermove=draw
 layer.onpointerup=e=>{
  if(id===e.pointerId){draw(e);id=null;layer.style.pointerEvents='none'}
 }
 layer.onpointercancel=()=>{id=null;mark.className='';onChange(null)}
 return ()=>{observer.disconnect();layer.remove()}
}
