import {liveReview} from './live-review.js?v=8c2e4d0146aca6'
import { projectLinks } from './review-links.js?v=8c2e4d0146aca6'
// One row per Vision project. No paths from JSON, media reads or persisted handles.
// Limits count skipped directory entries too. Reject incomplete scans on overflow
// so a refresh cannot silently replace a good index with a truncated one.
const PROJECT = /^[a-z0-9][\w-]{0,60}$/i
const LIMITS = { projects: 256, directory: 4096, total: 24000, json: 65536, jsonTotal: 4194304 }
const areas = new Set(['av', 'assets', 'out', 'versions', '.monitor', 'documents', 'documenti',
  'scenes', 'renders', 'render', 'models', 'images', 'revisions', 'film', 'cinema', 'Solidi', 'studio'])
const valid = name => name && !name.startsWith('.') && !/[\\/:\x00-\x1f\x7f]/.test(name)
const temporary = err => ['NotFoundError', 'NotReadableError', 'TypeMismatchError'].includes(err.name)
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

async function permission(dir) {
  if (dir.queryPermission && await dir.queryPermission({ mode: 'read' }) !== 'granted') {
    throw new DOMException('Vision', 'NotAllowedError')
  }
}

async function entries(dir, budget) {
  const list = []
  const iterator = dir.entries ? dir.entries() : dir.values()
  for await (const entry of iterator) {
    if (list.length >= LIMITS.directory || ++budget.entries > LIMITS.total) {
      throw new RangeError('Vision · input limit')
    }
    list.push(Array.isArray(entry) ? entry : [entry.name, entry])
  }
  return list.sort(([a], [b]) => compare(a, b))
}

async function child(dir, name, budget) {
  if (!dir.getDirectoryHandle) {
    return (await entries(dir, budget)).find(([n, h]) => n === name && h.kind === 'directory')?.[1]
  }
  try {
    return await dir.getDirectoryHandle(name, { create: false })
  } catch (error) {
    if (!temporary(error)) throw error
  }
}

function descend(parts, name) {
  if (!parts.length) return areas.has(name)
  if (!valid(name)) return false
  const area = parts[0]
  if (area === '.monitor') return parts.length === 1 && /^d-[a-z0-9][a-z0-9_-]{0,60}$/.test(name)
  if (area === 'av') return parts.length === 1 && PROJECT.test(name)
  if (area === 'versions' || area === 'revisions') return parts.length === 1 && PROJECT.test(name)
  // Covers out/<work>-studio/ and out/av-edit/<edit>/, without frame caches.
  return parts.length < 3 && !/^(?:frames?|fotogrammi|cache|tmp|node_modules)$/i.test(name)
}

function fileKind(name, area) {
  if (/\.matter\.json$/i.test(name)) return 'other'
  if (area === 'versions') return /^\d{3,8}\.json$/.test(name) ? 'scene' : null
  if (area === '.monitor') return /^r[1-9]\d*\.json$/.test(name) ? 'scene' : null
  if (/\.(mp4|mov|m4v|webm|mkv)$/i.test(name)) return 'video'
  if (/\.(rvp|glb|gltf|obj|stl|ply)$/i.test(name)) return 'model'
  if (/\.(png|jpe?g|webp|heic|heif|avif|gif|svg)$/i.test(name)) return 'image'
  if (/\.(visions|mtl)$/i.test(name)) return 'other'
  if (!/\.json$/i.test(name) || /\.timing\.json$/i.test(name)) return null
  if (/^(risultato|project|manifest|metadata)\.json$/i.test(name)) return 'other'
  if (area === 'assets') return null
  return 'scene'
}

function versionOf(path) {
  const snapshot = /^versions\/[^/]+\/(\d+)\.json$/.exec(path)
  if (snapshot) return 'v' + Number(snapshot[1])
  const tag = [...path.matchAll(/(?:^|[-_./ ])([vr])(\d+)(?=[-_. /]|$)/gi)].at(-1)
  return tag ? tag[1].toLowerCase() + Number(tag[2]) : ''
}

