// Timeline in fotogrammi, intervalli chiusi. I dati non contengono file né percorsi.
const schema = 'roccia.matter/1'
const maxLayers = 12, maxStrokes = 4096, maxPoints = 65536, maxPath = 2048
const maxSeed = 0x7fffffff
const freeze = Object.freeze
const message = 'Dati dei livelli non validi.'
function check(ok, error = message) {
  if (!ok) throw new TypeError(error)
}
const unit = n => Number.isFinite(n) && n >= 0 && n <= 1
const integer = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
const seedOK = x => integer(x, 1, maxSeed)
const layerKeys = ['name', 'opacity', 'visible']
const strokeKeys = ['kind', 'size', 'opacity', 'start', 'end', 'points']

function field(o, key) {
  const d = Object.getOwnPropertyDescriptor(o, key)
  check(d?.enumerable && Object.hasOwn(d, 'value'))
  return d.value
}
function record(o, keys, optional = []) {
  check(o && typeof o === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(o)))
  const out = {}
  for (const k of Reflect.ownKeys(o)) {
    check(keys.includes(k) || optional.includes(k))
    out[k] = field(o, k)
  }
  check(keys.every(k => Object.hasOwn(out, k)))
  return out
}
function list(a, min, max, read) {
  check(Array.isArray(a) && integer(a.length, min, max) && Reflect.ownKeys(a).length === a.length + 1)
  return freeze(Array.from({ length: a.length }, (_, i) => read(field(a, i))))
}
function properties(patch) {
  const p = record(patch, [], layerKeys)
  if ('visible' in p) check(typeof p.visible === 'boolean')
  if ('opacity' in p) check(unit(p.opacity))
  if ('name' in p) {
    check(typeof p.name === 'string' && p.name.length <= 64 && p.name.trim() &&
      !/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(p.name), 'Scegli un nome breve e leggibile.')
    p.name = p.name.trim()
  }
  return p
}
function path(input) {
  return list(input, 1, maxPath, point => list(point, 3, 3, n => {
    check(unit(n), 'Coordinate o pressione fuori intervallo.')
    return n
  }))
}
function blank(n) {
  return freeze({ id: 'layer-' + n, name: 'Livello ' + n, visible: true, opacity: 1, strokes: freeze([]) })
}
function bounds(layers) {
  let strokes = 0, points = 0
  for (const layer of layers) {
    strokes += layer.strokes.length
    for (const s of layer.strokes) points += s.points.length
  }
  check(strokes <= maxStrokes && points <= maxPoints, 'Troppi tratti o punti. Riduci il disegno o dividi il lavoro.')
}
const includes = (s, frame) => s.start <= frame && frame <= s.end
const pattern = s => s.sourceSeed ?? s.seed

