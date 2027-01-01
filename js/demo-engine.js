import {labView} from './review-lab.js?v=4c69757a00a22a'
// Explanatory inline-four, dimensions in mm. No files, network or engine dependency.
// Four ideal strokes and displacement: NASA Glenn, "Internal Combustion Engine
// – Otto Cycle" and "Bore and Stroke". No combustion or pressure solver.
const rad = Math.PI / 180, bore = 86, r = 43, rod = 146, compression = 11
const swept = Math.PI * bore ** 2 / 4 * (2 * r) / 1000
const deck = rod + r + 30 + 2 * r / (compression - 1)
const order = [0, 540, 180, 360] // crank delay per cylinder for 1,3,4,2
const phases = ['#89dcff', '#fff3be', '#ff7117', '#d2bdff']
const wrap = n => ((n % 720) + 720) % 720
// Flat follower. The 4 mm nose and 16 mm base circle have common
// tangents at ±45° of cam rotation (180° on the crank).
const baseRadius=16,noseRadius=4,noseOffset=(baseRadius-noseRadius)*Math.SQRT2
function lift(angle){
  const mm=noseRadius+noseOffset*Math.cos(angle)-baseRadius
  return mm>1e-10?mm:0
}
function stroke(angle, cylinder) {
  const local = wrap(angle - order[cylinder]), phase = Math.floor(local / 180)
  const pin = r * Math.sin(local * rad), height = r * Math.cos(local * rad)
  const wrist = height + Math.sqrt(rod * rod - pin * pin)
  const drop = rod + r - wrist
  const intake=(local/2-45)*rad,exhaust=(local/2-315)*rad
  return {local, phase, pin, height, wrist, drop, intake, exhaust, tilt: -Math.asin(pin / rod),
    volume: swept * (drop / (2 * r) + 1 / (compression - 1))}
}

