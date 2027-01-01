import {labView} from './review-lab.js?v=8cf9e9e43a0620'
// Explanatory inline-four, dimensions in mm. No files, network or engine dependency.
// Four ideal strokes and displacement: NASA Glenn, "Internal Combustion Engine
// – Otto Cycle" and "Bore and Stroke". No combustion or pressure solver.
const rad = Math.PI / 180, bore = 86, r = 43, rod = 146, compression = 11
const swept = Math.PI * bore ** 2 / 4 * (2 * r) / 1000
const deck = rod + r + 30 + 2 * r / (compression - 1)
const order = [0, 540, 180, 360] // crank delay per cylinder for 1,3,4,2
const phases = ['#89dcff', '#fff3be', '#ff7117', '#d2bdff']
const wrap = n => ((n % 720) + 720) % 720
function stroke(angle, cylinder) {
  const local = wrap(angle - order[cylinder]), phase = Math.floor(local / 180)
  const pin = r * Math.sin(local * rad), height = r * Math.cos(local * rad)
  const wrist = height + Math.sqrt(rod * rod - pin * pin)
  const drop = rod + r - wrist
  return {local, phase, pin, height, wrist, drop, tilt: -Math.asin(pin / rod),
    volume: swept * (drop / (2 * r) + 1 / (compression - 1))}
}

// Sample rigid parts in their own local coordinate systems once. Keep the
// sample positions and normals attached to the part as the assembly turns.
function parts() {
  const all = {}
  let points
  const part = name => { points = []; all[name] = points }
  // [axial position, radius, material of band to next row]
  function lathe(profile, axisX = false, x = 0, y = 0, z = 0, spacing = 1.15) {
    for (let i = 1; i < profile.length; i++) {
      const [a, radius, mat] = profile[i - 1], [b, end] = profile[i]
      const dr = end - radius, da = b - a, len = Math.hypot(dr, da)
      const rows = Math.ceil(len / spacing)
      for (let j = 0; j < rows; j++) {
        const h = a + da * j / rows, rr = radius + dr * j / rows
        const n = Math.max(1, Math.ceil(2 * Math.PI * rr / spacing))
        for (let k = 0; k < n; k++) {
          const t = (k + (j % 2) * .5) * 2 * Math.PI / n
          const c = Math.cos(t), s = Math.sin(t)
          if (axisX) points.push(x + h, y + rr * c, z + rr * s, -dr / len, da * c / len, da * s / len, mat)
          else points.push(x + rr * c, y + h, z + rr * s, da * c / len, -dr / len, da * s / len, mat)
        }
      }
    }
  }
  function disk(x, y, z, width, radius, mat = 0) {
    const d = width / 2
    lathe([[-d,0,mat],[-d,radius-1,1],[1-d,radius,mat],[d-1,radius,1],[d,radius-1,mat],[d,0]], true, x, y, z)
  }
  part('shaft')
  disk(0, r, 0, 34, 17)
  for (const sign of [-1,1]) {
    disk(sign*41, 0, 0, 20, 19)
    disk(sign*25, r, 0, 16, 22, 2)
    disk(sign*25, 16, 0, 16, 24, 2)
    disk(sign*25, -19, 0, 16, 40, 2)
    disk(sign*34, -26, 0, 3, 21, 0)
    disk(sign*36, -26, 0, 3, 10, 2)
  }
  part('flange')
  disk(0,0,0,10,37,2)
  disk(-7,0,0,6,29)
  disk(-11,0,0,4,14,2)
  for(let i=0;i<8;i++) disk(-12,21*Math.cos(i*Math.PI/4),21*Math.sin(i*Math.PI/4),5,4,1)
  part('rod')
  lathe([[0,15,0],[24,14,0],[34,10,0],[rod-22,8,0],[rod,11]],false,0,0,0,.9)
  for (const side of [-1,1]) {
    lathe([[18,3,1],[rod-11,2]], false,0,0,side*9)
    lathe([[-18,4,1],[1,4,0],[10,4]],false,0,0,side*22)
  }
  disk(0,0,0,25,24)
  disk(0,0,0,28,18,2)
  disk(0,0,0,30,15,1)
  disk(0,rod,0,22,14)
  part('piston')
  lathe([[-22,39,1],[-22,41,1],[-20,42,0],[8,42,2],[9,41,2],[12,41,1],[13,42.7,0],
    [16,42.7,2],[16,41,2],[19,41,1],[20,42.7,0],[22,42.7,2],[22,41,2],[25,41,1],
    [26,42.7,0],[29,42.7,1],[30,41,0],[30,33,2],[27,29,0],[27,0]])
  disk(0,0,0,86,10,2)
  disk(0,0,0,88,7,0)
  part('valve')
  lathe([[-2,0,0],[-2,14,1],[0,16,0],[3,12,2],[6,3,1],[39,3,0],[39,8,1],[43,8,0],[43,0]])
  part('sleeve')
  lathe([[68,44,2],[deck,44,0],[deck+1,43,2],[68,43]],false,0,0,0,3.8)
  part('lip')
  lathe([[0,44,3],[2,44,3],[2,42]],false,0,0,0,.8)
  part('gas')
  // Reference chamber 1 unit high, stretched between the piston and head.
  lathe([[0,40,4],[84,40]],false,0,0,0,3)
  for (const key of Object.keys(all)) all[key] = new Float32Array(all[key])
  return all
}

