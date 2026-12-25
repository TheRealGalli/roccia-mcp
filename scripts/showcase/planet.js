// Orthographic planet in a perspective ring. The longitude and latitude samples
// are typeset in a tiny reusable atlas so the phone never draws text per star.
const TAU = Math.PI * 2
const { sin, cos, abs, min, max, pow, round, PI } = Math
const MERIDIANS_PER_RADIAN = 80 / TAU
const cache = new WeakMap()
const glyphs = ['.',':','+','x','#','@','*','·']
const modes = [
  // ring inclination, pitch, axial tilt, twist, towers, satellite orbit, radius
  [-.24, .26, .13,  .84, .70, .12, 108],
  [ .24, .34,-.38, -.14, .93, .69, 103],
  [-.40, .17, .41, 1.75, 1.2, .37,  99],
  [ .04, .50, .74,-1.16, .23, .95, 106]
]
const palette = ['#ff8b38','#59c4ff','#ff6a62','#be96ff']
const clamp = x => min(1,max(0,x))
const ramp = (a,b,f) => a+(b-a)*f

function atlas(hex) {
  const img = document.createElement('canvas'), n=18
  img.width=glyphs.length*n
  img.height=32*n
  const g=img.getContext('2d')
  g.font='bold 17px monospace'
  g.textAlign='center'
  g.textBaseline='middle'
  const rgb=hex.slice(1).match(/../g).map(s=>parseInt(s,16))
  for (let i=0;i<32;i++) {
    g.fillStyle='rgb('+rgb.map(c=>round(clamp((i+1)/17)*ramp(c,255,clamp((i-14)/17)))).join(',')+')'
    for (let j=0;j<glyphs.length;j++) g.fillText(glyphs[j],(j+.5)*n,(i+.54)*n)
  }
  return img
}

function sparkSprite(hex) {
  const img = document.createElement('canvas')
  img.width=img.height=64
  const g=img.getContext('2d')
  const grad=g.createRadialGradient(32,32,0,32,32,32)
  grad.addColorStop(0,'#fff')
  grad.addColorStop(.08,hex+'c2')
  grad.addColorStop(.28,hex+'30')
  grad.addColorStop(1,hex+'00')
  g.fillStyle=grad
  g.fillRect(0,0,64,64)
  return img
}