// Fixed local geometry, in mm. Each quad stores its normal and a material.
// An open longitudinal cut is modeled separately from the outer casting.
const tau=2*Math.PI, camHeight=deck+59
const steel=0, edge=1, iron=2, copper=3, black=4, enamel=5, accent=6
function parts() {
  const mesh={}
  let faces
  function part(key){mesh[key]=faces=[]}
  function quad(a,b,c,d,mat) {
    const [u,v,w]=b.map((x,i)=>x-a[i]), [p,q,r]=d.map((x,i)=>x-a[i])
    const x=v*r-w*q,y=w*p-u*r,z=u*q-v*p,len=Math.hypot(x,y,z)||1
    faces.push(...a,...b,...c,...d,x/len,y/len,z/len,mat)
  }
  function box(x,y,z,w,h,d,m){
    const l=x-w/2,r=x+w/2,b=y-h/2,t=y+h/2,f=z+d/2,k=z-d/2
    quad([l,b,f],[r,b,f],[r,t,f],[l,t,f],m)
    quad([r,b,k],[l,b,k],[l,t,k],[r,t,k],m)
    quad([r,t,f],[r,t,k],[l,t,k],[l,t,f],m)
    quad([l,b,f],[l,b,k],[r,b,k],[r,b,f],m)
    quad([l,b,k],[l,b,f],[l,t,f],[l,t,k],m)
    quad([r,b,f],[r,b,k],[r,t,k],[r,t,f],m)
  }
  // Turn a profile around the crank axis (X) or cylinder centreline (Y).
  function lathe(profile,axisX=false,x=0,y=0,z=0,n=40) {
    for(let i=1;i<profile.length;i++){
      const [a,r,m]=profile[i-1],[b,s]=profile[i]
      const at=(u,v,t)=>axisX?[x+u,y+Math.cos(t)*v,z+Math.sin(t)*v]:[x+Math.cos(t)*v,y+u,z+Math.sin(t)*v]
      for(let j=0;j<n;j++){
        const t=j*tau/n,t1=(j+1)*tau/n
        if(!r)quad(at(b,s,t),at(b,s,t1),at(a,0,t1),at(a,0,t),m)
        else quad(at(a,r,t),at(a,r,t1),at(b,s,t1),at(b,s,t),m)
      }
    }
  }
  function disk(x,y,z,w,r,m=steel,n=32) {
    const d=w/2
    lathe([[-d,0,m],[-d,r-1,edge],[1-d,r,m],[d-1,r,edge],[d,r-1,m],[d,0]],true,x,y,z,n)
  }
  function bolt(x,y,z,size=4) {
    lathe([[0,0,iron],[0,size,steel],[4,size,edge],[5,size-.7,steel],[5,0]],false,x,y,z,6)
  }
  part('shaft')
  disk(0,r,0,34,17)
  for(const sign of [-1,1]){
    disk(sign*41,0,0,20,19)
    disk(sign*25,r,0,16,22,iron)
    disk(sign*25,16,0,16,24,iron)
    disk(sign*25,-19,0,16,40,iron)
    disk(sign*34,-26,0,3,21)
    disk(sign*36,-26,0,3,10,iron)
  }
  part('rod')
  lathe([[0,15,steel],[24,14,steel],[34,10,steel],[rod-22,8,steel],[rod,11]],false,0,0,0,24)
  for(const sign of [-1,1]){
    lathe([[18,3,edge],[rod-11,2]],false,0,0,sign*9,8)
    box(0,-2,sign*21,18,19,7,iron)
    bolt(0,7,sign*21)
  }
  disk(0,0,0,25,24)
  disk(0,0,0,28,18,copper)
  disk(0,0,0,30,15,edge)
  disk(0,rod,0,22,14)
  part('piston')
  lathe([[-22,39,edge],[-22,41,edge],[-20,42,steel],[8,42,black],[10,42,edge],[12,42,iron],
    [14,42.7,black],[16,42.7,edge],[18,42,steel],[20,42,black],[22,42.7,edge],[24,42.7,steel],
    [26,42.7,black],[28,42.7,edge],[30,42,steel],[30,33,iron],[27,29,steel],[27,0]],false,0,0,0,56)
  disk(0,0,0,86,10,iron)
  part('valve')
  lathe([[-1,0,steel],[-1,14,edge],[0,16,iron],[3,12,steel],[6,3,edge],[39,3,iron],[39,12,steel],[43,12,edge],[43,0]],false,0,0,0,20)
  part('spring')
  for(let j=0;j<90;j++){
    const at=(i,h)=>[8*Math.cos(i*tau/15),i/90+h,8*Math.sin(i*tau/15)]
    quad(at(j,0),at(j+1,0),at(j+1,.085),at(j,.085),edge)
  }
  part('cam')
  // Symmetric lobes. The tip faces down at maximum valve lift.
  for(let i=0;i<64;i++){
    const at=(x,j)=>{
      const t=tau*j/64,nose=j<=8||j>=56,r=nose?noseRadius:baseRadius
      return [x,-r*Math.cos(t)-(nose?noseOffset:0),-r*Math.sin(t)]
    }
    const a=at(-6,i),b=at(-6,i+1),c=at(6,i+1),d=at(6,i)
    quad(a,b,c,d,edge)
    quad(a,b,[-6,0,0],[-6,0,0],iron)
    quad(c,d,[6,0,0],[6,0,0],iron)
  }
  part('camShaft')
  disk(0,0,0,102,9,steel,20)
  disk(44,0,0,12,13,iron,20)
  part('hub')
  disk(0,0,0,19,10,iron,20)
  part('spark')
  lathe([[0,0,edge],[0,2,edge],[6,2,iron],[6,5,steel],[25,5,iron],[26,7,edge],[29,7,steel],[29,0]],false,0,-4,0,12)
  part('flywheel')
  lathe([[-6,0,iron],[-6,64,steel],[-10,64,iron],[-10,81,edge],[-9,82,iron],[9,82,edge],[10,81,steel],[10,65,iron],[5,65,steel],[5,0]],true,0,0,0,72)
  disk(0,0,0,17,26)
  for(let i=0;i<8;i++)disk(10,18*Math.cos(i*tau/8),18*Math.sin(i*tau/8),6,4,iron,6)
  for(let i=0;i<80;i++){
    const at=(x,j)=>[x,84*Math.cos(tau*j/80),84*Math.sin(tau*j/80)]
    quad(at(-7,i),at(-7,i+.5),at(7,i+.5),at(7,i),edge)
  }
  for(const radius of [22,44]){
    part('pulley'+radius)
    disk(0,0,0,17,radius,iron,48)
    disk(-9,0,0,4,radius-3,steel,48)
    disk(-12,0,0,5,10,iron,12)
    disk(-15,0,0,4,6,edge,6)
    for(let i=0;i<6;i++)disk(-11,Math.cos(i*tau/6)*radius*.62,Math.sin(i*tau/6)*radius*.62,3,radius*.14,black,12)
    box(-13,radius-4,0,3,9,5,accent)
  }
  part('belt')
  // Open belt tangent to both pitch circles. Same belt speed, 2:1 ratio.
  const a=Math.asin(22/camHeight),path=[]
  for(let i=0;i<=36;i++){
    const t=-Math.PI/2-a+i*(Math.PI+2*a)/36
    path.push([camHeight+44*Math.cos(t),44*Math.sin(t)])
  }
  for(let i=0;i<=24;i++){
    const t=Math.PI/2+a+i*(Math.PI-2*a)/24
    path.push([22*Math.cos(t),22*Math.sin(t)])
  }
  path.forEach(([y,z],i)=>{
    const [v,w]=path[(i+1)%path.length],r=3/Math.hypot(v-y,w-z),dy=(w-z)*r,dz=(y-v)*r
    quad([-9,y+dy,z+dz],[9,y+dy,z+dz],[9,v+dy,w+dz],[-9,v+dy,w+dz],black)
    for(const x of [-9,9])quad([x,y,z],[x,v,w],[x,v+dy,w+dz],[x,y+dy,z+dz],iron)
  })
  part('beltMark')
  box(-10,0,0,1.5,4,3,copper)
  // Each cylinder contributes a cell to the block and its own section of the head.
  for(const closed of [false,true]){
    part(closed?'block':'cutBlock')
    const half=closed?-32:0
    for(let i=half;i<32;i++){
      const at=(j,y,r)=>{
        const t=j*tau/64
        const u=Math.cos(t),v=-Math.sin(t)
        const radius=r||Math.min(51/Math.abs(u),65/Math.abs(v))
        return [u*radius,y,v*radius]
      }
      const j=i+1
      quad(at(i,69),at(j,69),at(j,deck),at(i,deck),iron)
      quad(at(i,69,43),at(j,69,43),at(j,deck,43),at(i,deck,43),iron)
      for(const y of [69,deck])quad(at(i,y),at(j,y),at(j,y,43),at(i,y,43),steel)
    }
    for(const sign of [-1,1]){
      if(!closed){
        box(sign*47,148,0,8,158,1,steel)
        box(sign*44,148,1,2,158,1,edge)
      }
      if(closed||sign<0){
        box(0,32,sign*65,102,76,6,iron)
        for(const y of [70,83,194,214,224])box(0,y,sign*65,102,5,8,steel)
        for(const x of [-45,45]){
          box(x,113,sign*65,6,218,10,iron)
          bolt(x,219,sign*60)
        }
        box(0,146,sign*65,52,54,4,black)
        for(let i=-2;i<=2;i++)box(0,146+i*9,sign*68,48,3,6,iron)
      }
    }
    part(closed?'head':'cutHead')
    for(const sign of [-1,1]){
      if(closed||sign<0){
        box(0,14,sign*38,102,28,56,steel)
        box(0,34,sign*54,102,12,24,iron)
        box(0,56,sign*46,102,34,22,enamel)
        box(0,43,sign*54,102,4,16,copper)
        box(0,76,sign*31,102,8,62,enamel)
        for(const y of [8,20,27])box(0,y,sign*65,102,3,9,iron)
        for(const x of [-40,40])bolt(x,80,sign*50,5)
      }
    }
    for(const x of [-47,47])box(x,31,0,8,62,closed?115:22,iron)
    if(closed)box(0,83,0,102,6,12,steel)
    part(closed?'pan':'cutPan')
    box(0,-74,0,102,12,150,iron)
    box(0,-91,0,102,24,124,black)
    for(const z of [-55,-35,-15,5,25,45])box(0,-105,z,102,6,8,iron)
    for(const sign of [-1,1]){
      box(0,-72,sign*73,102,5,8,steel)
      if(closed||sign<0)box(0,-38,sign*66,102,64,6,iron)
    }
  }
  part('bearing')
  box(0,-6,0,8,32,130,iron)
  box(0,33,0,8,76,42,iron)
  disk(0,0,0,10,25,steel)
  part('endPlate')
  box(0,84,0,8,304,129,iron)
  box(0,268,0,8,64,112,enamel)
  for(const z of [-55,55]){
    box(0,82,z,12,288,6,iron)
    for(let i=0;i<6;i++)disk(0,-49+i*53,z,15,5,steel,6)
  }
  part('port')
  lathe([[0,17,iron],[12,17,steel],[12,14,steel],[72,14,copper],[72,17,iron],[76,17,edge],[76,11,black],[0,11]],false,0,0,0,24)
  part('header')
  lathe([[-206,16,black],[-206,22,edge],[-202,23,iron],[-197,23,steel],[-197,20,steel],[200,20,iron],[203,17,iron],[203,0]],true,0,0,0,40)
  lathe([[-206,16,black],[-167,16,black],[-167,0]],true,0,0,0,32)
  for(let i=-1;i<=1;i++)disk(i*102,0,0,8,23,iron)
  part('cap')
  lathe([[0,17,iron],[4,17,copper],[6,16,iron],[9,16,black],[10,14,iron],[10,0]],false,0,0,0,28)
  box(0,11,0,24,4,5,iron)
  part('flash')
  lathe([[0,0,accent],[0,36,accent],[.8,36,accent],[.8,0]],false,0,0,0,40)
  for(const k of Object.keys(mesh))mesh[k]=new Float32Array(mesh[k])
  return mesh
}
const pack=(r,g,b)=>Math.min(255,r)|Math.min(255,g)<<8|Math.min(255,b)<<16|0xff000000
function metal() {
  const table=new Uint32Array(128*128*6)
  const finishes=[[.91,.96,1.05,1],[1.22,1.26,1.3,1.4],[.45,.49,.55,.42],[1.38,.64,.21,.8],[.21,.22,.24,.14],[.92,.17,.045,.58]]
  for(let i=0;i<16384;i++){
    const x=(i%128-64)/64,y=((i>>7)-64)/64,z=Math.sqrt(Math.max(0,1-x*x-y*y))
    const strip=Math.exp(-((x+.42*z-.3*y)**2)*55)
    const fill=Math.max(0,.74*y+.36*z-.5*x)
    const rim=(1-z)**3
    const light=29+125*fill+58*rim
    const warm=112*Math.exp(-((x-.81+.25*y)**2)*110)+64*rim
    finishes.forEach(([r,g,b,f],m)=>{
      const shine=strip*92*f
      table[m*16384+i]=pack(light*r+shine+warm*f,light*g+shine+warm*.43*f,light*b+shine+warm*.11*f)
    })
  }
  return table
}