async function readProject(id, directory, budget) {
  const files = []
  const visited = new Set()
  const sources = []
  const exchange = new Map()
  async function walk(dir, parts) {
    const list = await entries(dir, budget)
    if (parts[0] === 'out' && parts.length > 1 && list.some(([n]) => n === 'archiviata')) return
    for (const [name, handle] of list) {
      const path = [...parts, name].join('/')
      if (visited.has(path)) continue
      visited.add(path)
      try {
        if (handle.kind === 'directory') {
          if (descend(parts, name)) await walk(handle, [...parts, name])
          continue
        }
        if (handle.kind !== 'file' || !valid(name)) continue
        if (parts[0] === 'av' || (parts.length === 1 && parts[0] === 'assets' && name.endsWith('.timing.json'))) {
          if (handle.name === name && name.endsWith('.json')) exchange.set(path, handle)
          continue
        }
        const kind = fileKind(name, parts[0])
        if (!kind) continue
        const file = await handle.getFile()
        const size = file.size
        const modified = Number.isFinite(file.lastModified) ? file.lastModified : 0
        files.push({ path, kind, size, modified, version: versionOf(path) })
        if (!parts.length && /\.json$/i.test(name) && size > 0 && size <= LIMITS.json && typeof file.text === 'function') {
          sources.push({ name, file })
        }
      } catch (error) {
        if (!temporary(error)) throw error
      }
    }
  }
  await walk(directory, [])

  // Prefer an explicit project title, then a same-name or sole work. An
  // unfinished JSON document remains listed even when its title isn't ready.
  const rank = name => /^(project|manifest|metadata)\.json$/i.test(name) ? 0 : name === id + '.json' ? 1 : 2
  sources.sort((a, b) => rank(a.name) - rank(b.name))
  const single = sources.filter(s => rank(s.name) > 0).length === 1
  let title
  let video = false
  for (const { name, file } of sources.slice(0, 8)) {
    if (budget.bytes + file.size > LIMITS.jsonTotal) break
    budget.bytes += file.size
    try {
      const data = JSON.parse(await file.text())
      if (Array.isArray(data?.acts) || Array.isArray(data?.shots)) video = true
      const value = typeof data?.title === 'string' && data.title.trim()
      if (!title && value && !/[<>\\/\x00-\x1f\x7f]/.test(value) && (rank(name) < 2 || single)) {
        title = value.slice(0, 100)
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !temporary(error)) throw error
    }
  }
  files.sort((a, b) => b.modified - a.modified || compare(a.path, b.path))
  const kinds = new Set(files.map(file => file.kind))
  const kind = video || kinds.has('video') ? 'video' : kinds.has('model') ? 'model' :
    kinds.has('image') ? 'image' : 'other'
  const links = await projectLinks(id, exchange, budget)
  return liveReview({ id, links, title: title || id, kind, updated: files[0]?.modified ?? 0, files, directory })
}

// Accept the Vision installation or its projects folder directly. only is the
// exact, case-sensitive project slug used by engine/project.js.
export async function scan(vision, { only } = {}) {
  if (vision?.kind !== 'directory') throw new TypeError('Vision · directory')
  if (only !== undefined && (typeof only !== 'string' || !PROJECT.test(only))) {
    throw new TypeError('Vision · id')
  }
  const budget = { entries: 0, bytes: 0, linkBytes: 0, lookups: 0 }
  await permission(vision)
  const home = vision.name === 'projects' ? vision : await child(vision, 'projects', budget)
  if (!home) return []
  if (home !== vision) await permission(home)
  const rows = []
  const projects = only === undefined ? await entries(home, budget) : [[only, await child(home, only, budget)]]
  const seen = new Set()
  for (const [id, dir] of projects) {
    if (dir?.kind !== 'directory' || !PROJECT.test(id) || seen.has(id) || dir.name !== id) continue
    seen.add(id)
    if (seen.size > LIMITS.projects) throw new RangeError('Vision · project limit')
    try {
      rows.push(await readProject(id, dir, budget))
    } catch (error) {
      if (!temporary(error)) throw error
    }
  }
  await permission(vision)
  return rows.sort((a, b) => b.updated - a.updated || compare(a.id, b.id))
}
