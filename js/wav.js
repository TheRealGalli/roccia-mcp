// Roccia Studio (D): pure audio-buffer helpers, no DOM, node-testable.
// encodeWav / parseWav, loudness per step (envelopes), the raw recording used by REGISTRA and the take slicing.

// ------------------------------------------------------------------ WAV

/**
 * channels: Float32Array[] (1 or more, same length), sampleRate, bitDepth 16 | 24 (PCM) or 32 (float, format 3).
 * Returns an ArrayBuffer holding a complete RIFF/WAVE file.
 */
export function encodeWav(channels, sampleRate, bitDepth = 24) {
  if (!channels || !channels.length) throw new Error('encodeWav: no channels');
  if (![16, 24, 32].includes(bitDepth)) throw new Error(`encodeWav: bitDepth ${bitDepth} not supported`);
  const { v, o } = wavHeader(channels.length, channels[0].length, sampleRate, bitDepth);
  writeSamples(v, o, channels, bitDepth);
  return v.buffer;
}

function wavHeader(nch, n, sampleRate, bitDepth) {
  const float = bitDepth === 32;
  const bps = bitDepth / 8;
  const blockAlign = nch * bps;
  const dataBytes = n * blockAlign;
  const fmtSize = float ? 18 : 16;
  const factBytes = float ? 12 : 0;
  const total = 12 + (8 + fmtSize) + factBytes + 8 + dataBytes;
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  let o = 0;
  const str = (s) => { for (let i = 0; i < s.length; i++) v.setUint8(o++, s.charCodeAt(i)); };
  str('RIFF'); v.setUint32(o, total - 8, true); o += 4; str('WAVE');
  str('fmt '); v.setUint32(o, fmtSize, true); o += 4;
  v.setUint16(o, float ? 3 : 1, true); o += 2;
  v.setUint16(o, nch, true); o += 2;
  v.setUint32(o, sampleRate, true); o += 4;
  v.setUint32(o, sampleRate * blockAlign, true); o += 4;
  v.setUint16(o, blockAlign, true); o += 2;
  v.setUint16(o, bitDepth, true); o += 2;
  if (float) {
    v.setUint16(o, 0, true); o += 2;                       // cbSize
    str('fact'); v.setUint32(o, 4, true); o += 4; v.setUint32(o, n, true); o += 4;
  }
  str('data'); v.setUint32(o, dataBytes, true); o += 4;
  return { v, o };
}

function writeSamples(v, o, channels, bitDepth) {
  const nch = channels.length, n = channels[0].length, float = bitDepth === 32;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      let x = channels[c][i];
      if (!(x === x)) x = 0;                                // NaN guard
      if (float) {
        v.setFloat32(o, x, true); o += 4;
        continue;
      }
      x = x < -1 ? -1 : x > 1 ? 1 : x;
      if (bitDepth === 16) {
        v.setInt16(o, Math.round(x < 0 ? x * 0x8000 : x * 0x7fff), true); o += 2;
      } else {
        let s = Math.round(x < 0 ? x * 0x800000 : x * 0x7fffff);
        if (s < 0) s += 0x1000000;
        v.setUint8(o++, s & 0xff); v.setUint8(o++, (s >> 8) & 0xff); v.setUint8(o++, (s >> 16) & 0xff);
      }
    }
  }
  return o;
}

