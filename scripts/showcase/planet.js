// A displaced globe typeset in luminous glyphs. Work in a 458-unit camera,
// projecting the near and far halves of the sequencer separately for occlusion.
const TAU = Math.PI * 2
const { sin, cos, abs, min, max, round, PI, exp } = Math
const cache = new WeakMap()
const glyphs = ['.',':','+','x','#','@','*','·']
const modes = [
  // ring roll, pitch, globe roll, meridian shear, spin rate, ridges, radius
  [-.17, .39, .03, -.34,  .14,  .61, 119], // Supercastle · light through silk
  [ .37, .27,-.55,  .14,  .29, 1.15, 113], // Assedio · serrations
  [-.54, .31, .68,  .69, -.24, 1.46, 110], // Ferro · twisting filaments
  [ .07, .56, .98, -.97,  .10,  .35, 122]  // Eclisse · polar vortex
]
const palette = ['#ff8b38','#59c4ff','#ff5751','#be96ff']
const clamp = x => min(1,max(0,x))
const ramp = (a,b,f) => a+(b-a)*f

// Rasterise the type just once. Recolour the 32 exposure levels in one
// source-in pass when crossing a slide boundary. No text layout during play.
function atlas() {
  const img = document.createElement('canvas'), n=18
  img.width=glyphs.length*n
  img.height=32*n
  const g=img.getContext('2d')
  g.font='bold 17px monospace'
  g.textAlign='center'
  g.textBaseline='middle'
  for (let j=0;j<glyphs.length;j++) g.fillText(glyphs[j],(j+.5)*n,.54*n)
  for (let i=1;i<32;i*=2) g.drawImage(img,0,0,img.width,i*n,0,i*n,img.width,i*n)
  g.globalCompositeOperation='source-in'
  return img
}

function sparkSprite(hex) {
  const img = document.createElement('canvas')
  img.width=img.height=64
  const g=img.getContext('2d')
  const grad=g.createRadialGradient(32,32,0,32,32,32)
  grad.addColorStop(0,'#fff')
  grad.addColorStop(.09,hex+'d0')
  grad.addColorStop(.32,hex+'49')
  grad.addColorStop(.66,hex+'15')
  grad.addColorStop(1,hex+'00')
  g.fillStyle=grad
  g.fillRect(0,0,64,64)
  return img
}

function illuminate(s,hex,ease) {
  if(s.color===hex) return
  const rgb=hex.slice(1).match(/../g).map((v,i)=>{
    const x=parseInt(v,16), y=s.rgb?.[i]??x
    return abs(y-x)<1?x:ramp(y,x,ease)
  })
  s.rgb=rgb
  const color='#'+rgb.map(x=>round(x).toString(16).padStart(2,'0')).join('')
  if (s.color===color) return
  s.color=color
  s.spark=sparkSprite(color)
  const g=s.atlas.getContext('2d')
  // Fill the atlas as one gradient. source-in clears everything outside the fill.
  const scale=g.createLinearGradient(0,0,0,s.atlas.height)
  scale.addColorStop(0,'#08070b')
  scale.addColorStop(.38,color)
  scale.addColorStop(.77,'rgb('+rgb.map(c=>round(ramp(c,255,.73))).join(',')+')')
  scale.addColorStop(1,'#ffffff')
  g.fillStyle=scale
  g.fillRect(0,0,s.atlas.width,s.atlas.height)
}

function scene(index,time,progress) {
  let n=7011
  const random=()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296)
  const stars=Array.from({length:520},()=>[random()-.5,random()-.5,random(),random()*TAU])
  const latitude=Array.from({length:85},(_,i)=>{
    const phi=PI*((i+1)/86-.5)
    return [phi,sin(phi),cos(phi)]
  })
  const dust=Array.from({length:568},(_,i)=>[
    i/568*TAU,(random()-.5)*12,(random()-.5)*12,random()
  ])
  return {stars,dust,latitude,atlas:atlas(),white:sparkSprite('#fffbf6'),
    pose:modes[index].slice(),last:time,bass:0,mid:0,high:0,low:0,px:0,py:0,
    turn:0,scroll:progress,spin:0}
}

