// Public browser samples. Keep one synthetic sample in memory for quick reopen.
// No folder access, external URLs, permissions or installed module required.
const {sin,cos,PI,sqrt,pow}=Math,turn=PI*2
function seed(n){
 return ()=>((n=(Math.imul(n,1664525)+1013904223)>>>0)/4294967296)
}
function canvas(width,height){
 const c=document.createElement('canvas')
 c.width=width;c.height=height
 return c.getContext('2d',{alpha:false,willReadFrequently:true})
}
function row(kind,path,blob){
 const file=new File([blob],path.split('/').pop(),{type:blob.type})
 return {kind,path,file,size:file.size,modified:file.lastModified}
}
function check(signal){
 if(signal?.aborted)throw new DOMException('Demo cancelled','AbortError')
}
// Bound native calls too. A stalled video encoder must not trap the picker.
function wait(promise,signal,ms=3000){
 return new Promise((resolve,reject)=>{
  const done=(fn,value)=>{
   clearTimeout(timer)
   signal?.removeEventListener('abort',cancel)
   fn(value)
  }
  const cancel=()=>done(reject,new DOMException('Demo cancelled','AbortError'))
  const timer=setTimeout(()=>done(reject,Error('Demo timed out')),ms)
  promise.then(v=>done(resolve,v),e=>done(reject,e))
  if(signal?.aborted)cancel()
  else signal?.addEventListener('abort',cancel,{once:true})
 })
}
async function breathe(signal){
 if(globalThis.scheduler?.postTask)await scheduler.postTask(()=>{})
 else await new Promise(resolve=>setTimeout(resolve,0))
 check(signal)
}
const encode=(ctx,type,quality,signal)=>wait(new Promise((resolve,reject)=>{
 ctx.canvas.toBlob(blob=>blob?resolve(blob):reject(Error(type)),type,quality)
}),signal)
async function still(ctx,name,signal){
 return row('image','images/'+name+'.jpg',await encode(ctx,'image/jpeg',.95,signal))
}
function glow(ctx,x,y,r,color){
 const g=ctx.createRadialGradient(x,y,0,x,y,r)
 g.addColorStop(0,color);g.addColorStop(.4,color+'55');g.addColorStop(1,color+'00')
 ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r)
}

