// Particles deposit a density field in a local tile. The carrier is evaluated
// from absolute time, so seeking backwards needs neither history nor a warmup.
const { min, max, floor, ceil, sin, sqrt, hypot } = Math
const unit = v => min(1, max(0, v))
const smooth = v => v * v * (3 - 2 * v)
const mix = (a, b, t) => a + (b - a) * t
function hash(i) {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d)
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b)
  return ((i ^ (i >>> 16)) >>> 0) / 4294967296
}

// Bake six octaves once. Both boundaries wrap, including fractional lookups.
let tile
function carrier() {
  const values = new Float32Array(256 * 256)
  for (let period = 64, gain = 1.12; period >= 2; period /= 2, gain *= .59) {
    const mask = 256 / period - 1
    const lattice = (x, y) => hash((x & mask) + ((y & mask) << 8) + (period << 16)) - .5
    for (let y = 0; y < 256; y++) {
      const row = floor(y / period), fy = smooth(y / period - row)
      for (let x = 0; x < 256; x += period) {
        const col = x / period
        const a = mix(lattice(col, row), lattice(col, row + 1), fy)
        const b = mix(lattice(col + 1, row), lattice(col + 1, row + 1), fy)
        for (let dx = 0; dx < period; dx++)
          values[256 * y + x + dx] += mix(a, b, smooth(dx / period)) * gain
      }
    }
  }
  return values
}

function noise(x, y) {
  const a = floor(x), b = floor(y), x0 = a & 255, x1 = (a + 1) & 255
  const p = (b & 255) * 256, q = ((b + 1) & 255) * 256
  return mix(mix(tile[p + x0], tile[p + x1], x - a),
             mix(tile[q + x0], tile[q + x1], x - a), y - b)
}

// One bounded scratchpad per output, never a copy of the user's photo.
const pads = new WeakMap()
function pad(canvas, width, height) {
  let slot = pads.get(canvas)
  if (!slot) {
    const buffer = typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(1, 1)
      : (canvas.ownerDocument ?? document).createElement('canvas')
    slot = { buffer, g: buffer.getContext('2d'), capacity: 0, images: new Map() }
    pads.set(canvas, slot)
  }
  const { buffer, g } = slot
  if (buffer.width < width) buffer.width = ceil(width / 64) * 64
  if (buffer.height < height) buffer.height = ceil(height / 64) * 64
  if (slot.capacity < width * height) {
    slot.capacity = ceil(width * height / 4096) * 4096
    slot.field = new Float32Array(slot.capacity)
    slot.halo = new Float32Array(slot.capacity)
  }
  // Reuse pixel memory across the common 2–4 simultaneous brushes.
  const key = width * 1024 + height
  let image = slot.images.get(key)
  if (!image) {
    if (slot.images.size >= 4) slot.images.delete(slot.images.keys().next().value)
    image = g.createImageData(width, height)
    slot.images.set(key, image)
  } else image.data.fill(0)
  slot.image = image
  slot.field.fill(0, 0, width * height)
  slot.halo.fill(0, 0, width * height)
  return slot
}

// Uniform arc-length spacing, independent of how fast the pointer moved.
// Max-union keeps a paused stylus from burning a bright blot into the layer.
function deposit(points, w, h, radius, emit) {
  const pressure = p => Number.isFinite(p[2]) ? unit(p[2]) : .7
  let a = points[0], left = 0, distance = 0
  for (let i = 1; i < points.length; i++) {
    const b = points[i]
    distance += hypot((a[0] - b[0]) * w, (a[1] - b[1]) * h)
    a = b
  }
  const step = max(radius * .32, distance / 512)
  a = points[0]
  for (let i = 1; i < points.length; i++) {
    const b = points[i], dx = (b[0] - a[0]) * w, dy = (b[1] - a[1]) * h
    const length = hypot(dx, dy)
    for (; left < length; left += step) {
      const v = left / length
      emit(a[0] * w + dx * v, a[1] * h + dy * v, mix(pressure(a), pressure(b), v))
    }
    left -= length
    a = b
  }
  emit(a[0] * w, a[1] * h, pressure(a))
}

function plume(slot, x, y, r, fire) {
  const { field, halo, image: { width, height } } = slot
  const side = fire ? 1.44 : 1.28
  const top = max(0, floor(y - r * (fire ? 3.1 : 1.14)))
  const bottom = min(height, ceil(y + r * (fire ? 1.08 : .9)))
  const left = max(0, floor(x - side * r)), right = min(width, ceil(x + side * r))
  for (let j = top; j < bottom; j++) {
    const v = (y - j) / r
    const rise = fire ? v / (v < 0 ? .43 : 3.1) : v - .12
    const spread = fire ? .88 - .6 * max(0, rise) : side
    const base = 1 - rise * rise
    for (let i = left; i < right; i++) {
      const k = j * width + i, u = (i - x) / r
      if (fire) halo[k] = max(halo[k], 1 - (u / side) ** 2 - (v / (v > 0 ? 2.4 : 1.08)) ** 2)
      field[k] = max(field[k], base - (u / spread) ** 2)
    }
  }
}