/** Reads a PCM 8/16/24/32 or float 32/64 WAV back: {sampleRate, bitDepth, format, channels: Float32Array[]}. */
export function parseWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('parseWav: not a RIFF/WAVE file');
  let o = 12;
  let fmt = null;
  let data = null;
  while (o + 8 <= v.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      const nch = v.getUint16(body + 2, true);
      const sampleRate = v.getUint32(body + 4, true);
      const bitDepth = v.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = v.getUint16(body + 24, true);   // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, nch, sampleRate, bitDepth };
    } else if (id === 'data') {
      data = { o: body, size: Math.min(size, v.byteLength - body) };
    }
    o = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('parseWav: missing fmt or data chunk');
  const { format, nch, sampleRate, bitDepth } = fmt;
  const bps = bitDepth / 8;
  const n = Math.floor(data.size / (bps * nch));
  const channels = Array.from({ length: nch }, () => new Float32Array(n));
  let p = data.o;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      let x;
      if (format === 3) x = bitDepth === 64 ? v.getFloat64(p, true) : v.getFloat32(p, true);
      else if (bitDepth === 8) x = (v.getUint8(p) - 128) / 128;
      else if (bitDepth === 16) x = v.getInt16(p, true) / 0x8000;
      else if (bitDepth === 24) {
        let s = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getUint8(p + 2) << 16);
        if (s & 0x800000) s -= 0x1000000;
        x = s / 0x800000;
      } else x = v.getInt32(p, true) / 0x80000000;
      channels[c][i] = x;
      p += bps;
    }
  }
  return { sampleRate, bitDepth, format, channels };
}

// ------------------------------------------------------------------ loudness per step

/**
 * Mean square per step (channels averaged), from `start` (frames) for `steps` steps of `stepS` seconds.
 * steps defaults to as many as the audio covers. Returns Float32Array.
 */
export function stepPower(channels, sampleRate, stepS, { start = 0, steps = null } = {}) {
  const n = channels[0] ? channels[0].length : 0;
  const stepF = stepS * sampleRate;
  const count = steps ?? Math.max(0, Math.ceil((n - start) / stepF));
  const out = new Float32Array(count);
  if (!(stepF > 0)) return out;
  const nch = channels.length;
  for (let k = 0; k < count; k++) {
    const a = start + Math.round(k * stepF);
    const b = Math.min(n, start + Math.round((k + 1) * stepF));
    if (a >= n) break;
    let sum = 0;
    for (let c = 0; c < nch; c++) {
      const ch = channels[c];
      for (let i = a; i < b; i++) sum += ch[i] * ch[i];
    }
    const len = Math.max(1, (b - a) * nch);
    out[k] = sum / len;
  }
  return out;
}

// Long stems can start playing while their waveform is still being drawn.
// Read bounded slices instead of retaining channel views across a yield
// (starting a Web Audio source can detach those views). Keep the exact
// stepPower rounding and summation order, including the last partial step.
export function* stemPower(buffer, stepS) {
  const size = buffer.sampleRate * stepS;
  if (!(size > 0) || !Number.isFinite(size)) return new Float32Array();
  const out = new Float32Array(Math.ceil(buffer.length / size));
  const scratch = new Float32Array(Math.min(buffer.length, Math.ceil(size)));
  let work = 0;
  for (let k = 0; k < out.length; k++) {
    const start = Math.round(k * size);
    const end = Math.min(buffer.length, Math.round((k + 1) * size));
    if (start >= end) continue;
    let sum = 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      buffer.copyFromChannel(scratch, c, start);
      for (let j = 0; j < end - start; j++) sum += scratch[j] * scratch[j];
    }
    const count = (end - start) * buffer.numberOfChannels;
    out[k] = sum / count;
    work += count;
    if (work >= 131072 && k + 1 < out.length) {
      work = 0;
      yield;
    }
  }
  return out;
}

/** Mean square → 0..1 on a dB scale (floorDb..0 dBFS RMS). */
export function powerToLevel(p, floorDb = -48) {
  if (!(p > 0)) return 0;
  const db = 10 * Math.log10(p);
  if (db <= floorDb) return 0;
  return db >= 0 ? 1 : (db - floorDb) / -floorDb;
}

/** Linear amplitude → dBFS (−Infinity for silence). */
export function ampToDb(a) {
  return a > 0 ? 20 * Math.log10(a) : -Infinity;
}

// ------------------------------------------------------------------ recording

/**
 * The raw input of one recording, as chunks stamped with the AudioContext frame of their first sample.
 * Takes are slices of it, so changing the latency offset afterwards just slices again.
 * meter = {startFrame, stepFrames}: also accumulates the mean square per absolute step from startFrame (live dots).
 */