// A botanical plate. Each vein follows the same swept petal in 3D.
// A fresh deterministic seed keeps every pass and its highlights aligned.
async function bloom(plate,signal){
 const c=canvas(1500,1000),random=seed(721+plate)
 const [count,spread,curve,palette]=[
  [11,.43,.58,['#ff5e20','#ffac40','#fff0af']],
  [7,.59,-.3,['#296cce','#39d9fa','#d3ffff']],
  [19,.28,1.08,['#f11f61','#ff844a','#fff7cd']]
 ][plate]
 c.translate(750,500)
 glow(c,0,0,725,['#3b1105','#021f32','#360421'][plate])
 c.globalCompositeOperation='lighter'
 for(let i=0;i<4400;i++){
  const a=turn*random(),r=700*sqrt(random()),s=pow(random(),5)*1.6+.5
  c.globalAlpha=.15+.45*random()
  c.fillStyle=palette[i%3];c.fillRect(1.3*r*cos(a),r*sin(a),s,s)
 }
 const profile=Array.from({length:121},(_,i)=>{
  const v=i/120
  if(plate===1)return 1-Math.abs(2*v-1)
  return pow(sin(PI*v),plate===0?.73:.51)*(plate===2?.37+v:1)
 })
 // A few points on the rim catch the same key light, with a bright core
 // and two short diffraction streaks. Keep the rest of the edges sharp.
 function glint(x,y,strength){
  c.save()
  c.translate(x,y)
  c.rotate(-.27)
  c.globalAlpha=strength
  glow(c,0,0,42,palette[0])
  glow(c,0,0,8,palette[2])
  c.scale(1,.057)
  glow(c,0,0,37,palette[2])
  c.scale(.043,12)
  glow(c,0,0,34,palette[2])
  c.restore()
 }
 let last=performance.now()
 // Outer sepals, petals and a shorter inner whorl.
 for(let layer=0;layer<3;layer++){
  for(let k=0;k<count;k++){
   if(performance.now()-last>12){
    // Flush deferred paths in chunks to keep JPEG export interruptible.
    c.getImageData(0,0,1,1)
    await breathe(signal)
    last=performance.now()
   }
   const angle=turn*(k/count+.44*layer/count)+.48
   const length=[482,435,270][layer]*(1-.095*random())
   const twist=curve+(plate===1?.05:.25)*(random()-.5)
   const offset=profile.map((_,i)=>42*sin(4*i/120+angle))
   for(let vein=0;vein<=40;vein++){
    const u=vein/20-1,edge=Math.abs(u),rim=edge===1
    const light=pow(.5+.5*cos(u*5+angle*2),3)
    const color=palette[rim||vein===20?2:light>.65?1:0]
    c.fillStyle=c.strokeStyle=color
    c.lineWidth=rim?1.65:.9
    c.beginPath()
    for(let i=0;i<=120;i++){
     const v=i/120,b=profile[i]
     const a=angle+v*twist+spread*b*u+(plate===2?.08*sin(7*v)*u*b:0)
     const r=31+v*length*(1-.09*u*u*b)
     const z=b*((plate===1?138*edge:70*u*u)+offset[i])+layer*v*38
     const zoom=1/(1-z/1800)
     const x=zoom*r*cos(a),y=zoom*(r*sin(a)*.83-z*.32)
     c.lineTo(x,y)
     if(vein===0&&layer===1&&i===92&&k%3===0)glint(x,y,.91)
     if(vein===40&&i===120&&layer===0)glint(x,y,.24+.19*sin(3*angle))
     if(random()<.18){
      const size=(rim?2:1)+random()*1.25
      c.globalAlpha=(.08+light*.55+.3*edge)*(layer===0?.37:1)
      c.fillRect(x-1,y-1,size,size)
      if(random()<.011){glow(c,x,y,17,color);c.fillStyle=color}
     }
    }
    c.globalAlpha=(rim?.58:.063+light*.175)*(layer===0?.57:1)
    c.stroke()
   }
  }
 }
 // Curved stamens and a spiral of seeds crest above the glowing petals.
 for(let i=0;i<count*3;i++){
  const a=turn*i/(count*3),r=72+127*random()
  const x=r*cos(a),y=.78*r*sin(a)-22
  c.strokeStyle=palette[1]
  c.globalAlpha=.46
  c.beginPath();c.moveTo(0,0)
  c.quadraticCurveTo(.59*x-curve*.49*y,.47*y+curve*.42*x,x,y);c.stroke()
  glow(c,x,y,24,palette[1])
  c.globalAlpha=.95;c.fillStyle=palette[2]
  c.beginPath();c.arc(x,y,1+2*random(),0,turn);c.fill()
 }
 c.globalCompositeOperation='source-over'
 c.globalAlpha=.84
 glow(c,0,-6,121,'#080709')
 for(let i=0;i<610;i++){
  const a=i*2.39996323,r=2.84*sqrt(i),z=sqrt(1-i/610)
  const x=r*cos(a),y=r*sin(a)*.82-z*17
  c.globalAlpha=.38+.62*z
  c.fillStyle=palette[i%3];c.beginPath();c.arc(x,y,.6+1.6*z,0,turn);c.fill()
 }
 // Project out-of-focus pollen in front of the flower.
 c.globalCompositeOperation='lighter'
 for(let i=0;i<280;i++){
  const a=turn*random(),r=360+374*random(),d=random()**5
  const x=1.2*r*cos(a),y=.86*r*sin(a)
  c.globalAlpha=(.15+.6*random())*(1-.75*d)
  glow(c,x,y,4+34*d,palette[i%3])
 }
 return c
}

