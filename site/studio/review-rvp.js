// Local preview only. Read selected rows, never interpret a project or a recipe.
const HEADER = 48
const ROWS = 4096
const MAX_POINTS = 2_000_000
const MAX_SAMPLE = 60_000
const HASH_LIMIT = 2 * 1024 * 1024

function check(ok, code = 'INVALID') {
  if (!ok) {
    const error = new Error('RVP_' + code)
    error.code = error.message
    throw error
  }
}

async function slice(file, offset, length, signal) {
  signal?.throwIfAborted()
  check(offset + length <= file.size, 'INCOMPLETE')
  const bytes = await file.slice(offset, offset + length).arrayBuffer()
  signal?.throwIfAborted()
  check(bytes.byteLength === length, 'INCOMPLETE')
  return new Uint8Array(bytes)
}

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

// The compressed payload has a byte plane for each column. Only transpose
// the sampled rows. A block stored at full length is already row-major.
async function inflate(bytes, capacity) {
  check(typeof DecompressionStream === 'function', 'UNSUPPORTED')
  let stream
  try { stream = new DecompressionStream('deflate-raw') }
  catch { check(false, 'UNSUPPORTED') }
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  const planes = new Uint8Array(capacity)
  let written = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      check(written + value.length <= capacity, 'BLOCK')
      planes.set(value, written)
      written += value.length
    }
    check(written === capacity, 'BLOCK')
    return planes
  } catch {
    await reader.cancel().catch(() => {})
    check(false, 'BLOCK')
  } finally {
    reader.releaseLock()
  }
}

// RVP has surface directions even when the file contains only a point cloud.
// The compact format stores a folded octahedral normal in two signed words.
function illumination(data, offset, compact) {
  let nx, ny, nz, light, metal
  if (compact) {
    nx = data.getInt16(offset + 6, true) / 32767
    ny = data.getInt16(offset + 8, true) / 32767
    nz = 1 - Math.abs(nx) - Math.abs(ny)
    const fold = Math.max(0, -nz)
    nx += nx < 0 ? fold : -fold
    ny += ny < 0 ? fold : -fold
    light = data.getUint8(offset + 10) / 255
    metal = data.getUint8(offset + 11) / 255
  } else {
    nx = data.getFloat32(offset + 16, true)
    ny = data.getFloat32(offset + 20, true)
    nz = data.getFloat32(offset + 24, true)
    light = data.getFloat32(offset + 12, true)
    metal = data.getFloat32(offset + 28, true)
  }
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
  // Older exports can omit the surface direction. Keep their colour preview.
  if (!(length > 0.1 && length < 2)) return {}
  return { nx: nx / length, ny: ny / length, nz: nz / length,
    light: light >= 0 && light <= 1 ? light : 0,
    metal: metal >= 0 && metal <= 1 ? metal : 0 }
}

function point(data, offset, compact) {
  const coord = i => compact
    ? data.getInt16(offset + 2 * i, true) * 900 / 32767
    : data.getFloat32(offset + 4 * i, true)
  const x = coord(0), y = coord(1), z = coord(2)
  check(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 900, 'POINT')
  const part = compact
    ? data.getUint16(offset + 15, true) + 65536 * data.getUint8(offset + 17)
    : data.getFloat32(offset + 44, true)
  check(Number.isInteger(part) && part >= 0 && part <= 0xffffff, 'POINT')
  let rgb = 0
  for (let i = 0; i < 3; i++) {
    const channel = compact ? data.getUint8(offset + 12 + i) : coord(8 + i) * 255
    check(channel >= 0 && channel <= 255, 'POINT')
    rgb = rgb * 256 + Math.round(channel)
  }
  return { x, y, z, part, ...illumination(data, offset, compact), color: '#' + rgb.toString(16).padStart(6, '0') }
}

