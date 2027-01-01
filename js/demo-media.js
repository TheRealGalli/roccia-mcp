// Public browser samples. Files exist only for the life of this review.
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
const still=(ctx,name)=>new Promise((resolve,reject)=>{
 ctx.canvas.toBlob(blob=>blob?resolve(row('image','images/'+name+'.jpg',blob)):reject(Error('JPEG')),'image/jpeg',.95)
})
function glow(ctx,x,y,r,color){
 const g=ctx.createRadialGradient(x,y,0,x,y,r)
 g.addColorStop(0,color);g.addColorStop(.4,color+'55');g.addColorStop(1,color+'00')
 ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r)
}

// A botanical plate. Each vein follows the same swept petal in 3D.
// A fresh deterministic seed keeps every pass and its highlights aligned.
function bloom(plate){
 const c=canvas(1500,1000),random=seed(721+plate)
 const [count,spread,curve,palette]=[
  [11,.43,.58,['#ff5e20','#ffac40','#fff0af']],
  [7,.71,-.39,['#2dc8be','#6abfff','#c8ffff']],
  [19,.28,.86,['#fb4671','#ffa284','#fff7cd']]
 ][plate]
 c.translate(750,500)
 glow(c,0,0,690,['#25110b','#031921','#240e19'][plate])
 c.globalCompositeOperation='lighter'
 for(let i=0;i<7000;i++){
  const a=turn*random(),r=700*sqrt(random()),s=pow(random(),5)*1.6+.5
  c.globalAlpha=.15+.45*random()
  c.fillStyle=palette[i%3];c.fillRect(1.3*r*cos(a),r*sin(a),s,s)
 }
 // Outer sepals, petals and a shorter inner whorl.
 for(let layer=0;layer<3;layer++){
  for(let k=0;k<count;k++){
   const angle=turn*(k/count+.44*layer/count)+.48
   const length=[482,435,270][layer]*(1-.095*random())
   const twist=curve+.25*(random()-.5)
   for(let vein=0;vein<=48;vein++){
    const u=vein/24-1,edge=Math.abs(u),rim=edge===1
    const light=pow(.5+.5*cos(u*5+angle*2),3)
    const color=palette[rim?2:light>.65?1:0]
    c.fillStyle=c.strokeStyle=color
    c.lineWidth=rim?1.5:.85
    c.beginPath()
    for(let i=0;i<=120;i++){
     const v=i/120,b=pow(sin(PI*v),plate===1?.4:.73)
     const a=angle+v*twist+spread*b*u
     const r=31+v*length*(1-.09*u*u)
     const z=b*(70*u*u+42*sin(4*v+angle))+layer*v*38
     const zoom=1/(1-z/1800)
     const x=zoom*r*cos(a),y=zoom*(r*sin(a)*.83-z*.32)
     c.lineTo(x,y)
     if(random()<.18){
      const size=(rim?2:1)+random()*1.25
      c.globalAlpha=(.08+light*.55+.3*edge)*(layer===0?.37:1)
      c.fillRect(x-1,y-1,size,size)
      if(random()<.015)glow(c,x,y,18,color)
      c.fillStyle=color
     }
    }
    c.globalAlpha=(rim?.47:.044+light*.14)*(layer===0?.3:1)
    c.stroke()
   }
  }
 }
 c.globalAlpha=.55
 glow(c,0,0,130,palette[0])
 for(let i=0;i<1200;i++){
  const a=i*2.39996323,r=2.35*sqrt(i)
  const x=r*cos(a),y=r*sin(a)*.9
  c.globalAlpha=.38+.61*random()
  c.fillStyle=palette[i%3];c.beginPath();c.arc(x,y,.8+random()*1.3,0,turn);c.fill()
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
 glow(c,370,292,330,'#261104');glow(c,607,310,310,'#041626')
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
 return time=>{
  const t=time*turn
  pixels.set(base)
  for(let j=0;j<52;j++){
   const u=j/51-.5
   let lastX,lastY
   for(let i=0;i<=260;i++){
    const a=turn*i/260
    const phase=3*a-t+1.7*u
    const r=265+36*cos(phase)+92*u
    const z=r*sin(a)
    const scale=1/(1-z/1240)
    const x=480+scale*1.14*r*cos(a)
    const y=300+scale*(z*.25+92*sin(2*a+t+u*2.1)+42*cos(phase)+u*75)
    const shine=pow(.5+.5*cos(6*a-2*t+u*5),6)
    const light=(.52+1.2*shine)*(1+z/730)
    splat(x,y,light)
    splat(x+.86,y+.55,light*.55)
    if(i>0){
     const n=Math.ceil(Math.max(Math.abs(x-lastX),Math.abs(y-lastY)))
     for(let q=1;q<n;q++)splat(lastX+(x-lastX)*q/n,lastY+(y-lastY)*q/n,j%13===0?.34:.068)
    }
    lastX=x;lastY=y
   }
  }
  c.putImageData(frame,0,0)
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
async function clip(ctx,draw){
 const fps=24,n=72,width=960,height=600,chunks=[]
 if(!globalThis.VideoEncoder||!document.createElement('video').canPlayType('video/webm; codecs="vp8"'))return
 const config={codec:'vp8',width,height,framerate:fps,bitrate:3800000,latencyMode:'realtime'}
 if(!(await VideoEncoder.isConfigSupported(config)).supported)return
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
   if(i%3===2)await new Promise(r=>setTimeout(r,0))
   if(fault)throw fault
  }
  await encoder.flush()
  if(!fault&&chunks.length===n&&chunks[0].key)return webm(chunks,fps,width,height)
 }finally{if(encoder.state!=='closed')encoder.close()}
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
export async function demoProject(kind,it){
 const files=[]
 let title
 if(kind==='image'){
  title=it?'Fioritura':'Bloom'
  const names=it?['Ambra','Ghiaccio','Corallo']:['Amber','Ice','Coral']
  for(let i=0;i<3;i++)files.push(await still(bloom(i),'0'+(i+1)+' · '+names[i]))
 }else if(kind==='model'){
  title=it?'Prisma':'Prism'
  files.push(prism())
 }else if(kind==='video'){
  title=it?'Marea':'Tide'
  const c=canvas(960,600),draw=tidePainter(c),movie=await clip(c,draw).catch(()=>null)
  if(movie)files.push(row('video','film/'+title+'.webm',movie))
  else title+=it?' · Fotogrammi':' · Frames'
  for(let i=0;i<3;i++)files.push(await still(draw(i/3),title+' 0'+(i+1)))
 }else throw new RangeError('Demo')
 return {id:'demo-'+kind,title,files,links:[]}
}