export class RawRecording {
  constructor({ maxChannels = 2, meter = null } = {}) {
    this.maxChannels = maxChannels;
    this.chunks = [];           // {frame, chans: Float32Array[]}
    this.channels = 0;
    this.meter = meter;
    this.stepSum = new Map();   // step index -> [sum, count]
  }

  get firstFrame() {
    return this.chunks.length ? this.chunks[0].frame : null;
  }

  get endFrame() {
    if (!this.chunks.length) return null;
    const c = this.chunks[this.chunks.length - 1];
    return c.frame + c.chans[0].length;
  }

  push(frame, chans) {
    if (!chans || !chans.length || !chans[0].length) return;
    const cs = chans.slice(0, this.maxChannels);
    this.channels = Math.max(this.channels, cs.length);
    const last = this.chunks[this.chunks.length - 1];
    if (last && frame < last.frame) return;                 // out of order: drop
    this.chunks.push({ frame, chans: cs });
    if (this.meter) this._meter(frame, cs);
  }

  _meter(frame, cs) {
    const { startFrame, stepFrames } = this.meter;
    const n = cs[0].length;
    for (let i = 0; i < n; ) {
      const rel = frame + i - startFrame;
      if (rel < 0) { i = Math.min(n, i + (-rel)); continue; }
      const k = Math.floor(rel / stepFrames);
      const stepEnd = Math.ceil((k + 1) * stepFrames) + startFrame - frame;
      const j = Math.min(n, Math.max(i + 1, stepEnd));
      let sum = 0;
      for (const ch of cs) for (let x = i; x < j; x++) sum += ch[x] * ch[x];
      const acc = this.stepSum.get(k) || [0, 0];
      acc[0] += sum; acc[1] += (j - i) * cs.length;
      this.stepSum.set(k, acc);
      i = j;
    }
  }

  /** Mean square of absolute meter step k (0 when nothing was recorded there). */
  stepPowerAt(k) {
    const a = this.stepSum.get(k);
    return a && a[1] ? a[0] / a[1] : 0;
  }

  /** Float32Array per channel for frames [start, start+length); missing audio is silence. */
  slice(start, length) {
    const nch = Math.max(1, this.channels);
    const out = Array.from({ length: nch }, () => new Float32Array(Math.max(0, length)));
    const end = start + length;
    let lo = 0;
    let hi = this.chunks.length;
    while (lo < hi) {                                        // first chunk ending after start
      const mid = (lo + hi) >> 1;
      const c = this.chunks[mid];
      if (c.frame + c.chans[0].length <= start) lo = mid + 1; else hi = mid;
    }
    for (let i = lo; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (c.frame >= end) break;
      const a = Math.max(start, c.frame);
      const b = Math.min(end, c.frame + c.chans[0].length);
      for (let ch = 0; ch < nch; ch++) {
        const src = c.chans[Math.min(ch, c.chans.length - 1)];
        out[ch].set(src.subarray(a - c.frame, b - c.frame), a - start);
      }
    }
    return out;
  }

  /** Drop chunks that end before `frame` (memory). */
  dropBefore(frame) {
    let k = 0;
    while (k < this.chunks.length && this.chunks[k].frame + this.chunks[k].chans[0].length <= frame) k++;
    if (k) this.chunks.splice(0, k);
  }
}

/**
 * Where the takes are in a recording: take k = frames [startFrame + k*takeFrames, + takeFrames).
 * endFrame = last recorded frame. final = true when the recording stopped: a last partial take is kept when it covers
 * at least minFraction of the window (padded with silence later, so every take is exactly the window).
 * Returns [{index, start, filled}] (filled = recorded frames in it).
 */
