// Fixed local exchange formats from studio/av_score.py. No media or arbitrary paths.
// Only the small public identifiers of a match reach the view, never timing curves.
const MiB = 1024 * 1024
const slug = v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,254}$/.test(v)
const version = v => typeof v === 'string' && /^v[1-9][0-9]{0,14}$/.test(v)
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const record = v => v && typeof v === 'object' && !Array.isArray(v)
const asset = /^assets\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,60})-(v[1-9][0-9]{0,14})-([a-f0-9]{12})(?:-(?:score|mix)-([a-f0-9]{12}))?\.timing\.json$/
const score = /^av\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,60})\/(\d{8})\.json$/
const binding = v => slug(v?.project) && version(v.version) && digest(v.arrangementSha256)

async function hash(bytes) {
  const sha = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(sha), n => n.toString(16).padStart(2,'0')).join('')
}

// A fresh byte check on explicit navigation. A missing or changed arrangement
// must never be replaced with a later version, or a match by title.
export async function verifyLink(audioRoot, link) {
  if (!audioRoot || !binding(link) || !globalThis.crypto?.subtle) return 'unavailable'
  try {
    let dir = audioRoot
    for (const name of ['progetti', link.project, 'arrangements']) {
      dir = await dir.getDirectoryHandle(name, {create:false})
      if (dir.name !== name) return 'missing'
    }
    const name = link.version + '.json'
    const handle = await dir.getFileHandle(name, {create:false})
    if (handle.name !== name) return 'missing'
    const file = await handle.getFile()
    if (file.size > 32*MiB) return 'unavailable'
    const bytes = await file.arrayBuffer()
    if (await hash(bytes) !== link.arrangementSha256) return 'changed'
    const arr = JSON.parse(new TextDecoder().decode(bytes))
    return arr?.schema === 'roccia.arrangement/1' && Array.isArray(arr.tracks) ? 'verified' : 'unavailable'
  } catch (error) {
    return ['NotFoundError','TypeMismatchError'].includes(error.name) ? 'missing' : 'unavailable'
  }
}

// Do not parse long signal arrays on every live poll. The summary cache cannot
// keep a directory alive. Match path, identity, size and timestamp together.
const cache = new Map()
async function summary(id, path, handle, budget, isScore = false) {
  if (!handle || !globalThis.crypto?.subtle || ++budget.lookups > 512) return
  try {
    const file = await handle.getFile()
    if (!file.size || file.size > (isScore ? 4 : 32)*MiB) return
    const key = id + '/' + path
    const hit = cache.get(key), previous = hit?.ref.deref()
    if (previous && file.size === hit.size && file.lastModified === hit.modified &&
        (previous === handle || await handle.isSameEntry?.(previous))) return hit.value
    if (budget.linkBytes + file.size > 64*MiB) return
    budget.linkBytes += file.size
    const bytes = await file.arrayBuffer()
    const json = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes))
    let value
    if (isScore) {
      const [,name,number] = score.exec(path)
      const sha = json?.timingSha256
      if (json?.schema !== 'roccia.av/1' || json.name !== name || json.revision !== Number(number) ||
          (json.revision === 1 ? json.parentSha256 !== null : !digest(json.parentSha256)) ||
          !version(json.version) || !digest(sha) || json.music?.timing !== 'av/'+name+'/timing-'+sha+'.json' ||
          ![json.clock,json.usage,json.budget].every(record) ||
          ![json.clips,json.events,json.requests].every(Array.isArray)) return
      value = {name, revision:json.revision, version:json.version, timingSha256:sha,
        parent:json.parentSha256, sha256:await hash(bytes)}
    } else {
      const source = json?.source
      if (json?.schema !== 'roccia.timing/1' || source?.by !== 'Roccia Music' || !binding(source)) return
      const {project,version,arrangementSha256} = source
      value = {project,version,arrangementSha256,timingSha256:await hash(bytes)}
    }
    if (typeof WeakRef === 'function') {
      cache.set(key, {ref:new WeakRef(handle),size:file.size,modified:file.lastModified,value})
      if (cache.size > 128) cache.delete(cache.keys().next().value)
    }
    return value
  } catch (error) {
    if (error.name === 'NotAllowedError') throw error
    // A partially written or unavailable map does not prevent visual review.
  }
}

// handles contains exclusively entries enumerated by the bounded project scan.
// All identifiers from a score must agree with the timing bytes and directory.
export async function projectLinks(id, handles, budget) {
  const revisions = new Map(), exports = [], links = [], history = [], used = new Set()
  for (const path of handles.keys()) {
    const match = score.exec(path)
    if (match) {
      const [,name,number] = match
      if (!revisions.has(name)) revisions.set(name, [])
      revisions.get(name).push(Number(number))
    } else if (asset.test(path)) exports.push(path)
  }
  for (const [name,numbers] of revisions) {
    const latest = numbers.length
    if (numbers.includes(0) || Math.max(...numbers) !== latest) continue
    // Walk the bounded tail backward. Read one extra parent to verify the
    // last displayed predecessor. Never promote a historical row to head.
    const rows = [], timings = new Map()
    let expected, valid = true
    for (let revision=latest; revision>=Math.max(1,latest-8); revision--) {
      const path = 'av/'+name+'/'+String(revision).padStart(8,'0')+'.json'
      const item = await summary(id,path,handles.get(path),budget,true)
      if (!item || (expected && item.sha256 !== expected)) { valid=false; break }
      expected = item.parent
      if (revision === latest-8) break
      const timing = 'av/'+name+'/timing-'+item.timingSha256+'.json'
      if (!timings.has(timing)) timings.set(timing, await summary(id,timing,handles.get(timing),budget))
      const link = timings.get(timing)
      if (!link || link.version !== item.version || link.timingSha256 !== item.timingSha256) {
        valid=false
        break
      }
      rows.push({...link,name,revision,path})
    }
    if (!valid) continue
    for (const row of rows) {
      if (row.revision === latest) links.push(row)
      else history.push({...row,historical:true})
      used.add(row.timingSha256)
    }
  }
  links.push(...history)
  // An exported map is a handoff, not proof that a film uses this song.
  for (const path of exports) {
    const [,name,v,prefix,timing] = asset.exec(path)
    const link = await summary(id,path,handles.get(path),budget)
    if (!link || link.version !== v || !link.arrangementSha256.startsWith(prefix) ||
        (timing && !link.timingSha256.startsWith(timing)) || used.has(link.timingSha256)) continue
    links.push({...link,name,revision:0,path})
    used.add(link.timingSha256)
  }
  return links
}