// Software depth buffer. Split each quad along its diagonal and interpolate
// depth per pixel. The same geometry runs without WebGL or external libraries.
let shapes,colors
function rig(canvas,it){
  const ctx=canvas.getContext('2d',{alpha:false})
  shapes??=parts();colors??=metal()
  let image,pixels,depth,w,h,body,bodyDepth,view
  const screen=new Float64Array(12)
  const ink=phases.map(hex=>pack(...hex.slice(1).match(/../g).map(s=>parseInt(s,16))))
  function triangle(i,j,k,color) {
    if(screen[i+1]>screen[j+1]){const n=i;i=j;j=n}
    if(screen[j+1]>screen[k+1]){const n=j;j=k;k=n}
    if(screen[i+1]>screen[j+1]){const n=i;i=j;j=n}
    const x=screen[i],y=screen[i+1],z=screen[i+2]
    const ex=screen[k],ey=screen[k+1],ez=screen[k+2]
    const top=Math.max(0,Math.ceil(y)),end=Math.min(h,Math.ceil(ey))
    if(top>=end)return
    const dx=(ex-x)/(ey-y),dz=(ez-z)/(ey-y)
    for(let half=0;half<2;half++){
      const a=half?j:i,b=half?k:j
      const ax=screen[a],ay=screen[a+1],az=screen[a+2],by=screen[b+1]
      const start=Math.max(top,Math.ceil(ay)),stop=Math.min(end,Math.ceil(by))
      if(start>=stop)continue
      const sx=(screen[b]-ax)/(by-ay),sz=(screen[b+2]-az)/(by-ay)
      for(let row=start;row<stop;row++){
        const u=x+(row-y)*dx,v=ax+(row-ay)*sx
        const l=Math.max(0,Math.ceil(Math.min(u,v))),r=Math.min(w,Math.ceil(Math.max(u,v)))
        if(l>=r)continue
        const zu=z+(row-y)*dz,zv=az+(row-ay)*sz,step=(zv-zu)/(v-u)
        let d=zu+(l-u)*step
        for(let p=row*w+l,last=row*w+r;p<last;p++,d+=step){
          if(d>=depth[p]){depth[p]=d;pixels[p]=color}
        }
      }
    }
  }
  return (states,selected,yaw,pitch,spread,closed)=>{
    const dpi=Math.min(Math.max(devicePixelRatio||1,1.5),2,1520/Math.max(1,canvas.clientWidth,canvas.clientHeight),
      Math.sqrt(1400000/Math.max(1,canvas.clientWidth*canvas.clientHeight)))
    w=Math.round(canvas.clientWidth*dpi);h=Math.round(canvas.clientHeight*dpi)
    if(!w||!h)return
    if(!image||w!==image.width||h!==image.height){
      canvas.width=w;canvas.height=h
      image=ctx.createImageData(w,h)
      pixels=new Uint32Array(image.data.buffer)
      depth=new Float32Array(w*h)
      body=new Uint32Array(w*h)
      bodyDepth=new Float32Array(w*h)
      view=null
    }
    const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch)
    const width=484+108*spread,height=441+96*spread,cy=112+48*spread
    const thickness=closed?300:178
    const scale=.965*Math.min(w/(width*Math.abs(a)+thickness*Math.abs(b)),h/(height*c+Math.abs(d)*(width*Math.abs(b)+thickness*Math.abs(a))))
    const project=(x,y,z)=>[w/2+scale*(a*x+b*z),h/2-scale*(c*(y-cy)-d*(a*z-b*x)),c*(a*z-b*x)+d*(y-cy)]
    function draw(key,x,y,z,rotation=0,tint=0,stretch=1) {
      const coords=shapes[key], [u,v,t]=project(x,y,z), cs=Math.cos(rotation), sn=Math.sin(rotation)
      const ay=b*sn, az=b*cs, bx=d*b, by=c*cs-d*a*sn, bz=-c*sn-d*a*cs
      const cx=-c*b, dy=d*cs+c*a*sn, dz=c*a*cs-d*sn
      for(let i=0;i<coords.length;i+=16){
        const nx=coords[i+12],ny=coords[i+13],nz=coords[i+14]
        const side=cx*nx+dy*ny+dz*nz<0?-63:63
        const sx=64+Math.round(side*(a*nx+ay*ny+az*nz))
        const sy=64+Math.round(side*(bx*nx+by*ny+bz*nz))
        const mat=coords[i+15],color=mat===accent?tint:colors[mat*16384+sy*128+sx]
        for(let j=0;j<12;j+=3){
          const X=coords[i+j],Y=coords[i+j+1]*stretch,Z=coords[i+j+2]
          screen[j]=u+scale*(a*X+ay*Y+az*Z)
          screen[j+1]=v-scale*(bx*X+by*Y+bz*Z)
          screen[j+2]=t+cx*X+dy*Y+dz*Z
        }
        triangle(0,3,6,color);triangle(0,6,9,color)
      }
    }
    const head=deck+96*spread,shaft=states[0].local*rad,drive=-222-50*spread
    // The block and head stay still. Reuse both their image and their depth
    // until the user moves the camera or changes the section.
    const key=[yaw,pitch,spread,closed].join('/')
    if(view!==key){
      pixels.fill(0xff000000);depth.fill(-Infinity)
      if(!spread){
        for(const sign of [-1,1]){
          draw('endPlate',sign*207,0,0)
          draw('hub',sign*211,0,0)
        }
        draw('hub',-211,camHeight,0)
        for(let j=-1;j<=1;j++)draw('bearing',102*j,0,0)
        draw('belt',drive,0,0)
        draw('cap',157,head+80,-27)
        if(closed){
          draw('header',0,head-15,131)
          draw('header',0,head+39,-131)
        }
      }
      for(let i=0;i<4;i++){
        const x=(i-1.5)*(102+30*spread)
        if(!spread){
          draw(closed?'block':'cutBlock',x,0,0)
          draw(closed?'pan':'cutPan',x,0,0)
          draw(closed?'head':'cutHead',x,head,0)
          if(closed){
            draw('port',x+20,head+12,60,Math.PI/2+.38)
            draw('port',x-20,head+12,-60,-Math.PI/2+.38)
          }
        }
        draw('camShaft',x,head+59,0)
        draw('spark',x,head,0)
      }
      body.set(pixels);bodyDepth.set(depth);view=key
    }else{
      pixels.set(body);depth.set(bodyDepth)
    }
    if(!spread){
      const alpha=Math.asin(22/camHeight),co=Math.cos(alpha),sn=Math.sin(alpha)
      const spacing=22*tau/8
      for(const sign of [-1,1]){
        // Material on opposite spans moves in opposite directions at r·ω.
        const offset=(spacing-sign*22*shaft%spacing)%spacing
        for(let l=offset;l<camHeight*co;l+=spacing)
          draw('beltMark',drive,l*co-23*sn,sign*(l*sn+23*co),sign*alpha)
      }
    }
    draw('pulley22',drive,0,0,shaft,0xff1771ff)
    draw('pulley44',drive,head+59,0,shaft/2,0xff1771ff)
    draw('flywheel',223+50*spread,0,0,shaft)
    for(let i=0;i<4;i++){
      const s=states[i],x=(i-1.5)*(102+30*spread),piston=s.wrist+44*spread
      draw('shaft',x,0,0,s.local*rad)
      draw('rod',x,s.height+9*spread,s.pin,s.tilt)
      draw('piston',x,piston,0)
      for(const sign of [-1,1]){
        const cam=sign<0?s.intake:s.exhaust,opening=lift(cam)
        draw('cam',x+sign*20,head+59,0,cam)
        draw('valve',x+sign*20,head-opening,0)
        draw('spring',x+sign*20,head+12,0,0,0,25-opening)
      }
      if(!closed){
        draw('flash',x,piston+30,0,0,ink[s.phase])
        if(!spread){
          // Tracers are phase cues, not a pressure or combustion simulation.
          const space=head-piston-30
          for(let j=0;j<185;j++){
            const t=j*2.39996+s.local*rad,r=38*Math.sqrt(j/185)
            const f=(j*.41421356+s.local/180)%1
            const y=s.phase===0?1-f:f
            const flow=s.phase===0?-1:s.phase===3?1:0
            const taper=1-Math.abs(flow)*.56*y**3
            const [px,py,z]=project(x+flow*20*y**3+taper*r*Math.cos(t),piston+30+space*y,taper*r*Math.sin(t))
            const p=Math.round(py)*w+Math.round(px)
            if(z>=depth[p])pixels[p]=ink[s.phase]
          }
        }
      }
    }
    ctx.putImageData(image,0,0)
    const s=states[selected], x=(selected-1.5)*(102+30*spread)
    const [u,v]=project(x,s.wrist+44*spread+32,0)
    if(!closed){
      const radius=60*scale
      const light=ctx.createRadialGradient(u,v,0,u,v,radius)
      light.addColorStop(0,phases[s.phase]+'5a')
      light.addColorStop(1,phases[s.phase]+'00')
      ctx.fillStyle=light
      ctx.fillRect(u-radius,v-radius,radius*2,radius*2)
    }
    if(spread&&w/dpi>=510&&h/dpi>=230){
      const labels=it?['CAMME','VALVOLE','PISTONE','BIELLA','ALBERO']:['CAMSHAFT','VALVES','PISTON','ROD','CRANKSHAFT']
      const targets=[project(x,head+59,0),project(x-20,head,0),project(x,s.wrist+44,0),
        project(x,(s.wrist+s.height)/2+9,s.pin/2),project(x,s.height,s.pin)]
      const left=u<w/2
      ctx.font=(11*dpi)+'px RocciaMono, monospace'
      ctx.textAlign=left?'left':'right'
      ctx.textBaseline='middle'
      ctx.strokeStyle='#ff7117a6';ctx.lineWidth=dpi
      targets.forEach(([px,py],index)=>{
        const row=(.1+index*.20)*h,end=left?86*dpi:w-86*dpi
        ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo((px+end)/2,row);ctx.lineTo(end,row);ctx.stroke()
        ctx.fillStyle='#ff7117';ctx.fillRect(px-2*dpi,py-2*dpi,4*dpi,4*dpi)
        ctx.fillStyle='#000d';ctx.fillRect(left?0:end,row-10*dpi,86*dpi,20*dpi)
        ctx.fillStyle='#fff3be';ctx.fillText(labels[index],left?6*dpi:w-6*dpi,row)
      })
    }
  }
}