// Tilt, depth and two travelling waves are periodic over one revolution.
// The last frame precedes the first by exactly one sample.
function tidePainter(c){
 const shade=c.createLinearGradient(170,0,790,0)
 shade.addColorStop(0,'#ff630d');shade.addColorStop(.34,'#f9b34d')
 shade.addColorStop(.54,'#fcfbdc');shade.addColorStop(.81,'#58cddb');shade.addColorStop(1,'#3563dd')
 c.fillStyle=shade;c.fillRect(0,0,960,1)
 const colors=c.getImageData(0,0,960,1).data
 c.fillStyle='#030509';c.fillRect(0,0,960,600)
 c.globalCompositeOperation='lighter'
 glow(c,315,285,345,'#1c0903');glow(c,648,327,362,'#03162b')
 const random=seed(701)
 for(let i=0;i<900;i++){
  const a=turn*random(),r=55+440*random()
  c.globalAlpha=.08+.46*random()
  c.fillStyle=i%2?'#ffcd97':'#abecfe'
  c.fillRect(480+1.32*r*cos(a),300+r*sin(a),1.4,1.4)
 }
 const frame=c.getImageData(0,0,960,600),pixels=frame.data,base=pixels.slice()
 // Additive linear splats keep fractional movement smooth and avoid a
 // separate canvas draw call for every point of the wave.
 const add=(offset,color,k)=>{
  pixels[offset]+=colors[color]*k
  pixels[offset+1]+=colors[color+1]*k
  pixels[offset+2]+=colors[color+2]*k
 }
 const splat=(x,y,k)=>{
  if(x<0||x>=959||y<0||y>=599)return
  const w=x-(x|0),h=y-(y|0),color=(x|0)*4,offset=(y|0)*3840+color
  add(offset,color,(1-w)*(1-h)*k);add(offset+4,color,w*(1-h)*k)
  add(offset+3840,color,(1-w)*h*k);add(offset+3844,color,w*h*k)
 }
 const angles=Array.from({length:241},(_,i)=>turn*i/240)
 const sines=angles.map(sin),cosines=angles.map(cos)
 const spray=Array.from({length:2048},()=>({
  a:turn*random(),u:random()-.5,h:random()**3,phase:turn*random()
 }))
 const haze=canvas(160,100)
 haze.imageSmoothingQuality='medium'
 return time=>{
  const t=time*turn
  pixels.set(base)
  for(let j=0;j<49;j++){
   const u=j/48-.5,edge=Math.abs(2*u)**8
   let lastX,lastY
   for(let i=0;i<=240;i++){
    const a=angles[i]
    const phase=cos(3*a-t+1.7*u),swell=sin(2*a+t+u*2.1)
    const r=265+38*phase+98*u
    const z=r*sines[i]
    const scale=1/(1-z/1370)
    const x=480+scale*1.14*r*cosines[i]
    const y=257+scale*(z*.2+85*swell+43*phase+u*66)
    const q=.5+.5*cos(4*a-2*t+u*5),shine=(q*q*q)**2
    const light=(.41+1.55*shine+.62*edge)*(1+z/520)
    splat(x,y,light)
    splat(x+.86,y+.55,light*.55)
    if(i>0){
     const n=Math.ceil(Math.max(Math.abs(x-lastX),Math.abs(y-lastY)))
     const strength=light*(j%12===0?.5:.125)
     for(let q=1;q<n;q++)splat(lastX+(x-lastX)*q/n,lastY+(y-lastY)*q/n,strength)
    }
    lastX=x;lastY=y
   }
  }
  // Spray travels with the two crests. Its orbital phase is tied to
  // the loop, so individual grains never respawn at the edit.
  for(const p of spray){
   const a=p.a+.21*sin(p.phase+t),u=p.u,h=p.h,phase=cos(3*a-t+1.7*u)
   const r=265+38*phase+98*u+h*80
   const z=r*sin(a),scale=1/(1-z/1370)
   const x=480+scale*1.14*r*cos(a)
   const y=257+scale*(z*.2+85*sin(2*a+t+u*2.1)+43*phase+u*66-94*h)
   const light=(.5+.5*cos(p.phase+2*t))*(.33+.82*h)*(1+z/550)
   splat(x,y,light)
   if(h>.77){
    splat(x+1.1,y+.3,light)
    splat(x+.6,y+1.15,light)
   }
  }
  c.putImageData(frame,0,0)
  // Low-resolution light scatter follows the actual projected emitters.
  haze.drawImage(c.canvas,0,0,160,100)
  c.globalAlpha=.78
  c.drawImage(haze.canvas,0,0,960,600)
  haze.filter='blur(2.5px)'
  haze.drawImage(haze.canvas,0,0)
  haze.filter='none'
  c.globalAlpha=.55
  c.drawImage(haze.canvas,0,0,960,600)
  return c
 }
}