export function sheet({ fps = 30, frames = 180 } = {}) {
  check(Number.isFinite(fps) && fps > 0 && fps <= 240 && integer(frames, 1, 10000000), 'Durata o frequenza non valida.')
  const undo = [], redo = []
  let state = { layers: freeze([blank(1)]), active: 'layer-1' }
  let saved = state.layers, serial = 1, cursor = 0

  function frame(n) {
    check(integer(n, 0, frames - 1), 'Fotogramma fuori intervallo.')
  }
  function readStroke(input, importing) {
    const s = importing ? record(input, [...strokeKeys, 'seed'], ['sourceSeed']) : record(input, strokeKeys)
    frame(s.start)
    frame(s.end)
    check(s.start <= s.end && ['fire', 'fog'].includes(s.kind))
    check(unit(s.opacity) && Number.isFinite(s.size) && s.size >= .02 && s.size <= .45)
    if (importing) check(seedOK(s.seed) && (!Object.hasOwn(s, 'sourceSeed') || seedOK(s.sourceSeed)))
    s.points = path(s.points)
    return s
  }
  function index(id) {
    const i = state.layers.findIndex(l => l.id === id)
    check(i >= 0, 'Livello non disponibile.')
    return i
  }
  function change(layers, active = state.active) {
    bounds(layers)
    undo.push(state)
    if (undo.length > 64) undo.shift()
    redo.length = 0
    state = { layers: freeze(layers), active }
    return true
  }
  function replace(i, patch) {
    const layers = state.layers.slice()
    layers[i] = freeze({ ...layers[i], ...patch })
    return change(layers)
  }
  function history(from, to) {
    if (!from.length) return false
    to.push(state)
    state = from.pop()
    return true
  }
  // Una modifica condivide i punti invariati con la cronologia. Anche i semi
  // vengono assegnati solo se l'intera modifica rientra nei limiti del foglio.
  let usedFor, taken
  function nextSeed(n) {
    // Un foglio importato può avere identificatori molto alti.
    if (usedFor !== state.layers) {
      taken = new Set()
      for (const l of state.layers) for (const s of l.strokes) {
        taken.add(s.seed)
        taken.add(pattern(s))
      }
      usedFor = state.layers
    }
    do { n = n === maxSeed ? 1 : n + 1 } while (taken.has(n))
    return n
  }
  function edit(build) {
    const i = index(state.active), current = state.layers[i].strokes
    let next = cursor
    const seed = () => {
      next = nextSeed(next)
      return next
    }
    const strokes = build(current, seed)
    if (strokes === current) return false
    replace(i, { strokes: freeze(strokes) })
    cursor = next
    return true
  }
  // Identità di modifica distinta, stessa particellazione sui fotogrammi intatti.
  function fragment(s, start, end, seed) {
    return freeze({ ...s, start, end, seed, sourceSeed: pattern(s) })
  }
  function load(input) {
    const doc = record(input, ['schema', 'fps', 'frames', 'active', 'layers'])
    check(doc.schema === schema && doc.fps === fps && doc.frames === frames,
      'Formato, durata o frequenza diversi da quelli della scena.')
    let maxId = 0, last = 0, left = maxPoints
    const ids = new Set(), seeds = new Set()
    const layers = list(doc.layers, 1, maxLayers, item => {
      const { id, strokes, ...fields } = record(item, ['id', ...layerKeys, 'strokes'])
      check(typeof id === 'string' && /^layer-[1-9][0-9]{0,8}$/.test(id) && !ids.has(id))
      ids.add(id)
      maxId = Math.max(maxId, Number(id.slice(6)))
      const paths = list(strokes, 0, maxStrokes - seeds.size, raw => {
        const s = readStroke(raw, true)
        left -= s.points.length
        check(left >= 0 && !seeds.has(s.seed))
        seeds.add(s.seed)
        last = Math.max(last, s.seed, pattern(s))
        return freeze(s)
      })
      return freeze({ id, ...properties(fields), strokes: paths })
    })
    check(ids.has(doc.active))
    state = { layers, active: doc.active }
    serial = maxId
    cursor = last
    saved = layers
    undo.length = redo.length = 0
    return true
  }
  return {
    get layers() { return state.layers },
    get active() { return state.active },
    get fps() { return fps },
    get frames() { return frames },
    get nextSeed() { return nextSeed(cursor) },
    get dirty() { return saved !== state.layers },
    get undoable() { return !!undo.length },
    get redoable() { return !!redo.length },
    markSaved() { saved = state.layers },
    undo() { return history(undo, redo) },
    redo() { return history(redo, undo) },
    layer(id) {
      index(id)
      state = { ...state, active: id }
      return id
    },
    addLayer() {
      check(state.layers.length < maxLayers, 'Puoi usare fino a 12 livelli.')
      let id = serial
      do { id = id === 999999999 ? 1 : id + 1 }
      while (state.layers.some(l => l.id === 'layer-' + id))
      const layers = state.layers.slice(), l = blank(id)
      layers.splice(index(state.active) + 1, 0, l)
      change(layers, l.id)
      serial = id
      return l.id
    },
    removeLayer(id) {
      const i = index(id)
      check(state.layers.length > 1, 'Mantieni almeno un livello.')
      const layers = state.layers.filter(l => l.id !== id)
      return change(layers, id === state.active ? layers[Math.max(0, i - 1)].id : state.active)
    },
    updateLayer(id, patch) {
      const i = index(id), next = properties(patch)
      if (Object.keys(next).every(k => next[k] === state.layers[i][k])) return false
      return replace(i, next)
    },
    moveLayer(id, delta) {
      check(delta === -1 || delta === 1)
      const i = index(id), j = i + delta
      if (j < 0 || j >= state.layers.length) return false
      const layers = state.layers.slice()
      layers.splice(j, 0, layers.splice(i, 1)[0])
      return change(layers)
    },
    stroke(input) {
      const s = readStroke(input, false)
      return edit((paths, seed) => paths.concat(freeze({ ...s, seed: seed() })))
    },
    visible(n, draft = null) {
      frame(n)
      const result = []
      for (const layer of state.layers) {
        if (!layer.visible || !layer.opacity) continue
        for (const s of layer.strokes) {
          if (!s.opacity || !includes(s, n)) continue
          result.push({ ...s, seed: pattern(s), opacity: s.opacity * layer.opacity })
        }
        // L'anteprima locale occupa il posto del futuro tratto, sotto gli
        // eventuali livelli superiori. Il commit convalida i punti una volta.
        if (draft && layer.id === state.active && draft.opacity && includes(draft, n)) {
          result.push({ ...draft, seed: nextSeed(cursor), opacity: draft.opacity * layer.opacity })
        }
      }
      return result
    },
    copyFrame(from, to) {
      frame(from)
      frame(to)
      if (from === to) return false
      return edit((paths, seed) => {
        const already = new Set(paths.filter(s => includes(s, to)).map(pattern))
        const copies = paths.filter(s => includes(s, from) && !already.has(pattern(s)))
        return !copies.length ? paths : paths.concat(copies.map(s => fragment(s, to, to, seed())))
      })
    },
    clearFrame(n) {
      frame(n)
      return edit((paths, seed) => {
        if (!paths.some(s => includes(s, n))) return paths
        const result = []
        for (const s of paths) {
          if (!includes(s, n)) result.push(s)
          else {
            if (s.start < n) result.push(freeze({ ...s, end: n - 1 }))
            if (s.end > n) result.push(s.start === n
              ? freeze({ ...s, start: n + 1 }) : fragment(s, n + 1, s.end, seed()))
          }
        }
        return result
      })
    },
    export() { return structuredClone({ schema, fps, frames, ...state }) },
    load
  }
}
