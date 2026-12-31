import {t} from './lingua.js'
// Camera review only. No project code, assets, renderer or network access.
const channels = {
  turn: 'Rotazione', tilt: 'Inclinazione', roll: 'Rollio', distance: 'Distanza',
  lens: 'Focale', x: 'Centro X', y: 'Centro Y', z: 'Centro Z'
}
const presets = {
  // Vision engine/particle-camera.js; only presets verified for this reader.
  locked: {turn: 0, tilt: 0, distance: 1750},
  orbit: {turn: [-32,32], tilt: 10, distance: 1750},
  dolly: {turn: 0, tilt: 0, distance: [2250,1480]},
  crane: {turn: 0, tilt: [-12,32], distance: 1750}
}
const clamp = p => Math.max(0, Math.min(1, p))
const smooth = (a,b,x) => {
  const p = clamp((x-a)/(b-a))
  return p*p*(3-2*p)
}
const mix = (a,b,p) => a+(b-a)*p
const functions = {
  smooth, mix, sin: Math.sin, cos: Math.cos, abs: Math.abs, pow: Math.pow,
  clamp: (x,a,b) => x < a ? a : x > b ? b : x
}
const operators = {
  '+': (a,b) => a+b, '-': (a,b) => a-b,
  '*': (a,b) => a*b, '/': (a,b) => a/b
}

// A bounded grammar, intentionally excluding music signals, user functions,
// nested variables, and retimed progress without its cue. Global vars use T only.
function formula(source, cue, vars, global = false) {
  if (Number.isFinite(source)) return () => source
  if (typeof source !== 'string' || source.length > 2048) return null
  const tokens = source.match(/\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|\S/g)
  if (!tokens || tokens.length > 384) return null
  let i = 0, references = 0
  function requireToken(expected) {
    if (tokens[i++] !== expected) throw SyntaxError()
  }
  function atom(depth) {
    if (depth > 24) throw SyntaxError()
    const token = tokens[i++]
    if (Number.isFinite(Number(token))) return () => Number(token)
    if (token === 't' && !global) return (t) => t
    if (token === 'T') return (t,T) => T
    if (token === 'p' && !cue && !global) return (t,T,p) => p
    if (token === '+' || token === '-') {
      const arg = atom(depth+1)
      return token === '+' ? arg : (t,T,p) => -arg(t,T,p)
    }
    if (token === '(') {
      const value = expression(depth+1)
      requireToken(')')
      return value
    }
    if (vars && typeof token === 'string' && Object.hasOwn(vars,token) && ++references <= 8) {
      const value = formula(vars[token],true,null,true)
      if (value) return value
      throw SyntaxError()
    }
    if (!Object.hasOwn(functions, token)) throw SyntaxError()
    const fn = functions[token]
    requireToken('(')
    const args = []
    for (let j = 0; j < fn.length; j++) {
      if (j) requireToken(',')
      args.push(expression(depth+1))
    }
    requireToken(')')
    return (t,T,p) => fn(...args.map(arg => arg(t,T,p)))
  }
  function expression(depth, product = false) {
    const next = () => product ? atom(depth) : expression(depth, true)
    let result = next()
    while ((product ? ['*','/'] : ['+','-']).includes(tokens[i])) {
      const op = operators[tokens[i++]], left = result, right = next()
      result = (t,T,p) => op(left(t,T,p),right(t,T,p))
    }
    return result
  }
  try {
    const value = expression(0)
    return i === tokens.length ? value : null
  } catch { return null }
}

function readShot(shot, start, end, particle, vars) {
  const rows = []
  let missing = 0, camera = shot.camera
  if (particle && typeof camera === 'string' && Object.hasOwn(presets, camera)) {
    const motion = shot.motion ?? {}
    camera = {...presets[camera], ...motion}
    if (motion.target || motion.targetEnd) {
      for (const [i,key] of ['x','y','z'].entries()) {
        const a = (motion.target ?? [0,0,0])[i]
        camera[key] = motion.targetEnd ? [a,motion.targetEnd[i]] : a
      }
    }
  }
  if (camera && typeof camera === 'object' && !Array.isArray(camera)) {
    for (const key of Object.keys(channels)) {
      if (!Object.hasOwn(camera,key)) continue
      const value = camera[key]
      let fn = null
      if (!particle || Number.isFinite(value)) fn = formula(value,shot.cue,vars)
      else if (!shot.cue && Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
          && [undefined,'linear','smooth'].includes(camera.easing)) {
        fn = (t,T,p) => mix(value[0],value[1],camera.easing === 'linear' ? p : smooth(0,1,p))
      }
      if (!fn) { missing++; continue }
      const at = T => fn(T-start,T,clamp((T-start)/(end-start)))
      if (![start,(start+end)/2,end].every(T => Number.isFinite(at(T)))) { missing++; continue }
      rows.push({key, at})
    }
  }
  return {start,end,rows,missing}
}

const ink = '#f3ece0', muted = '#b7ada0', orange = '#ff741d'
function sampled(shot) {
  const rows = []
  for (const row of shot.rows) {
    const points = Array.from({length: 145}, (_,i) => row.at(mix(shot.start,shot.end,i/144)))
    const min = Math.min(...points), span = Math.max(...points)-min
    if (Number.isFinite(span)) rows.push({...row,points,min,span})
  }
  return rows.sort((a,b) => Number(b.span > 0) - Number(a.span > 0))
}