// One video track, no sound, no recorder or realtime capture. Each cluster
// starts on a key frame and has a seek entry relative to the Segment payload.
function webm(chunks,fps,width,height){
 const b=(...ns)=>Uint8Array.of(...ns)
 const number=n=>n<=255?b(n):n<=65535?b(n>>8,n):n<=0xffffff?b(n>>>16,n>>>8,n):b(n>>>24,n>>>16,n>>>8,n)
 const tag=(id,...parts)=>{
  const raw=new Blob(parts),n=raw.size
  if(n>=0x0fffffff)throw Error('WebM size')
  return new Blob([number(id),number(0x10000000+n),raw])
 }
 const header=tag(0x1a45dfa3,tag(0x4286,b(1)),tag(0x42f7,b(1)),tag(0x42f2,b(4)),tag(0x42f3,b(8)),
  tag(0x4282,'webm'),tag(0x4287,b(2)),tag(0x4285,b(2)))
 const duration=new DataView(new ArrayBuffer(8))
 duration.setFloat64(0,chunks.length*1000/fps)
 const info=tag(0x1549a966,tag(0x2ad7b1,number(1000000)),tag(0x4d80,'Roccia'),tag(0x5741,'Roccia'),tag(0x4489,duration))
 const video=tag(0xe0,tag(0xb0,number(width)),tag(0xba,number(height)))
 const tracks=tag(0x1654ae6b,tag(0xae,tag(0xd7,b(1)),tag(0x73c5,b(1)),tag(0x83,b(1)),
  tag(0x86,'V_VP8'),tag(0x23e383,number(Math.round(1e9/fps))),video))
 const clusters=[],cues=[]
 let offset=info.size+tracks.size
 for(let i=0;i<chunks.length;){
  const t=chunks[i].time,blocks=[]
  cues.push(tag(0xbb,tag(0xb3,number(t)),tag(0xb7,tag(0xf7,b(1)),tag(0xf1,number(offset)))))
  do{
   const {time,key,bytes}=chunks[i++],dt=time-t
   blocks.push(tag(0xa3,b(0x81,dt>>8,dt,key?128:0),bytes))
  }while(i<chunks.length&&!chunks[i].key)
  const cluster=tag(0x1f43b675,tag(0xe7,number(t)),...blocks)
  offset+=cluster.size
  clusters.push(cluster)
 }
 return new Blob([header,tag(0x18538067,info,tracks,...clusters,tag(0x1c53bb6b,...cues))],{type:'video/webm'})
}
async function clip(ctx,draw,signal){
 const fps=24,n=72,width=960,height=600,chunks=[]
 if(!globalThis.VideoEncoder||!globalThis.VideoFrame)return
 const config={codec:'vp8',width,height,framerate:fps,bitrate:3800000,latencyMode:'realtime'}
 if(!(await wait(VideoEncoder.isConfigSupported(config),signal,1000)).supported)return
 let fault
 const encoder=new VideoEncoder({error:e=>{fault=e},output(chunk){
  const bytes=new Uint8Array(chunk.byteLength)
  chunk.copyTo(bytes)
  chunks.push({time:Math.round(chunk.timestamp/1000),key:chunk.type==='key',bytes})
 }})
 try{
  encoder.configure(config)
  for(let i=0;i<n;i++){
   draw(i/n)
   const frame=new VideoFrame(ctx.canvas,{timestamp:Math.round(i*1e6/fps)})
   try{encoder.encode(frame,{keyFrame:i%fps===0})}finally{frame.close()}
   if(encoder.encodeQueueSize>8)await wait(encoder.flush(),signal)
   else if(i%2===1)await breathe(signal)
   if(fault)throw fault
  }
  await wait(encoder.flush(),signal)
  if(!fault&&chunks.length===n&&chunks[0].key)return webm(chunks,fps,width,height)
 }finally{if(encoder.state!=='closed')encoder.close()}
}

// Lossy WebP embeds a VP8 key frame. If WebCodecs cannot encode the movie,
// reuse the browser's image encoder for a seekable three-second WebM.
async function keyframeClip(ctx,draw,signal){
 const chunks=[],fps=12,width=640,height=400,preview=canvas(width,height)
 // Keep stills full-size. Encode only two smaller snapshots at once.
 function snapshot(i){
  draw(i/(fps*3))
  preview.drawImage(ctx.canvas,0,0,width,height)
  return encode(preview,'image/webp',.81,signal)
 }
 let pair
 for(let i=0;i<fps*3;i++){
  check(signal)
  if(i%2===0)pair=await Promise.all([snapshot(i),snapshot(i+1)])
  const blob=pair[i%2]
  if(blob.type!=='image/webp')return
  const data=new DataView(await blob.arrayBuffer())
  if(data.byteLength<30||data.getUint32(0)!==0x52494646||data.getUint32(8)!==0x57454250)return
  let start=12
  while(start+8<=data.byteLength){
   const size=data.getUint32(start+4,true)
   if(start+8+size>data.byteLength)return
   if(data.getUint32(start)===0x56503820){
    if(size<10||data.getUint8(start+8)&1)return
    chunks.push({time:Math.round(1000*i/fps),key:true,bytes:new Uint8Array(data.buffer,start+8,size)})
    break
   }
   start+=8+size+(size&1)
  }
  if(chunks.length!==i+1)return
 }
 return webm(chunks,fps,width,height)
}

