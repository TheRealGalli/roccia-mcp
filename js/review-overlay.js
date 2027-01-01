import {sheet} from './review-strokes.js?v=79defbf9428693'
import {paintMatter} from './review-matter.js?v=79defbf9428693'
import {t} from './lingua.js'

// Check the complete sidecar before touching an existing preview. The editor's
// document limits apply as well as a per-frame limit for real-time review.
function read(json) {
  const prop = key => Object.getOwnPropertyDescriptor(json, key)?.value
  const doc = sheet({fps: prop('fps'), frames: prop('frames')})
  doc.load(json)
  const changes = new Map()
  function change(n, delta) { changes.set(n, (changes.get(n) || 0) + delta) }
  for (const layer of doc.layers) {
    if (!layer.visible || !layer.opacity) continue
    for (const stroke of layer.strokes) {
      if (!stroke.opacity) continue
      change(stroke.start, 1)
      change(stroke.end + 1, -1)
    }
  }
  let count = 0
  for (const n of [...changes.keys()].sort((a,b) => a-b)) {
    count += changes.get(n)
    if (count > 64) throw new RangeError(t('Troppi tratti simultanei per la revisione.', 'Too many simultaneous strokes to preview.'))
  }
  return doc
}

// Overlay and media share a positioned content box with centered object-fit:
// contain. Material coordinates are relative to the image, never its bars.
// Neither the media pixels nor its URL are read by the particle painter.
export function overlay(media, canvas, json) {
  const doc = read(json)
  const video = media.tagName === 'VIDEO'
  const parent = canvas.ownerDocument
  const view = parent.defaultView
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error(t('Livello grafico non disponibile.', 'Graphics layer unavailable.'))
  const videoClock = video && typeof media.requestVideoFrameCallback === 'function' &&
    typeof media.cancelVideoFrameCallback === 'function'
  const styles = {position:'absolute',inset:'0',width:'100%',height:'100%',
    objectFit:'contain',objectPosition:'50% 50%',pointerEvents:'none'}
  const original = Object.fromEntries(Object.keys(styles).map(k => [k,canvas.style[k]]))
  const events = new AbortController()
  const listen = (element, event, fn) => element.addEventListener(event, fn, {signal:events.signal})
  let frame = 0, origin = 0, active = false, disposed = false, ready = false
  let pending = null, last = -1
  const clamp = f => Math.max(0, Math.min(doc.frames - 1, Math.floor(f)))
  const atTime = time => clamp((Number.isFinite(time) ? time : 0) * doc.fps + 1e-6)

  function draw(force = false) {
    if (disposed || parent.hidden || !ready || (!force && last === frame)) return
    const {width,height} = canvas
    ctx.clearRect(0, 0, width, height)
    paintMatter(ctx, doc.visible(frame), frame, doc.fps, active ? .56 : 1)
    last = frame
  }
  function fit() {
    if (disposed) return
    const w = video ? media.videoWidth : media.naturalWidth
    const h = video ? media.videoHeight : media.naturalHeight
    const rect = media.getBoundingClientRect()
    ready = !!(w && h && rect.width && rect.height)
    if (!ready) return
    const scale = Math.min(1600/Math.max(w,h), Math.sqrt(1200000/(w*h)),
      Math.min(view.devicePixelRatio || 1,2) * Math.min(rect.width/w,rect.height/h))
    const width = Math.max(1,Math.floor(w*scale)), height = Math.max(1,Math.floor(h*scale))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      last = -1
    }
    draw()
  }
  function cancel() {
    if (pending === null) return
    if (videoClock) media.cancelVideoFrameCallback(pending)
    else view.cancelAnimationFrame(pending)
    pending = null
  }
  function schedule() {
    if (disposed || parent.hidden || !active || pending !== null) return
    pending = videoClock ? media.requestVideoFrameCallback(tick) : view.requestAnimationFrame(tick)
  }
  function tick(now, sample) {
    pending = null
    if (disposed || !active || parent.hidden) return
    if (video) {
      if (media.paused || media.ended) return stopped()
      frame = atTime(videoClock && Number.isFinite(sample?.mediaTime) ? sample.mediaTime : media.currentTime)
    } else {
      frame = atTime((now - origin) / 1000)
      if (frame === doc.frames - 1) return stopped()
    }
    draw()
    schedule()
  }
  function sync() {
    if (disposed) return
    if (video) frame = atTime(media.currentTime)
    draw()
  }
  function stopped() {
    if (disposed) return
    cancel()
    const changed = active
    active = false
    if (video) frame = atTime(media.currentTime)
    draw(changed)
  }
  function started() {
    if (disposed) return
    if (parent.hidden) return pause()
    if (active) return
    if (video && (media.paused || media.ended)) return
    active = true
    if (video) sync()
    else origin = view.performance.now() - frame * 1000 / doc.fps
    schedule()
  }
  async function play() {
    if (disposed || parent.hidden || active) return
    if (video) await media.play()
    else if (frame === doc.frames - 1) frame = 0
    started()
    draw()
  }
  function pause() {
    if (disposed) return
    if (video && !media.paused) media.pause()
    stopped()
  }
  function seek(n) {
    if (disposed || !Number.isFinite(n)) return
    const target = clamp(n)
    if (video) {
      const seconds = target / doc.fps
      if (media.readyState < 1) return
      media.currentTime = Number.isFinite(media.duration) ? Math.min(media.duration, seconds) : seconds
      sync()
    } else {
      frame = target
      if (active) origin = view.performance.now() - frame * 1000 / doc.fps
      draw()
    }
  }
  const observer = view.ResizeObserver ? new view.ResizeObserver(fit) : null
  function destroy() {
    if (disposed) return
    disposed = true
    active = false
    cancel()
    observer?.disconnect()
    events.abort()
    ctx.clearRect(0,0,canvas.width,canvas.height)
    Object.assign(canvas.style,original)
  }
  try {
    Object.assign(canvas.style,styles)
    if (video) {
      frame = atTime(media.currentTime)
      for (const event of ['loadedmetadata','loadeddata','resize']) listen(media,event,fit)
      for (const event of ['play','playing']) listen(media,event,started)
      for (const event of ['pause','ended','error','emptied']) listen(media,event,stopped)
      for (const event of ['seeking','seeked']) listen(media,event,sync)
      listen(media,'timeupdate',()=>{ if (!active || !videoClock) sync() })
    } else listen(media,'load',fit)
    listen(parent,'visibilitychange',()=>{
      if (parent.hidden) pause()
      else { fit(); draw(true) }
    })
    listen(view,'resize',fit)
    observer?.observe(media)
    fit()
    if (video && !media.paused) started()
  } catch (e) { destroy(); throw e }
  return {
    destroy,play,pause,seek,
    get frame(){return frame}, get layers(){return doc.layers.length},
    get playing(){return active}, get fps(){return doc.fps}, get frames(){return doc.frames}
  }
}