// Contiguous windows bound file I/O even when the point count reaches millions.
// Include both ends to retain the progressive LOD and parts appended at the end.
function windows(count, size) {
  const n = Math.min(64, size, count === size ? 1 : Math.max(2, Math.ceil(count / 256)))
  const ranges = []
  for (let i = 0; i < n; i++) {
    const before = Math.floor(size * i / n)
    const start = before + Math.round((count - size) * i / Math.max(1, n - 1))
    ranges.push({ start, end: start + Math.floor(size * (i + 1) / n) - before })
  }
  return ranges
}

export async function decode(file, limit = 12000, signal) {
  check(file && Number.isSafeInteger(file.size) && typeof file.slice === 'function')
  check(Number.isSafeInteger(limit) && limit > 0, 'LIMIT')
  const header = await slice(file, 0, HEADER, signal)
  const h = view(header)
  const magic = String.fromCharCode(...header.subarray(0, 4))
  const count = h.getUint32(4, true), width = h.getUint32(8, true), tag = h.getUint32(12, true)
  const raw = magic === 'RVP1'
  check(raw ? tag === 0 && width === 48 :
    magic === 'RVP2' && ((tag === 1 && width === 48) || (tag === 2 && width === 18)))
  check(count >= 100 && count <= MAX_POINTS, 'COUNT')
  const blocks = Math.ceil(count / ROWS)
  const payload = file.size - HEADER
  check(payload >= (raw ? count * width : blocks * 5), 'INCOMPLETE')
  check(payload <= count * width + (raw ? 0 : blocks * 4))
  const digest = header.subarray(16)
  check(digest.some(byte => byte !== 0), 'INCOMPLETE')

  // Web Crypto has no streaming digest. Verify small packs in full, without
  // allocating the entire model for large previews.
  let buffer
  if (payload <= HASH_LIMIT && globalThis.crypto?.subtle) {
    const prefix = raw ? 0 : 16
    const input = new Uint8Array(prefix + payload)
    input.set(header.subarray(0, prefix))
    buffer = input.subarray(prefix)
    buffer.set(await slice(file, HEADER, payload, signal))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
    signal?.throwIfAborted()
    check(hash.every((value, i) => value === digest[i]), 'CHECKSUM')
  }
  const read = (at, length) => buffer
    ? buffer.subarray(at - HEADER, at - HEADER + length)
    : slice(file, at, length, signal)
  const size = Math.min(count, limit, MAX_SAMPLE)
  const ranges = windows(count, size)
  const points = []
  if (raw) {
    for (const { start, end } of ranges) {
      const data = view(await read(HEADER + width * start, (end - start) * width))
      signal?.throwIfAborted()
      for (let i = 0; i < data.byteLength; i += width) points.push(point(data, i, false))
    }
  } else {
    let at = HEADER, range = 0
    const row = new Uint8Array(width)
    const single = view(row)
    for (let first = 0; first < count; first += ROWS) {
      const rows = Math.min(count - first, ROWS)
      check(at + 4 <= file.size, 'INCOMPLETE')
      const length = view(await read(at, 4)).getUint32(0, true)
      signal?.throwIfAborted()
      at += 4
      check(length > 0 && length <= rows * width, 'BLOCK')
      check(at + length <= file.size, 'INCOMPLETE')
      if (ranges[range]?.start < first + rows) {
        const bytes = await read(at, length)
        signal?.throwIfAborted()
        const packed = length < rows * width
        const planes = packed ? await inflate(bytes, rows * width) : null
        signal?.throwIfAborted()
        const data = view(bytes)
        while (ranges[range]?.start < first + rows) {
          const { start, end } = ranges[range]
          for (let i = Math.max(0, start - first); i < Math.min(rows, end - first); i++) {
            if (packed) {
              for (let j = 0; j < width; j++) row[j] = planes[j * rows + i]
              points.push(point(single, 0, tag === 2))
            } else points.push(point(data, i * width, tag === 2))
          }
          if (end > first + rows) break
          range++
        }
      }
      at += length
    }
    check(at === file.size && points.length === size)
  }
  return { points, count }
}