// A small, genuine coloured PLY, sampled directly from surfaces.
// Coordinates in mm. Three labels persist when the viewer decimates the file.
function prism(){
 const count=48000,random=seed(417),data=new DataView(new ArrayBuffer(count*16))
 const header=['ply','format binary_little_endian 1.0','element vertex '+count,
  'property float x','property float y','property float z','property uchar red',
  'property uchar green','property uchar blue','property uchar part_id','end_header',''].join('\n')
 function point(i,x,y,z,part,rgb){
  const u=.82*x+.572*z,v=.82*z-.572*x,h=.81*y-.586*v
  const p=i*16
  data.setFloat32(p,.946*u+.324*h,true)
  data.setFloat32(p+4,.946*h-.324*u,true)
  data.setFloat32(p+8,.81*v+.586*y,true)
  rgb.forEach((v,j)=>data.setUint8(p+12+j,Math.min(255,Math.round(v))))
  data.setUint8(p+15,part)
 }
 const soft=x=>Math.sign(x)*pow(Math.abs(x),.48)
 const gold=x=>[255*x,184*x+47*x*x,75*x+113*x*x]
 for(let i=0;i<count;i++){
  const p=random(),a=turn*random(),b=turn*random()
  if(p<.56){
   const radius=9.9+1.01*soft(cos(b))
   const z=(1.34+.85*pow(Math.max(sin(a),0),6))*soft(sin(b))
   const shine=.32+.67*pow(.5+.5*cos(4*a+2*b),2)+.32*pow(.5+.5*cos(9*b),7)
   point(i,radius*cos(a),radius*sin(a),z,1,gold(shine))
  }else if(p<.75){
   if(p<.67){
    const r=3.98+.54*cos(b)
    point(i,r*cos(a),11.27+.79*sin(b),r*sin(a),2,gold(.68+.39*cos(3*b+2*a)))
   }else{
    const n=turn*Math.floor(random()*6)/6
    const r=4.24+.42*cos(a)
    point(i,r*cos(n)-.42*sin(a)*sin(n),10.63+2.6*random(),r*sin(n)+.42*sin(a)*cos(n),2,gold(.91+.26*cos(a)))
   }
  }else{
   // Pavilion, stepped crown and table of a twelve-sided emerald.
   const k=Math.floor(12*random()),angle=k*turn/12,u=random(),v=random()
   const [r,h,light]=p<.82?[4.46*u,10.05+1.9*u,.3]:
    p<.94?[4.46-1.53*u,11.95+1.7*u,.69]:[2.93*sqrt(u),13.65,.53]
   const x=r*((1-v)*cos(angle)+v*cos(angle+turn/12))
   const z=r*((1-v)*sin(angle)+v*sin(angle+turn/12))
   const tint=light*(.4+1.15*(.5+.5*cos(5*angle+(v>u?1.9:0))))
   point(i,x,h,z,3,[22*tint+99*tint**5,307*tint,225*tint])
  }
 }
 return row('model','assets/Prisma.ply',new Blob([header,data],{type:'application/octet-stream'}))
}
let latest
export async function demoProject(kind,it,signal){
 check(signal)
 if(latest?.kind===kind&&latest.it===it)return structuredClone(latest.project)
 await breathe(signal)
 const files=[]
 let title,live
 if(kind==='image'){
  title=it?'Fioritura':'Bloom'
  const names=it?['Ambra','Ghiaccio','Corallo']:['Amber','Ice','Coral']
  for(let i=0;i<3;i++)files.push(await still(await bloom(i,signal),'0'+(i+1)+' · '+names[i],signal))
 }else if(kind==='model'){
  title=it?'Prisma':'Prism'
  files.push(prism())
 }else if(kind==='video'){
  title=it?'Marea':'Tide'
  const c=canvas(960,600),draw=tidePainter(c),frames=[]
  // Take three frames from the exact sequence being encoded, before compression.
  // The animation never reads the stills.
  const capture=time=>{
   draw(time)
   const second=time*3
   if(Number.isInteger(second)&&!frames[second]){
    const snapshot=canvas(960,600)
    snapshot.drawImage(c.canvas,0,0)
    frames[second]=snapshot
   }
  }
  let movie
  if(document.createElement('video').canPlayType('video/webm; codecs="vp8"')){
   for(const [render,fps] of [[clip,24],[keyframeClip,12]]){
    try{movie=await render(c,capture,signal)}catch{check(signal)}
    if(movie){
     const video=row('video','film/'+title+'.webm',movie)
     live={final:video.path,frames:fps*3,fps}
     files.push(video)
     break
    }
   }
  }
  if(!movie)title+=it?' · Fotogrammi':' · Frames'
  for(let seconds=0;seconds<3;seconds++){
   if(!frames[seconds])capture(seconds/3)
   const frame=seconds*(live?.fps||24)
   const name=title+' · 00m0'+seconds+'s'+(movie?' · '+(it?'Fotogramma ':'Frame ')+String(frame).padStart(3,'0'):'')
   const image=await still(frames[seconds],name,signal)
   files.push({...image,seconds,frame})
  }
 }else throw new RangeError('Demo')
 check(signal)
 const project={id:'demo-'+kind,title,files,links:[]}
 if(live)project.live=live
 // Cache only successful demos. Do not retain picker or review state.
 if(files[0].kind===kind&&typeof structuredClone==='function')latest={kind,it,project:structuredClone(project)}
 return project
}

