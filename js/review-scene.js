// Read-only preview. All times returned to the player are in seconds.
const MAX_SHOTS = 128, MAX_SECONDS = 900
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max
const frames = v => Number.isSafeInteger(v) && v >= 0
const text = v => typeof v === 'string' && v.length <= 512 && !/[<>\\/\x00-\x1f\x7f]|(?:javascript|data|file):/i.test(v)
  ? v.trim().slice(0, 100) : ''

// These are local identifiers only. No path resolution or media access here.
function asset(v, extension) {
  return typeof v === 'string' && v.length <= 128 &&
    /^(?:assets\/)?[\w-][\w .-]*$/.test(v) && extension.test(v) ? v : ''
}

const presets = new Set(['unfold','orbit','dolly','crane','dive','locked','vertigo','loop','path','continue'])
function cameraName(c) {
  const name = object(c) ? c.preset ?? c.name : c
  if (presets.has(name)) return name
  if (!object(c)) return ''
  // Compare compiled presets as literal data. Never evaluate camera expressions.
  const {turn, tilt, distance, lens} = c
  if (turn === 'mix(-32,32,smooth(0,1,p))' && tilt === 10) return 'orbit'
  if (turn === 'mix(0,360,smooth(0,1,p))' && tilt === 9) return 'loop'
  if (tilt === 'mix(-12,32,smooth(0,1,p))') return 'crane'
  if (distance === 'mix(2250,1480,smooth(0,1,p))') return 'dolly'
  if (distance === 'mix(2050,180,smooth(0,1,p))' && lens === 920) return 'dive'
  if (distance === 'mix(2350,1230,smooth(0,1,p))') return 'vertigo'
  if (distance === 1750 && turn === 0 && tilt === 0 && lens === 1500) return 'locked'
  return ''
}

function describe(row, index, start, duration) {
  const layers = Array.isArray(row.world) ? row.world : []
  const layer = layers.slice(0, 3).find(l => l?.name === 'model')
  const model = [layer?.set?.scene, row.set?.scene, row.source, row.model, row.scene]
    .map(v => asset(v, /\.(?:rvp|glb|gltf|ply|obj|stl)$/i)).find(Boolean) || ''
  const label = [row.name, row.label, row.title, row.note, row.work, row.id]
    .map(text).find(Boolean) || String(index + 1)
  const result = {label, start, duration, model, camera: cameraName(row.camera)}
  const {turn=0,tilt=0}=row.camera??{}
  if (object(row.camera) && ('turn' in row.camera || 'tilt' in row.camera) && [turn,tilt].every(Number.isFinite)) {
    result.angle=[turn,tilt]
  }
  return result
}

// Only embedded timing can resolve musical boundaries. An external map may
// still be arriving and must never be fetched by the metadata reader.
function clock(music, relative) {
  const timing = music.timing ?? {}
  const zero = relative ? music.start ?? 0 : 0
  const bpm = music.bpm ?? timing.bpm ?? 120
  const per = music.beatsPerBar ?? timing.beatsPerBar ?? 4
  return value => {
    if (Number.isFinite(value)) return value
    if (!object(value) || !object(timing) || !between(zero, 0, 36000)) return NaN
    const {section, time = 1, beat = 0, bar = 0, hit, index = 0} = value
    if (typeof hit === 'string' && hit.length <= 100 && frames(index) && Array.isArray(timing.hits?.[hit])) {
      const entry = timing.hits[hit][index]
      const at = Array.isArray(entry) ? entry[0] : entry
      return Number.isFinite(at) ? at - zero : NaN
    }
    let at = music.offset ?? timing.offset ?? 0
    if (typeof section === 'string' && section.length <= 100 && Array.isArray(timing.sections)) {
      let count = 0
      const part = timing.sections.slice(0, 1024).find(s => s?.name === section && ++count === time)
      at = value.end ? part?.to : part?.from
    } else if (value.bar === undefined && value.beat === undefined) return NaN
    if (![at, beat, bar].every(Number.isFinite) || !between(bpm, 1, 1000) || !between(per, 1, 100)) return NaN
    return at - zero + (bar * per + beat) * 60 / bpm
  }
}