export function trajectory(canvas, json, initialShot = 0) {
  const particle = !Array.isArray(json?.acts)
  const list = particle ? json?.shots : json.acts
  const duration = particle ? json?.video?.duration : json.duration
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(list) || !list.length || list.length > 256) return null
  const cuts = list.map((shot,i) => shot?.from ?? (i ? undefined : 0))
  if (cuts[0] !== 0 || cuts.some((s,i) => !Number.isFinite(s) || s >= duration || (i && s <= cuts[i-1]))) return null
  const shots = list.map((shot,i) => readShot(shot ?? {}, cuts[i], cuts[i+1] ?? duration, particle, json.vars))
  if (!shots.some(s => s.rows.length)) return null
  const ctx = canvas?.getContext?.('2d')
  if (!ctx) return null
  const win = canvas.ownerDocument?.defaultView ?? globalThis
  let time = (Number.isInteger(initialShot) && cuts[initialShot]) || 0
  let frame = null, origin = 0, disposed = false, previous = -1, rows = []
  let width, height
  function line(x1,y1,x2,y2,color) {
    ctx.beginPath()
    ctx.strokeStyle = color
    ctx.moveTo(x1,y1)
    ctx.lineTo(x2,y2)
    ctx.stroke()
  }
  function label(value,x,y,color = ink,align = 'left') {
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(value,x,y)
  }
  function draw() {
    if (disposed || !width || !height) return
    const index = cuts.findLastIndex(s => s <= time)
    const shot = shots[index]
    if (previous !== index) { rows = sampled(shot); previous = index }
    const progress = clamp((time-shot.start)/(shot.end-shot.start))
    const missing = shot.missing + shot.rows.length - rows.length
    const pad = 14, left = 103, right = width-89, cursor = mix(left,right,progress)
    ctx.fillStyle = '#050504'
    ctx.fillRect(0,0,width,height)
    ctx.font = '12px monospace'
    ctx.textBaseline = 'middle'
    label('CAMERA  ·  '+(index+1)+' / '+shots.length,pad,20,orange)
    label(time.toFixed(2)+' / '+duration.toFixed(2)+' s',width-pad,20,ink,'right')
    const step = (height-76)/rows.length
    if (rows.length) line(cursor,40,cursor,height-36,'#726858')
    else label(t('Camera non ricostruibile','Camera unavailable'),pad,height/2,muted)
    rows.forEach(({key,at,points,min,span},i) => {
      const y = 40+step*(i+.5), value = at(time)
      const position = v => span ? y+step*.34*(1-2*clamp((v-min)/span)) : y
      label(channels[key],pad,y,muted)
      line(left,y,right,y,'#2b2824')
      ctx.beginPath()
      ctx.strokeStyle = span ? orange : muted
      points.forEach((v,j) => ctx.lineTo(mix(left,right,j/(points.length-1)),position(v)))
      ctx.stroke()
      const unit = ['turn','tilt','roll'].includes(key) ? '°' : ''
      const number = Math.abs(value) >= 1e5 ? value.toExponential(2) : value.toFixed(2)
      label(Number.isFinite(value) ? number+unit : '—',width-pad,y,ink,'right')
      if (Number.isFinite(value)) {
        ctx.fillStyle = ink
        ctx.fillRect(cursor-2,position(value)-2,4,4)
      }
    })
    ctx.font = '11px monospace'
    const status = rows.some(r => r.span) ? t('Movimento','Motion') : t('Valori fissi','Static values')
    label(rows.length ? status : t('Nessuna curva','No curve'),pad,height-16,muted)
    if (missing) label(t('Non risolti · ','Unresolved · ')+missing,width-pad,height-16,orange,'right')
  }
  function resize() {
    if (disposed) return
    const box = canvas.getBoundingClientRect()
    if (!box.width || !box.height) return
    width = Math.max(340,box.width)
    height = Math.max(218,box.height)
    const scale = Math.min(win.devicePixelRatio || 1,2,4096/width,4096/height)
    canvas.width = Math.round(width*scale)
    canvas.height = Math.round(height*scale)
    ctx.setTransform(scale,0,0,scale,0,0)
    draw()
  }
  const observer = win.ResizeObserver && new win.ResizeObserver(resize)
  observer?.observe(canvas)
  resize()

  function tick(now) {
    if (disposed || frame === null) return
    time = Math.min(duration,Math.max(time,(now-origin)/1000))
    draw()
    frame = time < duration ? win.requestAnimationFrame(tick) : null
  }
  function pause() {
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
  }
  function seek(seconds) {
    if (disposed || !Number.isFinite(seconds)) return
    time = Math.min(duration,Math.max(0,seconds))
    if (time === duration) pause()
    if (frame !== null) origin = win.performance.now()-time*1000
    draw()
  }
  function play() {
    if (disposed || frame !== null) return
    if (time === duration) seek(0)
    origin = win.performance.now()-time*1000
    frame = win.requestAnimationFrame(tick)
  }
  function destroy() {
    disposed = true
    pause()
    observer?.disconnect()
  }
  return {destroy,play,pause,seek,get playing(){return frame !== null},get time(){return time},get duration(){return duration}}
}