export function takeLayout(startFrame, takeFrames, endFrame, { final = false, minFraction = 0.25 } = {}) {
  const out = [];
  if (endFrame == null || !(takeFrames > 0) || endFrame <= startFrame) return out;
  const full = Math.floor((endFrame - startFrame) / takeFrames);
  for (let k = 0; k < full; k++) out.push({ index: k, start: startFrame + k * takeFrames, filled: takeFrames });
  if (final) {
    const rest = endFrame - (startFrame + full * takeFrames);
    if (rest > 0 && rest >= minFraction * takeFrames) {
      out.push({ index: full, start: startFrame + full * takeFrames, filled: rest });
    }
  }
  return out;
}

/**
 * Interface inputs are often stereo with the mic on one side only (input 1 of a 2-in card), or a mono mic copied to
 * both sides. Returns [mono] in those cases (the loud side), else the two channels.
 */
export function chooseChannels(channels, { silentDb = -30, sameDb = -40 } = {}) {
  if (channels.length < 2) return channels.slice(0, 1);
  const power = [0, 0, 0];
  addStereoPower(power, channels);
  const mono = monoChannel(power, silentDb, sameDb);
  return mono == null ? channels.slice(0, 2) : [channels[mono]];
}

function addStereoPower(power, channels) {
  const [l, r] = channels;
  let [pl, pr, pd] = power;
  for (let i = 0; i < l.length; i++) {
    pl += l[i] * l[i];
    pr += r[i] * r[i];
    const d = l[i] - r[i];
    pd += d * d;
  }
  power[0] = pl; power[1] = pr; power[2] = pd;
}

function monoChannel([pl, pr, pd], silentDb = -30, sameDb = -40) {
  const loud = Math.max(pl, pr);
  if (!(loud > 0)) return 0;
  const rel = (p) => 10 * Math.log10(Math.max(p, 1e-30) / loud);
  if (rel(Math.min(pl, pr)) < silentDb) return pl >= pr ? 0 : 1;
  if (rel(pd) < sameDb) return 0;
  return null;
}

// Up to 256 KiB of scratch PCM for stereo. Yield to a browser task, not just
// a microtask, so the canvas can paint and Cancel can interrupt a long take.
export const RECORDING_BLOCK = 32768;
const yieldToBrowser = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));

/** Encode exactly `length` frames of a RawRecording to PCM24, zero-padding
 * after `filled`. Only automatic inputs get a first pass to choose channels
 * across the entire take. Explicit stereo must stay stereo even if silent. */
export async function encodeRecording(raw, start, length, sampleRate,
  { filled = length, autoChannels = false, cancelled = () => false, inspect = null } = {}) {
  const frames = Math.min(filled, length);
  const count = Math.max(1, raw.channels);
  const power = autoChannels && count === 2 ? [0, 0, 0] : null;
  let first = true;
  let deadline = 0;
  async function blocks(write) {
    for (let at = 0; at < frames; at += RECORDING_BLOCK) {
      if (cancelled()) return false;
      const n = Math.min(RECORDING_BLOCK, frames - at);
      write(raw.slice(start + at, n));
      if (at + n < frames && (first || performance.now() >= deadline)) {
        first = false;
        await yieldToBrowser();
        deadline = performance.now() + 4;
      }
    }
    return true;
  }
  if (power && !await blocks(channels => addStereoPower(power, channels))) return null;
  if (cancelled()) return null;
  const mono = power ? monoChannel(power) : null;
  const { v, o } = wavHeader(mono == null ? count : 1, length, sampleRate, 24);
  let offset = o;
  const done = await blocks(channels => {
    const output = mono == null ? channels : [channels[mono]];
    // Inspect the exact, bounded take slices during the existing yielding
    // write pass. Exclude count-in, post-roll and any final WAV padding.
    inspect?.(output);
    offset = writeSamples(v, offset, output, 24);
  });
  return done && !cancelled() ? v.buffer : null;
}

/** Pads or cuts every channel to exactly `length` frames. */
export function fitLength(channels, length) {
  return channels.map((ch) => {
    if (ch.length === length) return ch;
    const out = new Float32Array(length);
    out.set(ch.subarray(0, Math.min(length, ch.length)));
    return out;
  });
}