export function sceneInfo(json) {
  if (typeof json === 'string' && json.length <= 16 * 1024 * 1024) {
    try { json = JSON.parse(json) } catch { json = null }
  }
  const root = object(json) ? json : {}
  const doc = [root.draft, root.plan, root].find(object)
  const recipe = object(root.recipe) ? root.recipe : doc.recipe
  const hasRows = [doc.timeline, doc.shots, doc.acts].some(a => Array.isArray(a) && a.length)
  const data = !hasRows && object(recipe) ? recipe : doc
  const video = object(data.video) ? data.video : data
  const timeline = Array.isArray(data.timeline) && data.timeline.length > 0
  const acts = Array.isArray(data.acts)
  const list = timeline ? data.timeline : acts ? data.acts : data.shots
  const rows = Array.isArray(list) ? list.slice(0, MAX_SHOTS) : []
  const draft = data.schema === 'roccia.monitor/1' || data === root.draft
  const edit = timeline || draft || data.schema === 'roccia.av-edit/1' ||
    (!acts && rows.some(s => s?.frames !== undefined || s?.until !== undefined))
  const rate = video.fps ?? data.fps ?? recipe?.fps
  const fps = between(rate, acts || edit ? 12 : 1, 60) ? rate : 30
  const limit = Math.floor(MAX_SECONDS * fps)
  const music = video.music ?? data.music ?? recipe?.music ?? {}
  const sec = clock(music, acts || edit || video !== data)
  const title = [video.title, data.title, data.name, root.name, recipe?.name].map(text).find(Boolean) || ''
  const audio = asset(music.file ?? data.audio, /\.(wav|mp3|m4a|flac)$/i)
  const shots = []
  let cursor = 0

  if (edit) {
    // AV timeline.from/to are frame positions. start and draft.first are
    // offsets into the original take, never positions on the review clock.
    for (const [i, row] of rows.entries()) {
      // An unresolved cut leaves every subsequent relative start unknown.
      if (!object(row)) {
        if (timeline) continue
        break
      }
      if (row.off === true && data.fixed !== true) continue
      const from = timeline && frames(row.from) ? row.from : cursor
      const to = timeline && frames(row.to) ? row.to :
        frames(row.frames) ? from + row.frames : Math.round(sec(row.until) * fps)
      if (!frames(to) || from < cursor || to <= from || from >= limit) {
        if (timeline) continue
        break
      }
      cursor = Math.min(to, limit)
      if (row.off !== true) shots.push(describe(row, i, from / fps, (cursor - from) / fps))
    }
    if (frames(data.totalFrames)) cursor = Math.max(cursor, Math.min(limit, data.totalFrames))
  } else {
    const boundaries = rows.map((row, i) => i ? Math.ceil((sec(row?.from) - 1e-6) * fps) : 0)
    let end = sec(video.duration ?? data.duration)
    if (rows.length && video.duration == null && data.duration == null) {
      if (acts || video !== data) {
        const length = music.timing?.seconds ?? music.timing?.duration
        const start = music.start ?? 0
        if (between(start, 0, 36000) && Number.isFinite(length) && length > start) end = length - start
        else if (typeof music.timing !== 'string') end = 30
      } else if (list.length <= MAX_SHOTS) end = (rows.length === 1 ? 0 : sec(rows.at(-1)?.from)) + 4
    }
    const total = Number.isFinite(end) ? Math.min(limit, Math.max(0, Math.round(end * fps))) : null
    // A truncated list must not extend shot 128 over the remaining film.
    boundaries.push(list?.length > MAX_SHOTS ? Math.ceil((sec(list[MAX_SHOTS]?.from) - 1e-6) * fps) : total)
    for (const [i, row] of rows.entries()) {
      const from = boundaries[i], to = boundaries[i + 1]
      if (!object(row) || !frames(from) || !frames(to) || from < cursor || to <= from) continue
      cursor = Math.min(to, total ?? limit)
      if (cursor > from) shots.push(describe(row, i, from / fps, (cursor - from) / fps))
    }
    cursor = total ?? cursor
  }
  return {title, fps, duration: cursor / fps, shots, audio}
}