const pack = (red, green, blue) => Math.min(255,red) | Math.min(255,green)<<8 | Math.min(255,blue)<<16 | 0xff000000
function metal() {
  const table = new Uint32Array(128*128*3)
  for(let i=0;i<128*128;i++) {
    const x=(i%128-64)/64, y=((i>>7)-64)/64, z=Math.sqrt(Math.max(0,1-x*x-y*y))
    const strip = Math.exp(-((x+.42*z-.3*y)**2)*55)
    const fill = Math.max(0, .74*y + .36*z - .5*x)
    const rim = (1-z)**3
    const light = 25 + 106*fill + 98*strip + 84*rim
    const warm = 164*Math.exp(-((x-.81+.25*y)**2)*110)+76*rim
    for(let m=0;m<3;m++) {
      const intensity = light * [1,1.58,.44][m]
      table[m*16384+i] = pack(intensity+warm,intensity*1.04+warm*.43,intensity*1.14+warm*.11)
    }
  }
  return table
}

// Orthographic projection. A bounded depth buffer occludes rear surfaces even
// at end-on camera angles. Render on input only when paused.
function rig(canvas, it) {
  const ctx=canvas.getContext('2d',{alpha:false}), shapes=parts(), colors=metal()
  let image, pixels, depth
  const gasColors=phases.map(hex=>pack(...hex.slice(1).match(/../g).map(s=>parseInt(s,16))))
  return (states, selected, yaw, pitch, spread, sleeve) => {
    const dpi=Math.min(devicePixelRatio||1,1.5,1380/Math.max(1,canvas.clientWidth))
    const w=Math.round(canvas.clientWidth*dpi), h=Math.round(canvas.clientHeight*dpi)
    if(!w||!h) return
    if(!image||w!==image.width||h!==image.height) {
      canvas.width=w; canvas.height=h
      image=ctx.createImageData(w,h)
      pixels=new Uint32Array(image.data.buffer)
      depth=new Float32Array(w*h)
    }
    pixels.fill(0xff000000)
    depth.fill(-Infinity)
    const a=Math.cos(yaw), b=Math.sin(yaw), c=Math.cos(pitch), d=Math.sin(pitch)
    const width=445+92*spread, height=350+80*spread
    const scale=.94*Math.min(w/(width*Math.abs(a)+146*Math.abs(b)),h/(height*c+Math.abs(d)*(width*Math.abs(b)+146*Math.abs(a))))
    const cy=102+40*spread
    const project=(x,y,z)=>[w/2+scale*(a*x+b*z),h/2-scale*(c*(y-cy)-d*(a*z-b*x)),c*(a*z-b*x)+d*(y-cy)]
    function draw(key, x, y, z, rotation=0, accent=0, stretch=1) {
      const coords=shapes[key], [u,v,t]=project(x,y,z), cs=Math.cos(rotation), sn=Math.sin(rotation)
      const ay=b*sn, az=b*cs, bx=d*b, by=c*cs-d*a*sn, bz=-c*sn-d*a*cs
      const cx=-c*b, dy=d*cs+c*a*sn, dz=c*a*cs-d*sn
      const step=key==='sleeve'||key==='gas'?1:Math.min(4,Math.max(2,Math.ceil(scale*1.18)))
      const pad=step>>1
      for(let i=0;i<coords.length;i+=7) {
        const nx=coords[i+3],ny=coords[i+4],nz=coords[i+5]
        if(cx*nx+dy*ny+dz*nz<-.035 && key!=='lip' && key!=='sleeve') continue
        const X=coords[i],Y=coords[i+1]*stretch,Z=coords[i+2]
        const px=Math.round(u+scale*(a*X+ay*Y+az*Z))-pad
        const py=Math.round(v-scale*(bx*X+by*Y+bz*Z))-pad
        if(px<0||py<0||px+step>w||py+step>h) continue
        const dist=t+cx*X+dy*Y+dz*Z
        const sx=64+Math.round(63*(a*nx+ay*ny+az*nz))
        const sy=64+Math.round(63*(bx*nx+by*ny+bz*nz))
        const kind=coords[i+6], ink=kind>=3?accent:colors[kind*16384+sy*128+sx]
        for(let j=0;j<step;j++) {
          let index=(py+j)*w+px
          for(let k=0;k<step;k++,index++) if(dist>=depth[index]) {
            depth[index]=dist; pixels[index]=ink
          }
        }
      }
    }
    for (let i=0;i<4;i++) {
      const s=states[i], x=(i-1.5)*(102+30*spread)
      const head=deck+80*spread, piston=s.wrist+42*spread
      draw('shaft',x,0,0,s.local*rad)
      if(!i) draw('flange',x-56,0,0,s.local*rad)
      draw('rod',x,s.height+9*spread,s.pin,s.tilt)
      draw('piston',x,piston,0)
      draw('lip',x,piston+9,0,0,i===selected?gasColors[s.phase]:0xff443931)
      if(sleeve) draw('sleeve',x,80*spread,0)
      const color=gasColors[s.phase]
      draw('lip',x,head,0,0,color)
      if(!spread) draw('gas',x,piston+30,0,0,color,(head-piston-30)/84)
      for(const side of [-1,1]) {
        const opening=(side<0?s.phase===0:s.phase===3)?9*Math.sin((s.local%180)*rad)**2:0
        draw('valve',x+side*19,head-opening,0)
      }
    }
    ctx.putImageData(image,0,0)
    // Restrained light on the chamber corresponding to the selected cylinder.
    const s=states[selected], x=(selected-1.5)*(102+30*spread)
    const [u,v]=project(x,s.wrist+42*spread+32,0)
    const radius=60*scale
    const light=ctx.createRadialGradient(u,v,0,u,v,radius)
    light.addColorStop(0,phases[s.phase]+'36')
    light.addColorStop(1,phases[s.phase]+'00')
    ctx.fillStyle=light
    ctx.fillRect(u-radius,v-radius,radius*2,radius*2)
    if (spread && w/dpi >= 510 && h/dpi >= 230) {
      const labels=it?['VALVOLE','PISTONE','BIELLA','ALBERO']:['VALVES','PISTON','ROD','CRANKSHAFT']
      const targets=[project(x-19,deck+96,0),project(x,s.wrist+42,0),
        project(x,(s.wrist+s.height)/2+9,s.pin/2),project(x,s.height,s.pin)]
      const left = u < w/2
      ctx.font=(11*dpi)+'px RocciaMono, monospace'
      ctx.textAlign=left?'left':'right'
      ctx.textBaseline='middle'
      ctx.strokeStyle='#ff7117a6'
      ctx.lineWidth=dpi
      targets.forEach(([px,py],index)=>{
        const row=(.14+index*.24)*h
        const end=left?86*dpi:w-86*dpi
        ctx.beginPath()
        ctx.moveTo(px,py)
        ctx.lineTo((px+end)/2,row)
        ctx.lineTo(end,row)
        ctx.stroke()
        ctx.fillStyle='#ff7117'
        ctx.fillRect(px-2*dpi,py-2*dpi,4*dpi,4*dpi)
        ctx.fillStyle='#000d'
        ctx.fillRect(left?0:end,row-10*dpi,86*dpi,20*dpi)
        ctx.fillStyle='#fff3be'
        ctx.fillText(labels[index],left?6*dpi:w-6*dpi,row)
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
        <button data-shell aria-pressed="false">${t('Canne','Liners')}</button>
        <button data-spread aria-pressed="false">${t('Esploso','Explode')}</button>
        <button data-graph>${t("Grafico","Chart")}</button>
        <button data-reset title="${t('Ripristina vista','Reset view')}" aria-label="${t('Ripristina vista','Reset view')}">↺</button>
      </div>
      <canvas tabindex="0" aria-label="${t('Motore in sezione. Ruota con le frecce.','Engine cutaway. Rotate with arrow keys.')}"></canvas>
      <div class="r4-hint">↔ &nbsp; ${hint}</div>
    </div>
    <div class="r4-data">
      <div>${t('Cilindro','Cylinder')}</div>
      <div class="r4-picks">${order.map((_,i)=>`<button data-index="${i}">0${i+1}</button>`).join('')}</div>
      <h2></h2>
      <p></p>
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
  const initialYaw=.49, initialPitch=.22
  let yaw=initialYaw, pitch=initialPitch, angle=412, selected=0, sleeve=false, spread=false
  let playing=false, previous=0, animation=0, drag, lastPhase=-1
  const fmt=new Intl.NumberFormat(it?'it-IT':'en-US',{maximumFractionDigits:1,minimumFractionDigits:1})
  function paint() {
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
      one('p').textContent=notes[s.phase]
      picks.forEach((b,i)=>{
        const id=states[i].phase
        b.style.setProperty('--ink',phases[id])
        b.setAttribute('aria-pressed',String(i===selected))
        b.title=titles[id]
      })
      jumps.forEach((b,i)=>b.setAttribute('aria-current',String(stroke(i*180,selected).phase===s.phase)))
    }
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
    previous=0
    if(playing) animation=requestAnimationFrame(tick)
  }
  play.onclick=()=>run(!playing)
  slider.oninput=()=>{run(false);angle=Number(slider.value);paint()}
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
  one('[data-shell]').onclick=e=>{sleeve=!sleeve;e.currentTarget.setAttribute('aria-pressed',String(sleeve));paint()}
  one('[data-spread]').onclick=e=>{spread=!spread;e.currentTarget.setAttribute('aria-pressed',String(spread));paint()}
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch}
  }
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId) return
    yaw=drag.yaw+(e.clientX-drag.x)*.009
    pitch=limitPitch(drag.pitch+(e.clientY-drag.y)*.009)
    if(!playing) paint()
  }
  canvas.onlostpointercapture=()=>{drag=null}
  canvas.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return
    e.preventDefault();e.stopPropagation()
    if(e.key==='ArrowLeft'||e.key==='ArrowRight') yaw+=e.key==='ArrowLeft'?-.13:.13
    else pitch=limitPitch(pitch+(e.key==='ArrowUp' ? .13 : -.13))
    paint()
  }
  one('[data-graph]').onclick=()=>{
    run(false)
    const points=Array.from({length:721},(_,deg)=>stroke(deg,selected))
    const graph=labView({schema:'roccia.lab/1',title:t('Cilindro ','Cylinder ')+(selected+1),series:[
      {name:t('Volume','Volume'),xUnit:'°',yUnit:'cm³',points:points.map((s,i)=>[i,s.volume])},
      {name:t('Discesa dal PMS','Travel from TDC'),xUnit:'°',yUnit:'mm',points:points.map((s,i)=>[i,s.drop])}
    ]},it)
    const box=document.createElement('dialog'),back=document.createElement('button')
    box.className='r4-report'
    back.textContent=t('← Torna al motore','← Back to engine')
    back.onclick=()=>box.close()
    const sample=graph.node.querySelector('input')
    const seek=deg=>{sample.value=String(deg);sample.dispatchEvent(new Event('input'))}
    graph.node.querySelector('select').addEventListener('change',()=>seek(angle))
    sample.addEventListener('input',()=>{angle=sample.valueAsNumber})
    box.onclose=()=>{angle=sample.valueAsNumber;graph.release();box.remove();paint()}
    box.append(back,graph.node);root.append(box);box.showModal()
    seek(Math.floor(angle))
  }
  const resize=new ResizeObserver(()=>paint())
  resize.observe(canvas)
  paint()
  run(!matchMedia('(prefers-reduced-motion: reduce)').matches)
  return ()=>{cancelAnimationFrame(animation);resize.disconnect();root.remove()}
}