// Fetch only the presentation assets of the selected example. The synthetic
// samples above also run in environments without an H.264 decoder.
export async function showcaseProject(kind,it,signal){
 if(kind==='image'||(kind==='video'&&!document.createElement('video').canPlayType('video/mp4; codecs="avc1.640028"'))){
  return demoProject(kind,it,signal)
 }
 async function asset(name,kind,path,type){
  const res=await fetch(new URL('../demo/'+name,import.meta.url),{signal})
  if(!res.ok)throw Error('Demo asset')
  const blob=await res.blob()
  check(signal)
  if(!blob.size||blob.type.includes('text/html'))throw Error('Demo asset')
  return row(kind,path,blob.slice(0,blob.size,type))
 }
 if(kind==='video'){
  // Use native range requests for the full-resolution video. No MP4 in JS memory.
  const file={kind:'video',path:'film/La batteria.mp4',size:17067923,modified:0}
  return {id:'demo-drums',title:'La batteria',files:[file],links:[],live:{final:file.path,frames:394,fps:30}}
 }
 if(kind!=='model')throw Error('Demo')
 const files=await Promise.all([
  asset('faglia.rvp','model','assets/Faglia.rvp','application/octet-stream'),
  asset('griffe.webp','image',it?'images/Griffe.webp':'images/Prongs.webp','image/webp')
 ])
 return {id:'demo-faglia',title:'Roccia Karats Faglia',files,links:[]}
}

// A single, read-only collection. The MP4 remains a native range stream.
// A missing example must not make the other chapters inaccessible.
export async function visionProject(it,signal){
 const groups=await Promise.allSettled(['video','model','image'].map(k=>showcaseProject(k,it,signal)))
 check(signal)
 const [film,jewel,flowers]=groups.map(result=>result.value)
 const files=[]
 function add(file,caption,tag,example){
  files.push({...file,caption,tag,example})
 }
 if(film?.id==='demo-drums')add(film.files[0],film.title,'Video','drums')
 else if(film){
  for(const f of film.files)add(f,film.title+(f.seconds!=null?' · '+f.seconds+' s':''),f.kind==='video'?'Video':(it?'Fotogramma':'Frame'),'tide')
 }
 if(jewel){
  add(jewel.files[0],'Faglia',it?'Modello 3D':'3D model','model')
  add(jewel.files[1],it?'Faglia · Griffe':'Faglia · Prongs','Render','render')
 }
 const names=it?['Ambra','Ghiaccio','Corallo']:['Amber','Ice','Coral']
 flowers?.files.forEach((f,i)=>add(f,names[i],it?'Immagine':'Image','flower'+i))
 if(!files.length)throw Error('Vision')
 // Preserve the gallery order when the browser can play stills only.
 files.sort((a,b)=>['video','model','image'].indexOf(a.kind)-['video','model','image'].indexOf(b.kind))
 return {id:'demo-vision',title:'Roccia Vision',files,links:[],live:film?.live}
}
