// Laboratory exports are numerical samples only. Never load a URL, a script,
// a formula or a private engine to draw the preview.
function requireLab(condition){
 if(!condition)throw new TypeError('Invalid roccia.lab/1')
}
function fields(value,names){
 requireLab(value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k)))
}
function label(value,unit=false){
 requireLab(typeof value==='string'&&value.length<=(unit?16:96)&&
  (unit||value.trim())&&!/[<>\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(value))
 return value.trim()
}
export function parseLab(data){
 fields(data,['schema','title','series'])
 requireLab(data.schema==='roccia.lab/1'&&Array.isArray(data.series)&&data.series.length>=1&&data.series.length<=16)
 return {schema:data.schema,title:label(data.title),series:Array.from(data.series,s=>{
  fields(s,['name','xUnit','yUnit','points'])
  requireLab(Array.isArray(s.points)&&s.points.length>=2&&s.points.length<=2048)
  const points=Array.from(s.points,p=>{
   requireLab(Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1]))
   return [p[0],p[1]]
  })
  return {name:label(s.name),xUnit:label(s.xUnit,true),yUnit:label(s.yUnit,true),points}
 })}
}

// Keep the full finite floating-point domain plottable, including opposing
// extremes whose difference overflows and zero-width constant signals.
function axis(values){
 const min=Math.min(...values),max=Math.max(...values),span=max-min
 const fraction=min===max?()=>0.5:Number.isFinite(span)?v=>(v-min)/span:
  v=>(v/2-min/2)/(max/2-min/2)
 return {min,max,fraction}
}
function html(tag,css,text){
 const node=document.createElement(tag)
 node.style.cssText=css
 if(text!=null)node.textContent=text
 return node
}
function svg(tag,attrs){
 const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
 for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value)
 return node
}