function scene(color,index,time) {
  let n=7011
  const random=()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296)
  const stars=Array.from({length:235},()=>[random()-.5,random()-.5,random(),random()*TAU])
  // The hemisphere is sampled on a regular grid. Its latitude does not change.
  const latitude=Array.from({length:53},(_,i)=>{
    const phi=PI*((i+1)/54-.5)
    return [phi,sin(phi),cos(phi)]
  })
  const skyline=Array.from({length:106},(_,i)=>[
    i/106*TAU, random()**2*.72+.24, .32+random()*.29, random()*TAU
  ])
  return {stars,skyline,latitude,atlas:atlas(color),spark:sparkSprite(color),color,
    pose:modes[index].slice(),last:time,bass:0,mid:0,high:0,px:0,py:0}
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
  const dpr=min(2,window.devicePixelRatio||1)
  const w=round(canvas.clientWidth*dpr), h=round(canvas.clientHeight*dpr)
  if (!w || !h) return
  const g=canvas.getContext('2d')
  if (!g) return
  if (canvas.width!==w) canvas.width=w
  if (canvas.height!==h) canvas.height=h
  index=modes[index]?index:0
  color=/^#[\da-f]{6}$/i.test(color)?color:palette[index]
  const t=reduced ? 0 : time
  let s=cache.get(canvas)
  if (!s) { s=scene(color,index,t); cache.set(canvas,s) }
  if (reduced && s.staticFrame && s.color===color && s.staticFrame[0]===index &&
      s.staticFrame[1]===w && s.staticFrame[2]===h) return
  s.staticFrame=reduced ? [index,w,h] : null
  const dt=min(.12,max(.001,t-s.last))
  s.last=t
  if (s.color!==color) {
    s.color=color
    s.atlas=atlas(color)
    s.spark=sparkSprite(color)
  }
  const ease=reduced?1:1-Math.exp(-dt*7)
  const active=playing&&!reduced
  for (let i=0;i<s.pose.length;i++) s.pose[i]=ramp(s.pose[i],modes[index][i],ease)
  function envelope(val,input) {
    const target=active?clamp(input??energy):0
    return reduced?0:ramp(val,target,1-Math.exp(-dt*(target>val?36:8)))
  }
  s.bass=envelope(s.bass,bands?.[0])
  s.mid=envelope(s.mid,bands?.[1])
  s.high=envelope(s.high,bands?.[2])
  s.px=ramp(s.px,reduced?0:pointer?.x||0,ease)
  s.py=ramp(s.py,reduced?0:pointer?.y||0,ease)
  if (reduced) {spin=0;progress=.5;position=0}
  const {bass,mid,high,px,py}=s
  const [roll,pitch,tilt,twist,density,orbit,radius]=s.pose
  const R=radius*(1+bass*.053)
  const scale=min(w/482,h/299)
  const yaw=t*.103+px*.43+.39*progress+spin*.32
  const lean=tilt+.11*sin(t*.4)+py*.25
  const light= .34*sin(t*.67)+px*.34
  const turns=position*136/60/8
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
  function glow(x,y,r,alpha) {
    g.globalAlpha=clamp(alpha)
    g.drawImage(s.spark,x-r,y-r,2*r,2*r)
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

  for (const [x,y,z,q] of s.stars) {
    const X=x*w/scale + (sin(.23*t+q)+px*3)*z*4
    const Y=y*h/scale + (cos(.29*t+q)+py*3)*z*5
    const b=(.5+.5*sin(q*3+t*1.4))*(.8+high)
    if(z>.977) flare(X,Y,1.6+b*.9,.27+b*.38)
    else stamp(X,Y,z>.77?2:7,(5+10*z+b*6)*(1-abs(x)),4+4*z)
  }
  const angle=roll+sin(t*.66)*.034+.21*spin+py*.12
  const vertical=pitch+.037*sin(t*.5)+py*.11
  const turn=-.067*t-.3*spin+.1*px
  // Perspective expansion on the near side keeps the two paths visibly separate.
  function ring(front) {
    g.save()
    g.rotate(angle)
    function point(a,r) {
      const z=sin(a), near=1/(1-z*.102)
      return [cos(a)*r*near,z*r*vertical*near,near]
    }
    const offset=front?0:PI
    for (const r of [163,179,202]) {
      g.beginPath()
      for (let i=0;i<=68;i++) {
        const [x,y]=point(offset+PI*i/68,r)
        if (!i) g.moveTo(x,y); else g.lineTo(x,y)
      }
      g.strokeStyle=color
      g.globalAlpha=(r===179?.65:.27)+(front?.1:0)
      g.lineWidth=r===179?1.1:.7
      g.stroke()
    }
    g.globalAlpha=1
    for (let i=0;i<150;i++) {
      const a=offset+PI*i/150
      const wave=sin(13*a+t*2.7)+sin(27*a-t*3.4)*.59
      const [x,y]=point(a,209+wave*(2.5+high*5))
      stamp(x,y,i%3===0?2:0,9+6*cos(a*8-t*2)+high*10,8)
    }
    for (const [start,len] of notes) {
      const a=turn+TAU*(start+len*.5)/32
      const on=(phase*32-start+32)%32<len
      const width=(on?16:10)+mid*5
      for(let j=0;j<len*10;j++){
        const s0=a+(j/10-len*.5)*TAU/32
        if ((sin(s0)>=0)!==front) continue
        const [x,y,k]=point(s0,182+1.6*sin(start*1.8))
        const size=k*width
        if (j%3===0) glow(x,y,size*1.6,on?.62:.39)
        stamp(x,y,j%3?4:5,(on?31:26)+mid*6+.9*sin(start),size)
      }
    }
    const cursor=turn+phase*TAU
    if ((sin(cursor)>=0)===front) {
      const [x,y]=point(cursor,182)
      flare(x,y,6+high*3,.95)
    }
    g.restore()
  }

  // Counter-rotating, inclined dust belt; the far half disappears behind the globe.
  function dust(front) {
    g.save()
    g.rotate(-roll*.65+orbit*.74)
    for (let i=0;i<145;i++) {
      const a=TAU*i/145+t*.12, z=sin(a)
      if ((z>=0)!==front) continue
      const r=146+5*cos(a*7-t*.9)+8*sin(i*116.32)
      const x=cos(a)*r, y=z*r*(.26+orbit*.28)
      if (i%43===0) flare(x,y,2.4+high*2,.7)
      else stamp(x,y,i%4===0?2:7,5+orbit*(9+high*9),8)
    }
    g.restore()
  }
  ring(false)
  dust(false)
  g.save()
  g.rotate(lean)
  const aura=g.createRadialGradient(0,0,R*.89,0,0,R*1.46)
  aura.addColorStop(0,color+'88')
  aura.addColorStop(.23,color+'38')
  aura.addColorStop(1,color+'00')
  g.fillStyle=aura
  g.globalAlpha=.58+.37*bass
  g.fillRect(-R*1.46,-R*1.46,R*2.92,R*2.92)
  g.globalAlpha=1
  const face=g.createRadialGradient(-R*.73,-R*.73,0,-R*.47,-R*.44,R*1.35)
  face.addColorStop(0,color+'ae')
  face.addColorStop(.42,color+'15')
  face.addColorStop(.91,'#000')
  g.fillStyle='#030202'
  g.beginPath();g.arc(0,0,R,0,TAU);g.fill()
  g.fillStyle=face;g.fill()
  // Sample the front hemisphere using parametrised meridians. The twist
  // changes with the beat; near the poles the engraving becomes a solid rim.
  for(let j=1;j<54;j++) {
    const [phi,v,rr]=s.latitude[j-1]
    const shift=yaw+twist*v+.08*sin(phi*4+t)*mid
    const first=Math.ceil((-.5*PI-shift)*MERIDIANS_PER_RADIAN)
    for(let i=first;i<first+40;i++){
      const a=i/MERIDIANS_PER_RADIAN+shift, z=cos(a)
      const x=sin(a)*rr
      const edge=1-z*rr, rim=edge*edge*edge
      const sun=clamp((-.78+light)*x-v*.66+.32)
      const rib=i%4===0, tick=j%9===1
      if (!rib && !tick && (j%2 || sun+rim<.27)) continue
      const b=(rib?9:tick?5:1.7)+sun*(rib?24:8)+rim*10
      const m=max(0,cos(a*3+phi+t*2.1)), shine=m*m*m*m*m*m
      const d=(rib?7.65:5.7)+sun*1.6
      stamp(x*R,v*R,rib?(j%3===0?5:3):tick?1:7,b*(1-orbit*.43)+shine*mid*9,d)
    }
  }
  // Faceted buildings straddle the horizon; floors and beacons respond
  // independently of the kick. Never invoke font layout inside this loop.
  for(const [a,f,width,q] of s.skyline){
    const u=a+yaw*.39
    const district=pow(clamp(.5+.5*cos(4*a+q*.17)),2)
    const lit=.54+.46*cos(u-.25)
    const h=(2+f*district*28)*density*(.72+mid*.46)
    const span=width*TAU*R/s.skyline.length
    const bright=clamp(.24+.54*sin(t*2.5+q+u*5)+mid*.84)
    g.save()
    g.rotate(u)
    g.fillStyle='#080604'
    g.fillRect(-span,-R-h,span*2,h+2)
    g.fillStyle=color
    g.globalAlpha=.34+.41*lit
    g.fillRect(-span,-R-h,span*2,.85)
    g.fillRect(-span,-R-h,.7,h)
    g.globalAlpha=1
    for(let y=2;y<h-1;y+=2.7) {
      const v=sin(5*y+q+u)
      if (v>-.27) stamp(v*span*.45,-R-y,7,9+bright*19,6.4)
    }
    if(f>.69&&district>.55) flare(0,-R-h,1.26+bright*1.7,.67)
    g.restore()
  }
  for (let i=0;i<244;i++){
    const a=TAU*i/244, r=R-.9
    const b=16-8*sin(a)-6*cos(a)
    stamp(r*cos(a),r*sin(a),i%4?3:6,b+high*6,7)
    if (!(i%5)) glow(r*cos(a),r*sin(a),9,.09+b*.009)
  }
  flare(-R*.71,-R*.704,4.6+bass*2,.93)
  g.restore()
  dust(true)
  ring(true)
  g.restore()
}