// Onsets, grouped by two-bar turns in the four 96-bar arrangements.
// Bit n is the nth sixteenth. The ring combines chords & pottery, synth & drums,
// both guitar articulations, or piano & strings respectively. The arcs occupy
// part of the gap to the next attack so even a short rest stays legible.
const attacks = [
  [
    0x04081081, 0x03084a34, 0x4e5a94a5, 0x02c80c2c, 0x94ad39ce, 0x02080824, 0x2d4a5294, 0x084294a5,
    0x569cb5ad, 0x128c2d4e, 0x464924c9, 0x00000000, 0x4e5bb4ed, 0x0699ad6d, 0x94ad39ce, 0x86694a52,
    0x2d4a5295, 0x02880c0d, 0x62412449, 0x64c92c6d, 0x624934c9, 0x64c92c6d, 0x6a5bb4ed, 0x26d9ad6d,
    0x94ed3dcb, 0x84a14e5b, 0x294b56d5, 0x04c394ed, 0x00080081, 0x00800408, 0x00080081, 0x00c00409,
    0x04081081, 0x42bcad2c, 0x04081084, 0x06ed4e7e, 0x294a76dd, 0x4ecb94a5, 0x56ddb5ed, 0x16ed2d6f,
    0xe7697edb, 0x46ad2c6d, 0x4a5ab4ed, 0x02d9ad6d, 0x94a5294e, 0x86294a52, 0x00081088, 0x00800409,
  ],
  [
    0x444d1081, 0x054454c5, 0x555d55d5, 0x555555d5, 0x555d55d5, 0x555555d5, 0x555d55d5, 0x555555d5,
    0x555d55d5, 0x055555d5, 0x755d755d, 0x755d755d, 0x755d755d, 0x555d755d, 0x555d55d5, 0x555555d5,
    0x555d55d5, 0x000555d5, 0x755d755d, 0x755d755d, 0x755d755d, 0x055d755d, 0x555d55d5, 0x555555d5,
    0x444c1081, 0x11041081, 0x04081081, 0x004454c5, 0x04081081, 0x11041081, 0x444c54c5, 0x00004555,
    0x555d55d5, 0x555555d5, 0x555d55d5, 0x055555d5, 0x755d755d, 0x755d755d, 0x755d755d, 0x555d755d,
    0x555d55d5, 0x555555d5, 0x555d55d5, 0x005555d5, 0x755d755d, 0x755d755d, 0x005555d5, 0x01051081,
  ],
  [
    0x090b1089, 0x00210101, 0x494b14a9, 0x09214961, 0x494b14a9, 0x09214961, 0x094919c1, 0x09410941,
    0x094919c1, 0x00410941, 0x094919c1, 0x09410941, 0x094919c1, 0x09410941, 0x494b14a9, 0x09214961,
    0x09410941, 0x00410941, 0x64cd64cd, 0x64cd64cd, 0x6ccd74cd, 0x64cd64cd, 0x64cd64cd, 0x64cd64cd,
    0x094919c1, 0x09410941, 0x094919c1, 0x00410941, 0x08081081, 0x08081081, 0x090b1089, 0x00550101,
    0x494b14a9, 0x09214961, 0x494b14a9, 0x00214961, 0x6ccd74cd, 0x64cd64cd, 0x64cd64cd, 0x000564cd,
    0x094919c1, 0x09410941, 0x094919c1, 0x00410941, 0x094919c1, 0x09410941, 0x08081081, 0x00000001,
  ],
  [
    0x04081081, 0x0b2d0825, 0x4d2c34c9, 0x4bac6e6d, 0x4d2c34c9, 0x4bac6e6d, 0x496c646d, 0x49ed666d,
    0x496c646d, 0x09ec666d, 0x4d2c75cd, 0x4bad6f6d, 0x4d2c75cd, 0x0bac6f6d, 0x4d2c34c9, 0x4bac6e6d,
    0x4d2c34c9, 0x0bad6e6d, 0x496c646d, 0x496c646d, 0x49ec666d, 0x496c646d, 0x4dac76c9, 0x0b2d2c6d,
    0x04081081, 0x048852c9, 0x04081081, 0x048852c9, 0x04081081, 0x048852c9, 0x04081081, 0x00411081,
    0x4d2c75cd, 0x4bac6f6d, 0x4d2c75cd, 0x0bad6f6d, 0x496c75cd, 0x4bac77cd, 0x496c75cd, 0x0bad77cd,
    0x496c75cd, 0x4bac77cd, 0x496c75cd, 0x03ad77cd, 0x04081081, 0x02884a6d, 0x00081081, 0x00881081,
  ],
].map(turns=>turns.map(mask=>{
  const steps=[]
  for(let i=0;i<32;i++) if (mask & (1<<i)) steps.push(i)
  return steps.map((step,i)=>[step,min(4.5,((steps[i+1]??32)-step)*.7)])
}))