export function mountEngine(container, it) {
  const t=(a,b)=>it?a:b
  const titles=it?['Aspirazione','Compressione','Espansione','Scarico']:['Intake','Compression','Power','Exhaust']
  const notes=it?[
    'Il pistone scende. La miscela entra dalla valvola di aspirazione.',
    'Le valvole si chiudono. Il pistone risale e comprime la miscela.',
    'Dopo la scintilla, i gas spingono il pistone. La biella fa girare l’albero.',
    'Il pistone risale. I gas combusti escono dalla valvola di scarico.'
  ]:[
    'The piston moves down. The mixture enters through the intake valve.',
    'Both valves close. The piston rises and compresses the mixture.',
    'After ignition, the gases push the piston down. The rod turns the crankshaft.',
    'The piston rises. Burnt gases flow out through the exhaust valve.'
  ]
  const root=document.createElement('section')
  root.className='r4-engine'
  const hint=t('Trascina per ruotare','Drag to rotate')
  const label=t('Angolo albero','Crank angle')
  root.innerHTML=`
    <div class="r4-stage">
      <div class="r4-top">
        <b>R4 &nbsp; / &nbsp; ${Math.round(swept*4)} cm³</b>
        <button data-shell aria-pressed="false">${t('Blocco','Block')}</button>
        <button data-spread aria-pressed="false">${t('Esploso','Explode')}</button>
        <button data-graph aria-haspopup="dialog">${t("Grafico","Chart")}</button>
        <button data-reset title="${t('Ripristina vista','Reset view')}" aria-label="${t('Ripristina vista','Reset view')}">↺</button>
      </div>
      <canvas tabindex="0" aria-label="${t('Motore in sezione. Ruota con le frecce. Spazio per avviare o fermare.','Engine cutaway. Rotate with arrow keys. Space to play or pause.')}"></canvas>
      <div class="r4-hint">↔ &nbsp; ${hint}</div>
    </div>
    <div class="r4-data">
      <div class="r4-cyl">${t('Cilindro','Cylinder')}
        <button data-tour="start" hidden>${t('Guida','Guide')} ↗</button>
      </div>
      <div class="r4-picks">${order.map((_,i)=>`<button data-index="${i}">0${i+1}</button>`).join('')}</div>
      <h2></h2>
      <p class="r4-summary"></p>
      <section class="r4-tour" aria-label="${t('Guida al motore','Engine guide')}">
        <div class="r4-head">
          <span>${t('Guida','Guide')} &nbsp; <span data-tour="position"></span></span>
          <button data-tour="skip">${t('Salta','Skip')} ×</button>
        </div>
        <div class="r4-progress"><i></i></div>
        <div aria-live="polite" aria-atomic="true">
          <h3></h3>
          <p></p>
        </div>
        <div class="r4-actions">
          <button data-tour="prev">← ${t('Indietro','Back')}</button>
          <button data-tour="next"></button>
        </div>
      </section>
      <div class="r4-read"><span>${t('Discesa dal PMS','Travel from TDC')}</span><span data-drop></span></div>
      <div class="r4-read"><span>${t('Volume','Volume')}</span><span data-vol></span></div>
      <div class="r4-read"><span>${t('Alesaggio × corsa','Bore × stroke')}</span><span>86 × 86 mm</span></div>
      <div class="r4-read"><span>${t('Ordine','Firing order')}</span><span>1 · 3 · 4 · 2</span></div>
      <small>${t('Cinematica ideale · 4 tempi','Ideal kinematics · 4 strokes')}</small>
    </div>
    <div class="r4-timeline">
      <button data-play></button><span data-degree></span>
      <div class="r4-track">
        <input aria-label="${label}" type="range" min="0" max="720" step="1">
        <div>${titles.map((title,i)=>`<button data-jump="${i}" style="--ink:${phases[i]}">${i*180}° &nbsp; ${title}</button>`).join('')}</div>
      </div>
    </div>`
  container.append(root)
  const one=selector=>root.querySelector(selector)
  const canvas=one('canvas'), draw=rig(canvas, it), slider=one('input'), play=one('[data-play]')
  const picks=[...root.querySelectorAll('[data-index]')], jumps=[...root.querySelectorAll('[data-jump]')]
  const limitPitch=v=>Math.min(1.25,Math.max(-1.25,v))
  const initialYaw=.40, initialPitch=.18
  let yaw=initialYaw, pitch=initialPitch, angle=412, selected=0, sleeve=false, spread=false
  let playing=false, previous=0, animation=0, drag, lastPhase=-1
  let pending=0, releaseReport
  const fmt=new Intl.NumberFormat(it?'it-IT':'en-US',{maximumFractionDigits:1,minimumFractionDigits:1})
  function paint() {
    cancelAnimationFrame(pending)
    pending=0
    const states=order.map((_,i)=>stroke(angle,i)), s=states[selected]
    draw(states,selected,yaw,pitch,+spread,sleeve)
    const currentDegree=Math.floor(angle)
    slider.value=String(currentDegree)
    slider.setAttribute('aria-valuetext',currentDegree+'°')
    one('[data-degree]').textContent=currentDegree+'°'
    one('[data-drop]').textContent=fmt.format(s.drop)+' mm'
    one('[data-vol]').textContent=fmt.format(s.volume)+' cm³'
    if (s.phase!==lastPhase) {
      lastPhase=s.phase
      one('h2').textContent=titles[s.phase]
      one('h2').style.color=phases[s.phase]
      one('.r4-summary').textContent=notes[s.phase]
      picks.forEach((b,i)=>{
        const id=states[i].phase
        b.style.setProperty('--ink',phases[id])
        b.setAttribute('aria-pressed',String(i===selected))
        b.title=titles[id]
      })
      jumps.forEach((b,i)=>b.setAttribute('aria-current',String(stroke(i*180,selected).phase===s.phase)))
    }
  }
  // Pointer and range inputs can fire many times between two frames.
  function invalidate() {
    if(!playing&&!pending) pending=requestAnimationFrame(paint)
  }
  function tick(now) {
    if (previous && now-previous<33) { animation=requestAnimationFrame(tick);return }
    if (previous) angle=wrap(angle+Math.min(100,now-previous)*.09)
    previous=now
    paint()
    animation=requestAnimationFrame(tick)
  }
  function run(enabled) {
    playing=enabled
    play.textContent=playing?'Ⅱ':'▶'
    play.setAttribute('aria-label',playing?t('Pausa','Pause'):t('Riproduci','Play'))
    cancelAnimationFrame(animation)
    previous=performance.now()
    if(playing) animation=requestAnimationFrame(tick)
  }
  play.onclick=()=>run(!playing)
  slider.oninput=()=>{if(playing)run(false);angle=Number(slider.value);invalidate()}
  picks.forEach((b,i)=>b.onclick=()=>{
    selected=i;lastPhase=-1
    labels()
    paint()
  })
  // Each jump is a global crank angle. Remap its label and ink to the chosen cylinder.
  function labels() {
    jumps.forEach((b,i)=>{
      const phase=stroke(i*180,selected).phase
      b.textContent=i*180+'°  '+titles[phase]
      b.style.setProperty('--ink',phases[phase])
    })
  }
  jumps.forEach((b,i)=>b.onclick=()=>{run(false);angle=i*180;paint()})
  one('[data-reset]').onclick=()=>{yaw=initialYaw;pitch=initialPitch;paint()}
  function assembly(closed,exploded) {
    sleeve=closed;spread=exploded
    one('[data-shell]').setAttribute('aria-pressed',String(sleeve))
    one('[data-spread]').setAttribute('aria-pressed',String(spread))
  }
  one('[data-shell]').onclick=()=>{assembly(!sleeve,false);paint()}
  one('[data-spread]').onclick=()=>{assembly(false,!spread);paint()}
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch}
  }
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId) return
    yaw=drag.yaw+(e.clientX-drag.x)*.009
    pitch=limitPitch(drag.pitch+(e.clientY-drag.y)*.009)
    invalidate()
  }
  canvas.onlostpointercapture=()=>{drag=null}
  canvas.onkeydown=e=>{
    if(e.key===' '){
      e.preventDefault();e.stopPropagation()
      if(!e.repeat)run(!playing)
      return
    }
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return
    e.preventDefault();e.stopPropagation()
    if(e.key==='ArrowLeft'||e.key==='ArrowRight') yaw+=e.key==='ArrowLeft'?-.13:.13
    else pitch=limitPitch(pitch+(e.key==='ArrowUp' ? .13 : -.13))
    invalidate()
  }
  one('[data-graph]').onclick=()=>{
    if(releaseReport)return
    run(false)
    const points=Array.from({length:721},(_,deg)=>stroke(deg,selected))
    const graph=labView({schema:'roccia.lab/1',title:t('Cilindro ','Cylinder ')+(selected+1),series:[
      {name:t('Volume','Volume'),xUnit:'°',yUnit:'cm³',points:points.map((s,i)=>[i,s.volume])},
      {name:t('Discesa dal PMS','Travel from TDC'),xUnit:'°',yUnit:'mm',points:points.map((s,i)=>[i,s.drop])},
      {name:t('Alzata aspirazione','Intake valve lift'),xUnit:'°',yUnit:'mm',points:points.map((s,i)=>[i,lift(s.intake)])},
      {name:t('Alzata scarico','Exhaust valve lift'),xUnit:'°',yUnit:'mm',points:points.map((s,i)=>[i,lift(s.exhaust)])}
    ]},it,sample=>{angle=sample.index},{scrub:true,initialIndex:Math.floor(angle)})
    const box=document.createElement('dialog'),back=document.createElement('button')
    box.className='r4-report'
    box.setAttribute('aria-label',t('Grafico del cilindro ','Cylinder chart ')+(selected+1))
    back.textContent=t('← Torna al motore','← Back to engine')
    back.onclick=()=>box.close()
    releaseReport=()=>{
      box.onclose=null
      graph.release()
      box.remove()
      releaseReport=null
    }
    box.onclose=()=>{releaseReport();paint()}
    box.append(back,graph.node);root.append(box);box.showModal()
  }
  // Every stop is a reproducible view of the same mechanism. Keep the
  // controls live so the reader can investigate before taking the next step.
  const steps=[
    {
      title:t('Quattro in linea','Inline four'),
      text:t('Chiedi alla tua AI «Modella un quattro cilindri in linea a quattro tempi. Mostra il blocco in sezione e anima il ciclo su due giri».',
             'Ask your AI to “Model a four-stroke inline four. Show the block in cutaway and animate a full cycle over two crankshaft turns.”'),
      angle:412, target:'.r4-hint'
    },{
      title:t('Le misure del blocco','Block dimensions'),
      text:t('Imposta diametro e corsa a 86 mm. Moltiplica l’area del pistone per la corsa e poi per quattro. Ottieni 1.998 cm³.',
             'Set the bore and stroke to 86 mm. Multiply piston area by stroke, then by four cylinders. That gives 1,998 cm³.'),
      angle:180, closed:true, yaw:.61, pitch:.32, target:'[data-shell]'
    },{
      title:t('Biella e albero','Rod and crank'),
      text:t('Collega il pistone alla manovella con una biella da 146 mm. Il raggio di 43 mm dà 86 mm di corsa. Prova a muovere il cursore.',
             'Link the piston to the crank with a 146 mm rod. A 43 mm crank radius gives 86 mm of travel. Try moving the slider.'),
      angle:65, exploded:true, target:'[data-spread]'
    },{
      title:t('La distribuzione','Valve timing'),
      text:t('Segui la cinghia a sinistra. Per ogni due giri dell’albero motore, l’albero a camme fa un giro. Premi play per seguirlo.',
             'Follow the belt on the left. The camshaft turns once for every two turns of the crankshaft. Press play to see it move.'),
      angle:90, yaw:1.05, target:'[data-play]'
    },{
      title:t('Apri l’aspirazione','Open the intake'),
      text:t('A 90° il pistone 01 scende e la miscela entra. Sposta il cursore fino a 180° e osserva il volume raggiungere il massimo.',
             'At 90°, piston 01 descends and draws in the mixture. Move the slider to 180° and watch the volume peak.'),
      angle:90, target:'[data-jump="0"]'
    },{
      title:t('Chiudi le valvole','Close both valves'),
      text:t('Il pistone risale. A 360° resta solo il volume della camera. Con un rapporto di 11 a 1 è un undicesimo del massimo.',
             'The piston rises. At 360° only the chamber volume remains. With an 11 to 1 compression ratio, that is one eleventh of the maximum.'),
      angle:270, target:'[data-jump="1"]'
    },{
      title:t('La scintilla','Ignition'),
      text:t('I gas spingono il pistone e la biella fa girare l’albero. Qui simuliamo il moto ideale, senza calcolare la pressione.',
             'Expanding gases push the piston and the rod turns the crankshaft. We model ideal motion without calculating pressure.'),
      angle:450, target:'[data-jump="2"]'
    },{
      title:t('Espelli i gas','Clear the cylinder'),
      text:t('Apri la valvola di scarico mentre il pistone risale. A 720° l’albero ha fatto due giri e il ciclo ricomincia.',
             'Open the exhaust valve as the piston rises. At 720° the crankshaft has turned twice and the cycle starts again.'),
      angle:630, target:'[data-jump="3"]'
    },{
      title:t('Una spinta ogni 180°','Power every 180°'),
      text:t('Sfasa le accensioni nell’ordine 1, 3, 4, 2. Premi play e segui il colore arancione. Seleziona un cilindro per leggerne la fase.',
             'Stagger ignition in the order 1, 3, 4, 2. Press play and follow the orange highlight. Select a cylinder to read its stroke.'),
      angle:360, target:'.r4-picks'
    },{
      title:t('Verifica la corsa','Check the stroke'),
      text:t('Apri Grafico e scegli Discesa dal PMS. Trascina la curva da 0° a 180° e verifica gli 86 mm. Tornando al motore ritrovi l’angolo scelto.',
             'Open Chart and choose Travel from TDC. Drag along the curve from 0° to 180° to check the 86 mm stroke. Return to the engine at your chosen angle.'),
      angle:180, target:'[data-graph]'
    }
  ]
  const tour=one('.r4-tour'), start=one('[data-tour=start]')
  const prev=one('[data-tour=prev]'), next=one('[data-tour=next]')
  let step=0
  function showStep(index) {
    one('.r4-target')?.classList.remove('r4-target')
    const item=steps[index]
    root.classList.toggle('r4-guided',!!item)
    start.hidden=!!item
    tour.hidden=!item
    if(!item){start.focus({preventScroll:true});return}
    step=index
    one('[data-tour=position]').textContent=String(index+1).padStart(2,'0')+' / '+steps.length
    one('.r4-progress i').style.width=(index+1)*100/steps.length+'%'
    one('.r4-tour h3').textContent=item.title
    one('.r4-tour p').textContent=item.text
    prev.disabled=!index
    next.textContent=index===steps.length-1?t('Esplora','Explore'):t('Avanti →','Next →')
    one(item.target).classList.add('r4-target')
    selected=0;lastPhase=-1;angle=item.angle
    const showStroke=index>=4&&index<=7
    yaw=item.yaw??(showStroke ? .20 : initialYaw)
    pitch=item.pitch??(showStroke ? .10 : initialPitch)
    assembly(!!item.closed,!!item.exploded)
    labels()
    paint()
    run(index===0&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
  }
  start.onclick=()=>{showStep(0);next.focus({preventScroll:true})}
  one('[data-tour=skip]').onclick=()=>showStep(steps.length)
  prev.onclick=()=>{showStep(step-1);if(!step)next.focus({preventScroll:true})}
  next.onclick=()=>showStep(step+1)
  showStep(0)
  let width=canvas.clientWidth,height=canvas.clientHeight
  const resize=new ResizeObserver(()=>{
    if(width===canvas.clientWidth&&height===canvas.clientHeight)return
    width=canvas.clientWidth;height=canvas.clientHeight
    invalidate()
  })
  resize.observe(canvas)
  return ()=>{
    cancelAnimationFrame(animation);cancelAnimationFrame(pending)
    releaseReport?.();resize.disconnect();root.remove()
  }
}
