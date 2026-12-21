// The same flared, seven-point silhouette as the Studio crown, typeset in 3D.
const tau = 2 * Math.PI
// Cell offsets in the atlas. Build it once per colour instead of calling
// fillText thousands of times on every audio frame.
const glyphs = " .:+=x*#%@"
const atlases = new WeakMap()

function letters(canvas, color, size) {
  const saved = atlases.get(canvas)
  if (saved && saved.size === size && saved.color === color) return saved
  const sheet = document.createElement('canvas')
  sheet.width = glyphs.length * size
  sheet.height = 32 * size
  const ctx = sheet.getContext('2d')
  ctx.font = 'bold ' + Math.round(size*.91) + 'px monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const rgb = color.slice(1).match(/../g).map(s => parseInt(s,16))
  for (let i=0;i<32;i++) {
    const lit = Math.max(0, (i-17)/14)
    const gain = Math.min(1, (i+1)/18)
    ctx.fillStyle = 'rgb(' + rgb.map(c=>Math.round(gain*c*(1-lit)+255*lit)).join(',') + ')'
    for (let j=1;j<glyphs.length;j++) ctx.fillText(glyphs[j], (j+.5)*size, (i+.53)*size)
  }
  const atlas = {size, color, sheet}
  atlases.set(canvas,atlas)
  return atlas
}

export function drawCrown(canvas,{time=0,pointer,color="#ff721b",playing,energy=0,progress=.5,spin=0,reduced}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = Math.round(canvas.clientWidth*dpr), h = Math.round(canvas.clientHeight*dpr)
  if (!w || !h) return
  if (canvas.width!==w) canvas.width=w
  if (canvas.height!==h) canvas.height=h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const s = Math.min(w/506,h/343)
  const {size,sheet} = letters(canvas,color,Math.max(14,Math.round(s*12)))
  const t = reduced ? 0 : time
  const pulse = playing && !reduced ? energy : 0
  ctx.clearRect(0,0,w,h)
  ctx.save()
  ctx.translate(w*.5,h*.53+s*5*Math.sin(t*1.6))
  ctx.scale(s,s)
  const glow = ctx.createRadialGradient(0,0,0,0,0,156)
  glow.addColorStop(0,color)
  glow.addColorStop(1,color+'00')
  ctx.globalAlpha = playing ? .18+pulse*.17 : .09
  ctx.fillStyle = glow
  ctx.scale(1.56,1)
  ctx.fillRect(-156,-156,312,312)
  ctx.scale(1/1.56,1)
  ctx.globalAlpha = 1
  const tilt=-.083+.033*Math.sin(t*.86)
  ctx.rotate(tilt)
  const dx=pointer ? pointer.x*w/s : 0
  const dy=pointer ? pointer.y*h/s-5*Math.sin(t*1.6) : 0
  const mx=dx*Math.cos(tilt)+dy*Math.sin(tilt)
  const my=dy*Math.cos(tilt)-dx*Math.sin(tilt)
  const sweep = reduced ? .5 : progress
  const yaw = .14*Math.sin(t*.69)+.66*(sweep-.5)+.21*spin
  const pitch = -.085+.045*Math.sin(t*.8)-.035*Math.abs(spin)
  const light = Math.sin(t*1.18)*1.3
  function stamp(x,y,id,brightness,d=10) {
    if (pointer && !reduced) {
      const px=x-mx,py=y-my, repel=Math.max(0,1-(px*px+py*py)/3600)**2
      x+=px*.45*repel; y+=py*.45*repel; d*=1+.64*repel
    }
    ctx.drawImage(sheet,id*size,Math.max(0,Math.min(31,Math.round(brightness)))*size,size,size,x-d*.5,y-d*.5,d,d)
  }
  for (let i=0;i<60;i++) {
    const f = (i*.618034+t*.085)%1
    const x = 225*Math.sin(i*37+t*.17)
    const y = 116-259*f
    const a = Math.sin(Math.PI*f)
    stamp(x,y,i%9===0?3:1,a*(playing?16:9),10+5*a)
  }
  // Draw the far wall before the front. Each column carries its own relief.
  for (let side=0;side<2;side++) {
    for (let i=0;i<140;i++) {
      const theta = tau*i/140
      const x = Math.sin(theta+yaw), z = Math.cos(theta+yaw)
      if (side ? z<=0 : z>0) continue
      const u = Math.min(i%20,20-i%20)/10
      const cusp = Math.pow(1-u,1.52)
      const wave = playing && !reduced ? Math.pow(.5+.5*Math.cos(t*3.1-theta*2),4) : 0
      const peak = 112+cusp*(90+24*Math.cos(theta)+pulse*(6+5*wave))
      const flare = Math.pow(Math.max(0,Math.cos(theta+yaw-light)),20)
      const strength = .28+.3*Math.min(1,Math.max(0,5*z+.5))+.42*Math.max(0,z)
      const shine = strength*(5*flare+(playing?2+pulse*4+wave*5:0))
      const ruby = Math.abs((i+5)%10-5)
      for (let j=0;j<=30;j++) {
        const f = Math.max(0,j-7)/23
        const height = j<7 ? j*6 : 42+(peak-42)*f
        const r = 161-7*Math.sin(Math.PI*f)+f*f*(34+32*cusp)+(j===0||j===7?4:0)
        const px = x*r, py = 109-height+pitch*r*z
        let id, value
        if (j===0 || j===7 || j===30) {
          id = j===30 ? 6 : 4
          value = 27
        } else if (j<7) {
          const diamond = ruby/3.5+Math.abs(j-3.5)/2.75
          if (diamond<.7) {id=9; value=20+(j<4?5:-5)}
          else if (diamond<1.17) {id=3; value=26}
          else {id=1; value=12}
        } else {
          const facet = u*1.8+Math.abs(f-.60)*2.65
          const v = Math.cos(u*tau+f*.9)
          value = 10+6*v+f*6
          id = v>.6 ? 3 : v>0 ? 2 : 1
          if (facet<.72) {id=i%20<10?8:5;value=i%20<10?17:11}
          else if (facet<.94) {id=6;value=24}
          if (u===0 || j===9 || j===28) {id=1;value=27}
        }
        stamp(px,py,id,value*strength+shine,j===30?12:10)
      }
      if (u===0) {
        const py = 109-peak+pitch*227*z
        const px = x*227
        const flash = Math.pow(Math.max(0,Math.sin(t*3+i)),8)
        stamp(px,py-4,6,30*strength+shine,21+flash*6)
        stamp(px,py-15,3,22*strength+shine,10+flash*7)
      }
    }
  }
  ctx.restore()
}