export function planet(canvas,{time=0,pointer,color,playing,energy=0,progress=.5,spin=0,reduced=false,index=0,bands,position=0}) {
  const dpr=min(2.5,window.devicePixelRatio||1)
  const w=round(canvas.clientWidth*dpr), h=round(canvas.clientHeight*dpr)
  if (!w || !h) return
  const g=canvas.getContext('2d')
  if (!g) return
  if (canvas.width!==w) canvas.width=w
  if (canvas.height!==h) canvas.height=h
  index=modes[index]?index:0
  color=/^#[\da-f]{6}$/i.test(color)?color.toLowerCase():palette[index]
  // Gold highlights on the amber globe, as in the Sitar sequence.
  if(index===0 && color===palette[0]) color='#ffc85c'
  const t=reduced ? 0 : time
  if (reduced) {spin=0;progress=.5;position=0}
  let s=cache.get(canvas)
  if (!s) { s=scene(index,t,progress); cache.set(canvas,s) }
  if (reduced && s.staticFrame && s.color===color && s.staticFrame[0]===index &&
      s.staticFrame[1]===w && s.staticFrame[2]===h) return
  s.staticFrame=reduced ? [index,w,h] : null
  const dt=min(.12,max(.001,t-s.last))
  s.last=t
  const ease=reduced?1:1-exp(-dt*7)
  const active=playing&&!reduced
  illuminate(s,color,ease)
  color=s.color
  for (let i=0;i<s.pose.length;i++) s.pose[i]=ramp(s.pose[i],modes[index][i],ease)
  function envelope(val,input) {
    const target=active?clamp(input??energy):0
    return reduced?0:ramp(val,target,1-exp(-dt*(target>val?41:10)))
  }
  s.bass=envelope(s.bass,bands?.[0])
  s.mid=envelope(s.mid,bands?.[1])
  s.high=envelope(s.high,bands?.[2])
  s.low=ramp(s.low,s.bass,1-exp(-dt*4.8))
  s.px=ramp(s.px,reduced?0:pointer?.x||0,ease)
  s.py=ramp(s.py,reduced?0:pointer?.y||0,ease)
  s.scroll=ramp(s.scroll,progress,ease)
  s.spin=ramp(s.spin,spin,reduced?1:1-exp(-dt*16))
  const {bass,mid,high,px,py,scroll}=s
  const [roll,pitch,tilt,twist,speed,relief,radius]=s.pose
  const kick=active?clamp((bass-s.low)*2.65):0
  const swoop=s.spin
  const R=radius*(1+bass*.034+kick*.05)
  const scale=min(w/458,h/317)*(1+abs(swoop)*.066)
  s.turn=reduced?0:s.turn+dt*speed*(1+.58*mid)
  const yaw=s.turn+px*.43+scroll*2.7+.61*swoop
  const lean=tilt+.098*sin(t*.4)+py*.25+.16*swoop
  const light= .32*sin(t*.67)+px*.34
  const turns=max(0,position)*136/60/8
  const phase=turns%1
  const notes=attacks[index][Math.floor(turns)%48]
  g.clearRect(0,0,w,h)
  g.save()
  g.translate(w/2,h/2)
  g.scale(scale,scale)

  function stamp(x,y,i,brightness,d) {
    if (brightness<.75) return
    g.drawImage(s.atlas,i*18,min(31,round(brightness))*18,18,18,x-d*.5,y-d*.5,d,d)
  }
  function glow(x,y,r,alpha,source=s.spark) {
    g.globalAlpha=clamp(alpha)
    g.drawImage(source,x-r,y-r,2*r,2*r)
    g.globalAlpha=1
  }
  function flare(x,y,size,alpha) {
    glow(x,y,4.4*size,alpha)
    g.globalAlpha=clamp(alpha+.17)
    g.fillStyle='#fff9ed'
    g.beginPath()
    g.moveTo(x-size,y);g.lineTo(x-size*.17,y-size*.17)
    g.lineTo(x,y-size*1.35);g.lineTo(x+size*.17,y-size*.17)
    g.lineTo(x+size,y);g.lineTo(x+size*.17,y+size*.17)
    g.lineTo(x,y+size*1.35);g.lineTo(x-size*.17,y+size*.17)
    g.fill()
    g.globalAlpha=1
  }
  // Three planes of parallax extend out to the full portrait viewport.
  for (const [x,y,z,q] of s.stars) {
    const f=z*(.72+abs(swoop)*2.4+kick*.48)
    const X=x*w/scale + (sin(.23*t+q)+px*4+scroll*6)*f*5
    const Y=y*h/scale + (cos(.29*t+q)+py*4+scroll*12-5)*f*5
    const b=(.5+.5*sin(q*3+t*1.4))*(.8+high)
    if(z>.986) flare(X,Y,1.3+b*.9,.27+b*.38)
    else stamp(X,Y,z>.65?2:7,(5+11*z+b*9)*(1-abs(x)),3+4*z)
  }

  const angle=roll+sin(t*.66)*.044+.20*swoop+py*.12+.075*sin(scroll*TAU*4)
  const vertical=pitch+.039*sin(t*.5)+py*.11+.08*swoop
  const turn=-.051*t-.45*swoop+.18*px+scroll*1.2-.84
  // The straight edges of each note are perspective projected with its
  // curved sides. Clip at the nodes of the ellipse to draw behind the globe.
  function ring(front) {
    g.save()
    g.rotate(angle)
    const offset=front?0:PI
    function point(a,r) {
      const z=sin(a), near=1/(1-z*.088)
      return [cos(a)*r*near,-z*r*vertical*near]
    }
    for (const r of [151,180,207]) {
      g.beginPath()
      for (let i=0;i<=68;i++) {
        const [x,y]=point(offset+PI*i/68,r)
        if (!i) g.moveTo(x,y); else g.lineTo(x,y)
      }
      g.strokeStyle=r===180?'#fffbf7':color
      g.globalAlpha=r===151?.48:.23
      g.lineWidth=r===151?.94:.6
      g.stroke()
    }
    g.globalAlpha=1
    for (const [a0,jitter,dy,light] of s.dust) {
      const a=a0+turn*1.8
      if ((sin(a)>=0)!==front) continue
      const wave=sin(13*a+t*2.7)+sin(27*a-t*3.4)*.59
      const [x,y]=point(a,209+wave*(2.5+high*5)+jitter)
      stamp(x,y+dy,light<.3?2:light<.7?3:4,8+14*light+6*cos(a*8-t*2)+high*9,4+light*3.5)
    }
    for (const [start,len] of notes) {
      const a=turn+TAU*start/32
      const on=(phase*32-start+32)%32<len
      const width=(on?12:8.7)+mid*2.5
      const r=180+sin(start*1.8)*3
      // Split at pi, including notes that cross the horizon.
      const u=((a-offset)%TAU+TAU)%TAU
      const from=u>PI?u-TAU:u
      const lo=max(0,from), hi=min(PI,from+TAU*len/32)
      if (hi<=lo) continue
      const count=Math.ceil((hi-lo)*52)
      g.beginPath()
      for (let i=0;i<=count;i++) {
        const a=offset+ramp(lo,hi,i/count)
        const [x,y]=point(a,r-width)
        if(i) g.lineTo(x,y)
        else g.moveTo(x,y)
        if(!(i%3)) {
          const [sx,sy]=point(a,r)
          glow(sx,sy,on?31:24,on?.82:.48,s.white)
        }
      }
      for (let i=count;i>=0;i--) {
        const [x,y]=point(offset+ramp(lo,hi,i/count),r+width)
        g.lineTo(x,y)
      }
      g.closePath()
      g.fillStyle=on?'#fff':'#fffdf7'
      g.globalAlpha=on?1:.81+.12*cos(start*3+t)
      g.fill()
      g.globalAlpha=1
      for (let i=0;i<=count;i++) {
        const a=offset+ramp(lo,hi,i/count)
        for(let band=-1;band<=1;band++){
          const [x,y]=point(a,r+band*width)
          stamp(x,y,4,30+mid*3,6.6)
        }
      }
    }
    const cursor=turn+phase*TAU
    if ((sin(cursor)>=0)===front) {
      const [x,y]=point(cursor,180)
      flare(x,y,6+high*3,.95)
    }
    g.restore()
  }

  ring(false)
  g.save()
  g.rotate(lean)
  const aura=g.createRadialGradient(0,0,R*.89,0,0,R*1.48)
  aura.addColorStop(0,color+'9e')
  aura.addColorStop(.21,color+'48')
  aura.addColorStop(.49,color+'0e')
  aura.addColorStop(1,color+'00')
  g.fillStyle=aura
  g.globalAlpha=.6+.35*bass
  g.fillRect(-R*1.48,-R*1.48,R*2.96,R*2.96)
  g.globalAlpha=1
  const face=g.createRadialGradient(-R*.73,-R*.73,0,-R*.47,-R*.44,R*1.35)
  face.addColorStop(0,color+'a0')
  face.addColorStop(.34,color+'26')
  face.addColorStop(.68,color+'0c')
  face.addColorStop(.95,color+'00')
  g.fillStyle='#030204'
  g.beginPath();g.arc(0,0,R,0,TAU);g.fill()
  g.fillStyle=face;g.fill()

  // Parametric front hemisphere. Subdivide the meridians into lit ridges
  // and a recessed, darker seam. The slow shear and ripples are independent
  // of the camera so the silhouette breathes as the globe rotates.
  const meridians=28
  const step=TAU/meridians
  const amplitude=relief*(.65+mid*.66+kick*.59)
  for(let j=0;j<s.latitude.length;j++) {
    const [phi,v,rr]=s.latitude[j]
    const shift=yaw+twist*v+.08*sin(phi*4+t)*amplitude
    const first=Math.ceil((-.5*PI-shift)/step)
    const wave=sin(phi*9-1.6*t)
    for(let i=first;i<first+meridians/2;i++) {
      const a=i*step+shift
      const z=cos(a)*rr
      const x=sin(a)*rr
      const edge=1-z, rim=edge*edge*edge
      const sun=clamp((-.78+light)*x-v*.64+.42)
      const ripple=sin(i*3.13+phi*6+t*1.5)
      const r=R+amplitude*(wave*1.8+ripple*4.3)
      const gleam=max(0,cos(a*3+phi+t*2.1))
      const b=3+sun*22+rim*12+gleam**8*(3+mid*7)
      const d=6.1+sun*1.6+rim*.85
      const X=x*r, Y=v*r
      stamp(X-3*z,Y,3,b*.35,d*.84)
      stamp(X,Y,b>16?5:b>10?4:3,b,d)
      if (b>16 && j%3===0) glow(X,Y,9+.8*ripple,.07+.22*sun)
      if(j%2===0) stamp(X+z*6,Y+1,7,b*.46,5.6)
    }
  }

  // The rim is a string of beacons, with an irregular skyline driven by mids.
  for (let i=0;i<384;i++){
    const a=TAU*i/384, u=a-yaw*.61
    const lit=clamp(.47-.47*sin(a)-.36*cos(a))
    const spire=(.5+.5*cos(u*34))**4
    const height=spire*amplitude*(7+sin(7*u+t)*3+sin(19*u-t)*3)
    const r=R+height+sin(u*10+t)*amplitude
    const x=r*cos(a), y=r*sin(a)
    const b=14+17*lit+high*5
    stamp(x,y,i%3?3:5,b,5.8+lit*2)
    if(height>2) {
      stamp(x*.974,y*.974,4,b*.8,6)
      stamp(x*.95,y*.95,7,b*.7,6)
    }
    if (!(i%5)) glow(x,y,9+lit*6,.16+lit*.37)
  }
  flare(-R*.71,-R*.704,4.6+bass*2,.93)
  g.restore()
  ring(true)
  g.restore()
}