export function labView(data,it,onSample,{scrub=false,initialIndex=0}={}){
 const lab=parseLab(data)
 const mono='font:500 12px/1.5 var(--mono,monospace);'
 const cream='#fff2bf',orange='#ff761d'
 const node=html('div','width:100%;height:100%;min-width:0;min-height:0;display:grid;grid-template-rows:auto minmax(150px,1fr) auto;overflow:auto;gap:14px;padding:clamp(12px,2vw,32px);background:#0b0a09;color:'+cream+';'+mono)
 const bar=html('div','display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between')
 const heading=html('div','min-width:0;overflow-wrap:anywhere;font:400 clamp(22px,2.4vw,36px)/1.15 var(--title,sans-serif);text-transform:uppercase',lab.title)
 const select=html('select',mono+'min-width:0;max-width:100%;padding:0 10px;min-height:38px;color:'+cream+';background:#12100e;border:1px solid #49433c;letter-spacing:.03em;text-transform:none')
 select.setAttribute('aria-label',it?'Serie':'Series')
 for(const s of lab.series)select.append(new Option(s.name))
 select.selectedIndex=0
 bar.append(heading,select)
 const plot=svg('svg',{width:'100%',height:'100%',role:'img'})
 plot.style.cssText='display:block;width:100%;height:100%;min-width:0;cursor:crosshair;touch-action:pan-y'
 if(scrub)plot.style.touchAction='none'
 const footer=html('div','display:grid;gap:8px')
 const values=html('div','display:flex;gap:8px 18px;flex-wrap:wrap;align-items:baseline')
 const count=html('span','margin-right:auto;white-space:nowrap;color:#c7beb2')
 const xText=html('span','overflow-wrap:anywhere')
 const yText=html('span','overflow-wrap:anywhere;color:'+orange)
 values.append(count,xText,yText)
 const slider=html('input','appearance:auto;width:100%;height:26px;margin:0;padding:0;cursor:pointer;accent-color:'+orange)
 slider.type='range';slider.min='0';slider.step='1'
 slider.setAttribute('aria-label',it?'Campione':'Sample')
 footer.append(values,slider)
 node.append(bar,plot,footer)

 const locale=it?'it-IT':'en-US'
 const normal=new Intl.NumberFormat(locale,{maximumSignificantDigits:6})
 const scientific=new Intl.NumberFormat(locale,{notation:'scientific',maximumSignificantDigits:4})
 function format(n){
  return (Math.abs(n)>=1e6||(n!==0&&Math.abs(n)<0.0001)?scientific:normal).format(n)
 }
 const events=new AbortController(),options={signal:events.signal}
 let series,positions=[],index=initialIndex
 const marker=svg('circle',{r:5,fill:orange,stroke:'#140d08','stroke-width':2})
 const guide=svg('path',{stroke:cream,'stroke-opacity':0.65,'stroke-dasharray':'4 4',fill:'none'})
 function sample(i){
  index=i
  const [x,y]=series.points[i]
  onSample?.({name:series.name,index:i,x,y,xUnit:series.xUnit,yUnit:series.yUnit})
  count.textContent=(it?'Campione ':'Sample ')+(i+1)+' / '+series.points.length
  xText.textContent=('X  '+format(x)+' '+series.xUnit).trim()
  yText.textContent=('Y  '+format(y)+' '+series.yUnit).trim()
  slider.value=String(i)
  slider.setAttribute('aria-valuetext',[count,xText,yText].map(n=>n.textContent).join(' · '))
  if(!positions.length)return
  const [px,py]=positions[i]
  guide.setAttribute('d','M'+px+' 14V'+py+'H82')
  marker.setAttribute('cx',px);marker.setAttribute('cy',py)
 }
 function layout(){
  if(events.signal.aborted)return
  const w=plot.clientWidth,h=plot.clientHeight
  positions=[]
  if(w<140||h<80)return
  const x=axis(series.points.map(p=>p[0])),y=axis(series.points.map(p=>p[1]))
  const left=82,top=14,right=w-12,bottom=h-28
  const dx=right-left,dy=bottom-top
  plot.replaceChildren()
  function tick(px,py,value,anchor){
   const text=svg('text',{x:px,y:py,fill:'#b7afa4','text-anchor':anchor,'font-size':11})
   text.textContent=format(value)
   plot.append(text)
  }
  for(let i=0;i<=4;i++){
   const px=left+i*dx/4,py=top+i*dy/4
   plot.append(svg('path',{d:'M'+px+' '+top+'V'+bottom+'M'+left+' '+py+'H'+right,stroke:'#3a342d'}))
  }
  tick(left-9,y.min===y.max?top+dy/2+4:top+4,y.max,'end')
  if(y.min!==y.max)tick(left-9,bottom+4,y.min,'end')
  if(x.min===x.max)tick(left+dx/2,bottom+20,x.min,'middle')
  else{
   tick(left,bottom+20,x.min,'start')
   if(dx>138)tick(right,bottom+20,x.max,'end')
  }
  positions=series.points.map(([a,b])=>[left+x.fraction(a)*dx,bottom-y.fraction(b)*dy])
  plot.append(svg('polyline',{points:positions.join(' '),fill:'none',stroke:orange,'stroke-width':2,
   'stroke-linecap':'round','stroke-linejoin':'round'}),guide,marker)
  sample(index)
 }
 function choose(){
  series=lab.series[select.selectedIndex]
  slider.max=String(series.points.length-1)
  plot.setAttribute('aria-label',[lab.title,series.name,'X '+series.xUnit,'Y '+series.yUnit].join(' · '))
  positions=[]
  sample(scrub?Math.min(index,series.points.length-1):series.points.length-1)
  layout()
 }
 function nearest(event){
  if(!positions.length)return
  const rect=plot.getBoundingClientRect()
  const x=event.clientX-rect.left,y=event.clientY-rect.top
  // The R4 scrubber follows the crank angle. Ordinary lab files can loop
  // back over the same X, so track their closest sample on both axes.
  let best=Infinity,at=0
  for(let i=0;i<positions.length;i++){
   const d=(positions[i][0]-x)**2+(scrub?0:(positions[i][1]-y)**2)
   if(d<best){best=d;at=i}
  }
  if(at!==index)sample(at)
 }
 select.addEventListener('change',choose,options)
 slider.addEventListener('input',()=>sample(slider.valueAsNumber),options)
 plot.addEventListener('pointermove',event=>{
  if(!scrub||plot.hasPointerCapture(event.pointerId))nearest(event)
 },options)
 plot.addEventListener('pointerdown',event=>{
  if(!event.isPrimary||event.button!==0)return
  if(scrub)plot.setPointerCapture(event.pointerId)
  nearest(event)
 },options)
 const observer=new ResizeObserver(layout)
 observer.observe(plot)
 choose()
 return {node,release(){events.abort();observer.disconnect()}}
}