function shade({field, halo, image}, r, fire, seed, t) {
  const {width, height, data} = image
  const ox = hash(seed) * 256, oy = hash(seed ^ 317) * 256
  const drift = t * (fire ? 10 : 9), lift = t * (fire ? 86 : 6)
  const dx = (fire ? 65 : 48) / r, dy = (fire ? 30 : 52) / r
  for (let y = 1; y < height - 1; y++) {
    const v = y * dy + oy + lift
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x, k = 4 * i, density = field[i]
      if (!density && !halo[i]) continue
      const u = x * dx + ox - drift
      // Two intertwined currents pass through the same particles. Advection
      // speeds differ to avoid simply translating a fixed noise stencil.
      const a = noise(u + .5 * drift, v - .52 * lift)
      const b = noise(v * .91 + 71, -u + 93 + .48 * drift)
      const X = u + 39 * b, Y = v + 34 * a
      const n = noise(X, Y) + .43 * noise(Y * 2.08 - .6 * lift, X * 1.94)
      if (fire) {
        const hot = unit(1.29 * density - .30 + sqrt(density) * (.93 * n + .32 * a))
        const body = smooth(unit(hot * 3.9))
        const glow = .52 * halo[i] ** 2 * (.93 + .18 * b)
        data[k] = 255
        data[k+1] = 62 + 188 * smooth(unit(hot * 1.04))
        data[k+2] = 9 + 173 * smooth(unit((hot - .53) * 2))
        data[k+3] = 255 * (glow + (1 - glow) * body)
      } else {
        const cloud = unit(.50 + n * .66 + a * .34 + .14 * b)
        const beam = 112 + cloud * 111 + b * 22
        data[k] = beam
        data[k+1] = beam + 10
        data[k+2] = beam + 19
        data[k+3] = 228 * smooth(unit(density * 1.28)) * (.13 + .87 * cloud)
      }
    }
  }
}

function ember(ctx, x, y, r, seed, time, alpha) {
  const clock = time * (.45 + hash(seed + 12) * .78) + hash(seed + 9)
  const t = clock - floor(clock), id = seed + Math.imul(floor(clock), 1807)
  const phase = hash(id + 19) * 6.28, speed = 1.7 + 2.24 * hash(id + 8)
  const side = hash(id + 20) - .5
  const px = x + r * (side * (1 + t) + .2 * sin(phase + 6 * t))
  const py = y - r * (.22 + t * speed)
  ctx.globalAlpha = alpha * sin(Math.PI * t) * (.72 + .26 * sin(phase + 20 * t))
  ctx.strokeStyle = t > .63 ? '#ff8238' : '#ffe4a6'
  ctx.lineWidth = max(.7, r * (.009 + .019 * hash(id + 53))) * (1.1 - t * .6)
  // The caller's current path is not part of save()/restore().
  const path = typeof Path2D === 'function' ? new Path2D() : null
  if (!path) ctx.beginPath()
  const g = path ?? ctx
  g.moveTo(px, py)
  g.lineTo(px - side * .04 * r, py + r * (.02 + .032 * speed))
  if (path) ctx.stroke(path)
  else ctx.stroke()
}

function stroke(ctx, s, w, h, t, budget, q, alpha) {
  const fire = s.kind === 'fire', seed = s.seed | 0
  const r = max(1, unit(s.size) * min(w, h))
  let x0 = w, y0 = h, x1 = 0, y1 = 0
  for (const [x, y] of s.points) {
    x0 = min(x0, x * w)
    x1 = max(x1, x * w)
    y0 = min(y0, y * h)
    y1 = max(y1, y * h)
  }
  x0 -= 1.68 * r
  y0 -= (fire ? 3.52 : 1.4) * r
  const width = x1 + 1.68 * r - x0, height = y1 + 1.28 * r - y0
  const scale = min(1, (18 + 48 * q) / r, 960 / max(width, height), sqrt(budget / (width * height)))
  const cols = max(3, ceil(width * scale)), rows = max(3, ceil(height * scale))
  const slot = pad(ctx.canvas, cols, rows)
  const sparks = []
  let index = 0
  deposit(s.points, w, h, r, (x, y, pressure) => {
    const size = r * (.43 + .64 * pressure)
    const key = seed + Math.imul(index++, 997)
    const radius = size * (fire ? .91 + .09 * hash(key) : 1)
    plume(slot, (x - x0) * scale, (y - y0) * scale, max(1, radius * scale), fire)
    if (fire && (index === 1 || hash(key + 55) < .57 * q)) sparks.push([x, y, radius, key])
  })
  shade(slot, max(1, r * scale), fire, seed, t)
  slot.g.putImageData(slot.image, 0, 0)
  ctx.globalAlpha = alpha
  ctx.drawImage(slot.buffer, 0, 0, cols, rows, x0, y0, cols / scale, rows / scale)
  if (fire) {
    for (const [x, y, radius, key] of sparks) ember(ctx, x, y, radius, key, t, alpha)
    const [x, y, radius] = sparks[0]
    for (let i = 1; i <= 5 && sparks.length + i <= 6; i++)
      ember(ctx, x, y, radius, seed - i * 997, t, alpha)
  }
}

// Caller supplies visible strokes in painter's order. No readback of source
// pixels, no clock, random state, or dependency on the previous frame.
export function paintMatter(ctx, strokes, frame, fps, quality = 1) {
  const { width, height } = ctx.canvas
  if (!width || !height || !strokes?.length) return
  const q = Number.isFinite(quality) ? max(.1, unit(quality)) : 1
  const t = Number.isFinite(frame) ? frame / (Number.isFinite(fps) && fps > 0 ? fps : 24) : 0
  const alpha = ctx.globalAlpha
  const budget = max(2048, (24000 + 125000 * q) / strokes.length)
  ctx.save()
  try {
    ctx.globalCompositeOperation = 'source-over'
    ctx.imageSmoothingEnabled = true
    ctx.lineCap = 'round'
    for (const s of strokes) {
      if (!s?.points?.length || !['fire','fog'].includes(s.kind) || !(s.size > 0) || !(s.opacity > 0)) continue
      tile ??= carrier()
      stroke(ctx, s, width, height, t, budget, q, alpha * unit(s.opacity))
    }
  } finally { ctx.restore() }
}
