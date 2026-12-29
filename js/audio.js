// Roccia MCP (D): the sound engine → store.services.audio (contract §7.5).
//
// Two engines on one transport:
//   'render'    the rendered mix (one AudioBufferSourceNode from an offset, looped natively); with solo/mute the
//               bus stems of the render play in sync instead (loaded lazily, freed when not needed);
//   'anteprima' a live sampler built from the SongModel, with a look-ahead scheduler, following the engine's rules
//               (root_midi retune by playback rate, choke, max_s, align_end, gains, balance pan, stems looped).
// The pure functions at the top (transport math, plans, envelopes) are exported for node tests.
// Nothing runs at import time: createAudio(store) does the work, and the AudioContext is created on first need.

import { currentMaster } from './riferimento.js';
import { matchingPrint, manualOnly, versionPrint } from './mix-auto.js';
import { vocalRack } from './auto-voce.js';
import { backingTap } from './primo-mix.js';
import { voiceSlot } from './vista-geo.js';
import { colorTransfer } from './scolpisci-geo.js';
import { createBus } from './bus-compressor.js';
import { createSculptLive } from './sculpt-live.js';
import { savedSculpt } from './gesto.js';
import { monitor } from './livelli.js';
import { stepPower, stemPower, powerToLevel } from './wav.js';
import { pyRound, stemPeriod } from './model-split.js';

const MIX_SR = 48000; // Music render clock, independent of the playback device
export const HORIZON = 0.12;          // s scheduled ahead
export const TICK_MS = 25;
export const FADE = 0.004;            // default cut fade, also used for transport and stems
const sampleRelease = ms => Number.isFinite(ms) && ms >= 4 && ms <= 250 ? ms / 1000 : FADE;
export const LIMITER_DELAY = 0.006;   // look-ahead of Chrome's DynamicsCompressor on the master path
export const CHASE = { minLen: 1.0, minRest: 0.1 };   // on a jump, hits still sounding are restarted mid-way
const NYQ_OFF = 1e9;                  // "no filter" markers
const HP_OFF = 5;

export const dbToLin = (db) => Math.pow(10, (Number(db) || 0) / 20);

// Compensation for isolated preview and the initial setting of a new layer.
// Never applied during track playback or timbre replacement. A 50 ms
// window avoids treating release tails as quiet attacks. Not a LUFS meter.
const previewLevels = new WeakMap();
const layerLevels = new WeakMap();
export function isolatedGain(buffer, playedSeconds = Infinity) {
  if (!buffer?.numberOfChannels || !buffer.length || !buffer.sampleRate) return 1;
  // Only measure the part reached by a layer. A choir's crescendo after
  // several seconds says little about a shaker-length attack. Store one
  // recent cutoff per buffer in addition to the whole-sample measurement.
  const length = Math.min(buffer.length, Math.ceil(playedSeconds * buffer.sampleRate));
  if (!(length > 0)) return 1;
  const levels = length < buffer.length ? layerLevels : previewLevels;
  const cached = levels.get(buffer);
  if (cached?.length === length) return cached.gain;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const size = Math.max(1, Math.round(buffer.sampleRate * .05));
  const n = Math.min(length, buffer.sampleRate * 10);
  let peak = 0, power = 0;
  for (let begin = 0; begin < n; begin += size) {
    const end = Math.min(n, begin + size);
    let sum = 0;
    for (const data of channels) for (let i = begin; i < end; i++) {
      const v = data[i];
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
    power = Math.max(power, sum / (channels.length * Math.min(size, n)));
  }
  let gain = 1;
  if (power > 1e-6 && Number.isFinite(power)) {
    const delta = .6 * (-14 - 10 * Math.log10(power));
    // Preserve differences, leave 2 dB of headroom when lifting. Don't
    // boost a long file whose unmeasured end might be reached by retuning.
    const lift = n === length ? Math.max(1, dbToLin(-2) / peak) : 1;
    gain = Math.min(lift, dbToLin(Math.max(-7, Math.min(6, delta))));
  }
  levels.set(buffer, { length, gain });
  return gain;
}

// ------------------------------------------------------------------ transport math (pure)

/** Playback rate for a hit: 2^((note − root_midi)/12) when both are numbers, times the live transposition. */
export function rateFor(note, root, semis = 0) {
  let st = 0;
  if (typeof root === 'number' && Number.isFinite(root) && note != null && Number.isFinite(Number(note))) {
    st = Number(note) - root;
  }
  st += Number(semis) || 0;
  return Math.abs(st) < 1e-3 ? 1 : Math.pow(2, st / 12);
}

// Live previews operate on the playback graph only. STIRA trades pitch
// preservation for instant feedback while dragging.
function liveRate(live) {
  const ratio = live?.bake?.effetto === 'stretch' ? live.bake.parametri?.ratio : 1;
  return Math.pow(2, (live?.semis || 0) / 12) / (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
}

// The shaper also works without AudioWorklet. Where supported, follow the
// quantizer with a stereo sample-and-hold, retaining phase between blocks.
const holdModules = new WeakMap();
function loadHold(ctx) {
  if (!holdModules.has(ctx)) {
    const code = `
      class Hold extends AudioWorkletProcessor {
        constructor() {
          super();
          this.left = 0;
          this.period = 1;
          this.held = new Float32Array(2);
          this.port.onmessage = e => { this.period = e.data; };
        }
        process([input], [output]) {
          if (!this.period) return false;
          if (!input.length) { this.left = 0; return true; }
          for (let i = 0; i < output[0].length; i++) {
            if (this.left === 0) {
              this.held[0] = input[0][i];
              this.held[1] = (input[1] || input[0])[i];
              this.left = this.period;
            }
            this.left--;
            output[0][i] = this.held[0];
            output[1][i] = this.held[1];
          }
          return true;
        }
      }
      registerProcessor('roccia-hold', Hold);`;
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code);
    holdModules.set(ctx, ctx.audioWorklet.addModule(url));
  }
  return holdModules.get(ctx);
}

// An automatic repeat is a clock boundary, never a user loop or a passage selection.
function activeLoop(tr) {
  const L = tr.loop ?? tr.repeat;
  return L && L[1] > L[0] && tr.startSong < L[1] ? L : null;
}

// Count only explicit loops, independently of repaint frequency.
export function loopPass(c,tr) {
  if (!tr.loop || !activeLoop(tr)) return null;
  const [a,b]=tr.loop;
  const raw=tr.startSong+Math.max(0,c-tr.startCtx);
  return raw<a ? null : 1+Math.floor((raw-a)/(b-a)+1e-9);
}

/** Song seconds at context time c. tr = {startCtx, startSong, loop: [A, B] seconds | null}. */
export function songAt(c, tr) {
  if (c <= tr.startCtx) return tr.startSong;
  const raw = tr.startSong + (c - tr.startCtx);
  const range = activeLoop(tr);
  if (!range) return raw;
  const [A, B] = range;
  if (raw < B) return raw;
  return A + ((raw - A) % (B - A));
}

/** The context interval [c0, c1) as song spans [{c0, s0, s1}], split where the loop wraps. */
export function songSpans(c0, c1, tr) {
  const out = [];
  let c = Math.max(c0, tr.startCtx);
  if (!(c1 > c)) return out;
  let s = songAt(c, tr);
  const range = activeLoop(tr);
  if (!range) {
    out.push({ c0: c, s0: s, s1: s + (c1 - c) });
    return out;
  }
  const [A, B] = range;
  let guard = 0;
  while (c1 - c > 1e-9 && guard++ < 100000) {
    if (B - s <= 1e-9) s = A;
    const len = Math.min(B - s, c1 - c);
    out.push({ c0: c, s0: s, s1: s + len });
    c += len;
    s += len;
  }
  return out;
}

/** First index with hits[i].start >= s (hits sorted by start). */
export function lowerBound(hits, s) {
  let lo = 0;
  let hi = hits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (hits[mid].start < s) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/**
 * Hits to start for the song span [s0, s1): [{hit, offset}] where offset (song s) > 0 means "start mid-way".
 * chase = {minLen, minRest} on a jump (play, seek, loop wrap): stems and long one-shots already sounding at s0.
 */
export function hitsInSpan(hits, s0, s1, chase = null) {
  const out = [];
  const i0 = lowerBound(hits, s0);
  if (chase) {
    for (let i = chase.from == null ? 0 : lowerBound(hits, chase.from); i < i0; i++) {
      const h = hits[i];
      const rest = h.start + h.dur - s0;
      if (rest > (chase.minRest ?? 0.1) && (h.stem || h.dur >= (chase.minLen ?? 1))) out.push({ hit: h, offset: s0 - h.start });
    }
  }
  for (let i = i0; i < hits.length && hits[i].start < s1; i++) out.push({ hit: hits[i], offset: 0 });
  return out;
}

/**
 * choke / max_s / align_end of one event, as the engine resolves them: the event's own value, else its part's,
 * else the track's. dur_steps (durSteps) caps max_s. arrTrack = the raw arrangement track (for part lookups).
 */
export function eventRules(track, e, arrTrack, stepS) {
  const part = arrTrack && Array.isArray(arrTrack.parts) && e.part != null ? arrTrack.parts[e.part] : null;
  const pick = (k, d) => {
    if (e[k] !== undefined) return e[k];
    if (part && part[k] !== undefined) return part[k];
    if (track && track[k] !== undefined && track[k] !== null) return track[k];
    if (arrTrack && arrTrack[k] !== undefined) return arrTrack[k];
    return d;
  };
  let maxS;
  if (e.max_s !== undefined) maxS = e.max_s;                     // already final (engine-style event)
  else {
    maxS = pick('max_s', null);
    const ds = e.durSteps ?? e.dur_steps;
    if (ds) {
      const d = ds * stepS;
      maxS = maxS ? Math.min(maxS, d) : d;
    }
  }
  return { choke: !!pick('choke', false), align_end: !!pick('align_end', false), max_s: maxS || null };
}

/**
 * The hits of a sound track, as the engine places them (mixer._add + place):
 *   start = t, or t − length for align_end (then placed at max(0, start));
 *   choke: ends at the next event's t; max_s: ends at start + max_s; release_ms fades inside the cut (default 4 ms);
 *   gain = event vel (part vel × part gain already in it) × sound gain.
 * events sorted by t: [{t, vel, note, ...}], rules(e, j) → {choke, max_s, align_end}.
 * Returns [{start, dur, fade, gain, rate, t, choke, i, open, full}] sorted by start; open = the length without
 * max_s (choke and the end still cut), full = the whole sample: a live max_s may make a hit longer, not only shorter.
 */
export function planSound(events, { bufDur, root_midi = null, soundGain = 1, rules = null, endS = Infinity, scale = 1 } = {}) {
  const hits = [];
  const n = events.length;
  for (let j = 0; j < n; j++) {
    const e = events[j];
    const r = rules ? rules(e, j) : { choke: !!e.choke, max_s: e.max_s || null, align_end: !!e.align_end };
    const rate = rateFor(e.note, root_midi) * scale;
    const dur0 = bufDur / rate;
    const start = r.align_end ? e.t - dur0 : e.t;
    const chokeAt = r.choke && j + 1 < n ? events[j + 1].t : null;
    let until = chokeAt;
    if (r.max_s) until = until != null ? Math.min(until, start + r.max_s) : start + r.max_s;
    const at = Math.max(0, start);
    let len = dur0;
    let fade = 0;
    if (until != null && until - at < len) { len = until - at; fade = sampleRelease(e.release_ms); }
    if (at + len > endS) { len = endS - at; fade = FADE; }
    // A silent event can still have stopped its predecessor. Skip only
    // after deciding that predecessor's choke against the original list.
    if (!(len > 0) || e.vel === 0 || (len <= 1 / MIX_SR &&
        pyRound((at + len) * MIX_SR) <= pyRound(at * MIX_SR))) continue;
    let open = dur0;
    if (chokeAt != null && chokeAt - at < open) open = chokeAt - at;
    if (at + open > endS) open = endS - at;
    hits.push({ start: at, dur: len, fade: Math.min(fade, len), gain: (e.vel ?? 1) * soundGain, rate,
      t: e.t, choke: r.choke, i: j, open: Math.max(len, open), full: dur0 });
  }
  hits.sort((a, b) => a.start - b.start || a.i - b.i);
  return hits;
}

/**
 * Placements of a stem track (engine stem_loops): every part loops from `from` every length_bars (default: the file
 * length rounded to bars) and the last loop is cut at `to`. loops = model loops [{bar, toBar, lengthBars, gain}]
 * (raw parts {from, to, length_bars, gain_db} are accepted too). Returns [{t, bar, gain, cutAt}].
 */
export function stemPlacements(loops, barS, bufDur) {
  const out = [];
  for (const lp of loops || []) {
    const from = Number(lp.bar ?? lp.from ?? 0);
    const to = Number(lp.toBar ?? lp.to ?? from);
    const L = stemPeriod(from, to, lp.lengthBars ?? lp.length_bars, Math.max(1, pyRound(bufDur / barS)));
    const gain = lp.gain_db != null ? dbToLin(lp.gain_db) : (lp.gain ?? 1);
    if (!(L > 0)) continue;
    for (let b = from; b < to - 1e-9; b += L) {
      out.push({ t: b * barS, bar: b, gain, cutAt: b + L > to || lp.offset_s != null ? to * barS : null,
        ...(lp.offset_s ? { offset_s: lp.offset_s } : {}) });
    }
  }
  return out;
}

/** Placements → hits (same shape as planSound, stem: true). */
export function planStem(placements, bufDur, endS = Infinity) {
  const hits = [];
  placements.forEach((p, i) => {
    let len = bufDur - (p.offset_s || 0);
    let cut = false;
    if (p.cutAt != null && p.cutAt - p.t < len) { len = p.cutAt - p.t; cut = true; }
    if (p.t + len > endS) { len = endS - p.t; cut = true; }
    if (len > 1e-6) hits.push({ start: p.t, dur: len, fade: cut ? Math.min(FADE, len) : 0, gain: p.gain, rate: 1, stem: true, i, ...(p.offset_s ? {offset_s:p.offset_s} : {}) });
  });
  hits.sort((a, b) => a.start - b.start || a.i - b.i);
  return hits;
}

// The mixer rounds each absolute edge independently. Rounding just the duration
// moves fractional cuts by a sample, which matters when comping adjacent pieces.
export function stemWindow(hit, rate, frames) {
  const start = pyRound(hit.start * rate);
  const skip = pyRound((hit.offset_s || 0) * rate);
  const available = Math.max(0, frames - skip);
  const length = hit.fade ? Math.max(0, Math.min(available, pyRound((hit.start + hit.dur) * rate) - start)) : available;
  const attack = skip ? Math.min(length, pyRound(.005 * rate)) : 0;
  const release = hit.fade && length < frames - skip ? Math.min(length, Math.floor(FADE * rate)) : 0;
  return { start, skip, length, attack, release };
}

export function stemFadeAt({ length, attack, release }, i) {
  const up = i < attack ? i / Math.max(1, attack - 1) : 1;
  const down = release > 1 && i >= length - release ? (length - 1 - i) / (release - 1) : 1;
  return up * down;
}

// The mixer sorts coincident volume, pan and send points by value. The
// incoming ramp ends at the minimum and playback continues from the maximum.
// Filters keep the written order. Only inspect ties next to the requested bar.
function automationEdge(points, i, direction, filter) {
  const time = points[i][0];
  let value = points[i][1];
  if (!filter) {
    for (let j = i + direction; j >= 0 && j < points.length && points[j][0] === time; j += direction) {
      value = direction > 0 ? Math.min(value, points[j][1]) : Math.max(value, points[j][1]);
    }
  }
  return value;
}

/** Time-sorted knots. Interpolate filter frequencies in log Hz, other values linearly. */
export function automationAt(points, bar, type = '') {
  if (!points || !points.length) return null;
  const n = points.length;
  const filter = type === 'lp' || type === 'hp';
  // Like np.interp, select the last knot at the exact time, including time zero.
  let lo = -1;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= bar) lo = mid; else hi = mid;
  }
  if (lo < 0) return automationEdge(points, 0, 1, filter);
  const v0 = automationEdge(points, lo, -1, filter);
  if (hi === n || bar === points[lo][0]) return v0;
  const v1 = automationEdge(points, hi, 1, filter);
  const f = (bar - points[lo][0]) / (points[hi][0] - points[lo][0]);
  if (filter && v0 > 0 && v1 > 0) return Math.exp(Math.log(v0) + f * (Math.log(v1) - Math.log(v0)));
  return v0 + f * (v1 - v0);
}

/** Balance law of the engine (core.dsp.pan): [left gain, right gain]. */
export function balance(p) {
  const x = Math.max(-1, Math.min(1, Number(p) || 0));
  return [Math.min(1, 1 - x), Math.min(1, 1 + x)];
}

/** The project path of a SongModel: model.project is the path string (model.js), or an object with .p. */
export function projectOf(model) {
  const pr = model && model.project;
  return typeof pr === 'string' ? pr : (pr && pr.p) || null;
}

function trackOf(model, id) {
  if (!model) return null;
  if (model.byId && typeof model.byId.get === 'function') return model.byId.get(id) || null;
  return (model.tracks || []).find((t) => t.id === id) || null;
}

/** Render mode: which buses sound with these mute/solo track ids. → {bus: bool} */
export function busAudibility(model, mute = [], solo = [], buses = null) {
  const all = buses || (model && model.buses) || [];
  const busOf = (id) => trackOf(model, id)?.bus;
  const soloB = new Set((solo || []).map(busOf).filter(Boolean));
  const muteB = new Set((mute || []).map(busOf).filter(Boolean));
  const out = {};
  for (const b of all) out[b] = (soloB.size ? soloB.has(b) : true) && !muteB.has(b);
  return out;
}

// A rendered vocal bus cannot isolate the lead from its doubles. Borrow
// the sampler while a voice is muted, then honour the chosen mode again.
export function mutedVoice(model, ids) {
  return ids.some(id => {
    const t = trackOf(model, id);
    return voiceSlot(t) !== 0;
  });
}

export function needsStems(aud) {
  return Object.values(aud || {}).some((v) => !v);
}

export function trackAudible(track, mute = [], solo = []) {
  if (!track || track.mute) return false;
  if ((mute || []).includes(track.id)) return false;
  return !(solo && solo.length) || solo.includes(track.id);
}

/**
 * Loudness per sixteenth (0..1, −48..0 dB) of a stem track over the piece: the file's mean square per step placed
 * where the loops put it (overlaps add), times the gains.
 */
export function envelopeFromFile(filePow, placements, stepS, steps, gain = 1) {
  const acc = new Float64Array(steps);
  for (const p of placements) {
    // A clipped or shifted bucket can straddle two cells. Keep the actual
    // overlap instead of snapping both song position and source offset.
    const start = p.t / stepS;
    const stop = Math.min(steps, p.cutAt == null ? Infinity : p.cutAt / stepS);
    const skip = (p.offset_s || 0) / stepS;
    const g2 = (p.gain * gain) ** 2;
    for (let k = Math.floor(skip); k < filePow.length; k++) {
      const bucket = start + (k - skip);
      const lo = Math.max(0, start, bucket);
      const hi = Math.min(stop, bucket + 1);
      if (lo >= stop) break;
      for (let i = Math.floor(lo); i < hi; i++) {
        const weight = Math.min(i + 1, hi) - Math.max(i, lo);
        if (weight > 1e-9) acc[i] += filePow[k] * g2 * weight;
      }
    }
  }
  const out = new Float32Array(steps);
  for (let i = 0; i < steps; i++) out[i] = powerToLevel(acc[i]);
  return out;
}

/** 'render' only when the version has a render, the model is clean and nothing forces the live sampler. */
export function wantedMode({ hasRender, dirty, forced = null }) {
  return forced === 'anteprima' || dirty || !hasRender ? 'anteprima' : 'render';
}

/** A render path of a Version (project-relative) → studio-relative. */
export function renderRel(p, path) {
  if (!path) return null;
  if (!p || path.startsWith(p + '/')) return path;
  return `${p}/${path}`.replace(/\/+/g, '/');
}

export function songEndOf(model) {
  if (!model) return 0;
  if (Number.isFinite(model.durationS)) return model.durationS;
  const barS = model.barS || 240 / (model.bpm || 120);
  const end = model.end || {};
  const bar = end.bar ?? model.bars ?? 0;
  return bar * barS + (end.tail_s ?? 1.5);
}

/** Concurrency pool: at most `limit` jobs; low-priority (prio > 0) jobs use at most `lowLimit` slots. */
export function createPool(limit = 6, lowLimit = 2) {
  const q = [];
  let active = 0;
  let activeLow = 0;
  function pump() {
    while (active < limit && q.length) {
      let idx = q.findIndex((j) => j.prio === 0);
      if (idx < 0) {
        if (activeLow >= lowLimit) break;
        idx = 0;
      }
      const job = q.splice(idx, 1)[0];
      const low = job.prio > 0;
      active++;
      if (low) activeLow++;
      job.started = true;
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => {
          active--;
          if (low) activeLow--;
          pump();
        });
    }
  }
  return {
    run(fn, prio = 0) {
      const job = { fn, prio, started: false };
      const promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      q.push(job);
      pump();
      return { promise, job };
    },
    promote(job) {
      if (job && !job.started) job.prio = 0;
      pump();
    },
    get active() { return active; },
    get queued() { return q.length; },
  };
}

function sameList(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const LIBRARY = /^(pack|starter|user):/;

/** setTimeout that never keeps node alive (tests); in the browser it is plain setTimeout. */
function later(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}

/** /api/onda encodes RMS as bytes (-60..0 dB). Average power, weighting the overlap
 *  with each sixteenth: a 10 ms hop rarely divides a musical step exactly. */
export function waveEnvelope({ durata_s: dur, hop_s: hop, db }, stepS) {
  if (!Number.isFinite(dur) || dur < 0 || !Number.isFinite(hop) || !(hop > 0)
      || !Number.isFinite(stepS) || !(stepS > 0) || typeof db !== 'string') throw new Error('onda non valida');
  const bytes = atob(db);
  // The server rounds duration to 0.1 ms, while hop_s retains sample precision.
  if (dur > bytes.length * hop + 0.000051 || dur < (bytes.length - 1) * hop - 0.000051) {
    throw new Error('durata dell’onda non valida');
  }
  const pow = new Float32Array(Math.ceil(dur / stepS));
  for (let k = 0; k < pow.length; k++) {
    const start = k * stepS;
    const end = Math.min(dur, (k + 1) * stepS);
    let sum = 0;
    for (let i = Math.floor(start / hop); i < bytes.length && i * hop < end; i++) {
      const v = bytes.charCodeAt(i);
      if (!v) continue;
      const overlap = Math.min(end, (i + 1) * hop) - Math.max(start, i * hop);
      sum += overlap * 10 ** (6 * (v / 255 - 1));
    }
    if (end > start) pow[k] = sum / (end - start);
  }
  return { pow, dur };
}

// ------------------------------------------------------------------ the engine

export function createAudio(store) {
  const hasWindow = typeof window !== 'undefined';
  // Only the dedicated vinyl player can play the stereo master in production.
  // Limit concurrent long WAV decodes while leaving room for hover.
  const liveOnly=!!store.state.liveOnly;
  const pool = createPool(liveOnly ? 3 : 6, 2);
  const S = {
    ctx: null, g: null,
    model: null, p: null, arrById: new Map(),
    playing: false, hasPos: false, pausedAt: 0,
    tr: { startCtx: 0, startSong: 0, loop: null },
    cursor: 0, lastS1: null,
    engine: liveOnly || store.state.mode === 'anteprima' ? 'anteprima' : 'render',
    wantMode: null, forced: null, isolation: null,
    loopBars: Array.isArray(store.state.loop) ? [...store.state.loop] : null,
    mute: [...(store.state.mute || [])], solo: [...(store.state.solo || [])],
    tracks: new Map(),        // id -> track node
    plans: new Map(),         // id -> {sig, hits, buffer, key}
    phraseTrial: false,
    overrides: new Map(),     // id -> {ref, root_midi, buffer?} (temporary audition)
    auditionRequests: new Map(), previewParents: null, previewVariants: new Map(),
    live: new Map(),          // id -> {gain_db, pan, eq, lp, hp, reverb, semis, max_s, bake}
    cache: new Map(),         // key -> {key, ref, p, file, buffer, error, promise, job, tracked, lastUse}
    fileEnv: new Map(),       // key|stepS -> {pow, dur}
    envCache: new Map(),      // track id -> {track, fe, env}
    renderVoices: [], renderUsesStems: false, renderEnd: null, comparisonBuffer: null,
    reports: new Map(), trimDb: -2, monitorMix: null, firstMix: null,
    prog: { total: 0, done: 0, failed: 0, label: '' },
    timer: null, playToken: 0, switchToken: 0, previewToken: 0, previewVoice: null,
    toastDone: false, envTimer: null, stemFreeTimer: null, modeFreeTimer: null, sinkId: null,
  };

  // ---------------------------------------------------------------- context and master graph
  function ensureCtx() {
    if (S.ctx) return S.ctx;
    const AC = hasWindow && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    const ctx = new AC({ latencyHint: 'interactive' });
    S.ctx = ctx;
    const out = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 1;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    const master = ctx.createGain();
    master.gain.value = dbToLin(S.trimDb);
    const renderIn = ctx.createGain();
    const liveOut = ctx.createGain();
    liveOut.connect(out);
    master.connect(limiter);
    // Fast transients can overshoot the compressor. Keep the live path
    // linear through -0.92 dBFS, then roll off smoothly before full scale.
    // The existing render bypasses both processors.
    if (ctx.createWaveShaper) {
      const guard = ctx.createWaveShaper();
      const curve = new Float32Array(4097);
      for (let i=0; i<curve.length; i++) {
        const x=i/2048-1;
        curve[i]=Math.abs(x)<=.9 ? x : Math.sign(x)*(.9+.07*Math.tanh((Math.abs(x)-.9)/.07));
      }
      guard.curve=curve;
      limiter.connect(guard);
      guard.connect(liveOut);
    } else limiter.connect(liveOut);
    renderIn.connect(out);
    out.connect(ctx.destination);
    const split = ctx.createChannelSplitter(2);
    const aL = ctx.createAnalyser();
    const aR = ctx.createAnalyser();
    // Match the resolution of the main and selected-track spectra.
    // Even the first 30–44 Hz interval needs at least one bin.
    aL.fftSize = aR.fftSize = Math.min(32768, Math.max(4096, 2 ** Math.ceil(Math.log2(ctx.sampleRate / 12))));
    aL.smoothingTimeConstant = aR.smoothingTimeConstant = 0.65;
    out.connect(split);
    split.connect(aL, 0);
    split.connect(aR, 1);
    const preview = ctx.createGain();
    preview.gain.value = 0.8;
    preview.connect(limiter);
    S.g = { out, limiter, master, renderIn, liveOut, aL, aR, preview, buses: new Map(), reverbIn: null,
      bufL: new Float32Array(aL.fftSize), bufR: new Float32Array(aR.fftSize) };
    try {
      const saved = hasWindow && window.localStorage && localStorage.getItem('roccia.audio.uscita');
      if (saved && typeof ctx.setSinkId === 'function') {
        ctx.setSinkId(saved === 'default' ? '' : saved).then(() => { S.sinkId = saved; }).catch(() => {});
      }
    } catch { /* storage blocked */ }
    return ctx;
  }

  function outLatency() {
    const c = S.ctx;
    if (!c) return 0;
    const usesLimiter = S.engine === 'anteprima' || S.renderUsesStems;
    return (c.outputLatency || 0) + (c.baseLatency || 0) + (usesLimiter ? LIMITER_DELAY : 0);
  }

  const busTrials=new Map(), busProcessors=new Map();
  let busFallback=false;
  function busSetting(name) {
    return busTrials.has(name) ? busTrials.get(name) : S.model?.arr?.buses?.[name]?.compressor;
  }

  function busNode(name) {
    let b = busProcessors.get(name);
    if (!b) {
      // Auto routes its vocal-follow EQ from a stable bus output.
      const output=S.ctx.createGain();
      output.connect(S.g.master);
      S.g.buses.set(name,output);
      b = createBus(S.ctx,output,()=>{
        if (!busFallback) store.emit('toast', {testo:'Somma · compressore Web Audio approssimato', tipo:'info'});
        busFallback=true;
      });
      b.update(busSetting(name));
      busProcessors.set(name,b);
    }
    return b.input;
  }

  function ensureReverb() {
    if (S.g.reverbIn) return S.g.reverbIn;
    const ctx = S.ctx;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 250;
    const conv = ctx.createConvolver();
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.6);
    const ir = ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let seed = 1234567 + c * 7654321;
      for (let i = 0; i < len; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = seed / 2147483648 - 1;
        const t = i / sr;
        d[i] = noise * Math.exp(-t * 2.7) * (t < 0.012 ? t / 0.012 : 1);
      }
    }
    conv.normalize = true;
    conv.buffer = ir;
    const ret = ctx.createGain();
    ret.gain.value = 0.6;
    hp.connect(conv);
    conv.connect(ret);
    ret.connect(S.g.master);
    S.g.reverbIn = hp;
    return hp;
  }

  // ---------------------------------------------------------------- per-track chain
  // input (gain × volume automation) → [eq] → [hp] → [lp] → split → gL/gR (balance) → merge → out (mute/solo) → bus
  function trackNode(t) {
    let n = S.tracks.get(t.id);
    if (n) return n;
    const ctx = S.ctx;
    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    const split = ctx.createChannelSplitter(2);
    const gL = ctx.createGain();
    const gR = ctx.createGain();
    const merge = ctx.createChannelMerger(2);
    const out = ctx.createGain();
    split.connect(gL, 0);
    split.connect(gR, 1);
    gL.connect(merge, 0, 0);
    gR.connect(merge, 0, 1);
    merge.connect(out);
    out.connect(busNode(t.bus || 'main'));
    n = { id: t.id, bus: t.bus || 'main', input, split, gL, gR, merge, out, hp: null, lp: null, send: null,
      auto: null, voices: new Set(), lastChoke: null };
    S.tracks.set(t.id, n);
    wire(n);
    return n;
  }

  let sculptLive;
  // Arrangement snapshots are immutable. Resolve insert ownership at most
  // once per row per snapshot, without retaining past edits or live trials.
  const storedSculpt = new Map();
  function sculptSteps(id) {
    const trial = S.live.get(id)?.sculpt;
    if (trial != null) return trial;
    if (!S.model?.arr) return null;
    if (!storedSculpt.has(id)) storedSculpt.set(id,savedSculpt(S.model.arr,id));
    return storedSculpt.get(id);
  }

  function setSculpt(n, wake = false) {
    // Keep silent rows inexpensive in large sessions. startVoice calls this
    // before scheduling the first hit, including a stopped audition.
    if (!wake && !n.voices.size && !n.rack && !n.sculptSend) return;
    const steps = sculptSteps(n.id);
    if (!steps?.length && !n.rack && !n.sculptSend) return;
    sculptLive ??= createSculptLive(S.ctx,S.g.master,later);
    sculptLive.update(n,steps,audible(trackOf(S.model,n.id)));
  }

  // A separate insert ahead of the editable strip. Rebuilding the normal EQ
  // or auditioning another chain must leave the monitor processors intact.
  function firstInsert(n,track) {
    const mix=S.layer ? (S.engine==='anteprima' && S.autoOn ? S.layer.preview : null) : S.firstMix;
    const cfg=mix && !(liveOnly && S.printed?.id===n.id) && track?.id===mix.id && track.ref===mix.stem && voiceSlot(track)===1 &&
      (S.printed?.id!==track.id || mix.settings?.master) ? mix.settings : null;
    const printed=!!cfg && S.printed?.id===n.id;
    if ((n.firstCfg || null)===cfg && !!n.printed===printed) return;
    detachMixTaps();
    detachSpectrum();
    n.printed=printed;
    n.vocalRack?.dispose();
    n.vocalRack=null;
    for (const f of n.firstNodes || []) f.disconnect();
    n.firstCfg=cfg;
    n.firstNodes=[];
    if (cfg?.master) {
      n.vocalRack=vocalRack(S.ctx,n,S.g,cfg,printed);
    } else if (cfg) {
      const hp=S.ctx.createBiquadFilter();
      hp.type='highpass';
      hp.frequency.value=cfg.hp_hz;
      hp.Q.value=-3;
      n.firstNodes.push(hp);
      for (const [hz,db,q] of cfg.eq) {
        const f=S.ctx.createBiquadFilter();
        f.type='peaking';
        f.frequency.value=hz;
        f.gain.value=db;
        f.Q.value=q;
        n.firstNodes.push(f);
      }
      const c=S.ctx.createDynamicsCompressor(), p=cfg.compressor;
      c.threshold.value=p.threshold_db;
      c.ratio.value=p.ratio;
      c.attack.value=p.attack_ms/1000;
      c.release.value=p.release_ms/1000;
      c.knee.value=p.knee_db;
      const trim=S.ctx.createGain();
      trim.gain.value=dbToLin(p.compensation_db);
      n.firstNodes.push(c,trim);
    }
    wire(n);
  }

  function wire(n) {
    try { n.input.disconnect(); } catch { /* not connected */ }
    let head = n.input;
    if (n.vocalRack) {
      head.connect(n.vocalRack.input);
      head=n.vocalRack.output;
      head.disconnect();
    }
    for (const f of [...(n.firstNodes || []), n.shape, n.hold, ...(n.eq || []), n.hp, n.lp]) {
      if (!f) continue;
      try { f.disconnect(); } catch { /* fresh */ }
      head.connect(f);
      head = f;
    }
    head.connect(n.split);
    if (n.send) head.connect(n.send);
  }

  // Growing/shrinking the EQ only changes the tail. Preserve the running
  // input, colour, earlier bells, filters and reverb connections upstream.
  function wireEqTail(n, start) {
    let head = n.eq[start - 1] || n.hold || n.shape || n.firstNodes?.at(-1) || n.vocalRack?.output || n.input;
    head.disconnect();
    for (let i = start; i < n.eq.length; i++) {
      head.connect(n.eq[i]);
      head = n.eq[i];
    }
    if (n.hp || n.lp) head.connect(n.hp || n.lp);
    else {
      head.connect(n.split);
      if (n.send) head.connect(n.send);
    }
  }

  // A group gesture sends the same transfer function to many rows.
  // WaveShaper copies its curve. Retain only the last table, never a drag history.
  let colorKey, colorCurve;
  function setColor(n, bake) {
    const fx = bake?.effetto;
    const p = bake?.parametri || {};
    const crush = fx === 'bitcrush';
    const drive = fx === 'saturate' ? Math.max(0, p.drive || 0) : 0;
    const bits = crush ? Math.max(1, Math.min(16, p.bits || 8)) : 0;
    const period = crush ? Math.max(1, Math.round(p.decimate || 1)) : 1;
    const key = crush || drive ? `${drive}/${bits}` : null;
    const ctx = S.ctx;
    let rewire = false;
    if (n.period !== period) {
      n.period = period;
      if (period === 1) {
        rewire = !!n.hold;
        n.hold?.port.postMessage(0);
        n.hold?.port.close();
        n.hold?.disconnect();
        n.hold = null;
        n.loadingHold = false;
      } else if (n.hold) n.hold.port.postMessage(period);
      else if (!n.loadingHold && ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        n.loadingHold = true;
        loadHold(ctx).then(() => {
          if (S.tracks.get(n.id) !== n || n.period === 1 || n.hold) return;
          n.hold = new AudioWorkletNode(ctx, 'roccia-hold', { outputChannelCount: [2] });
          n.hold.port.postMessage(n.period);
          wire(n);
        }).catch(() => { /* Quantization alone if worklets are blocked. */ });
      }
    }
    if ((n.color ?? null) === key) {
      if (rewire) wire(n);
      return;
    }
    n.color = key;
    if (!key) {
      n.shape?.disconnect();
      n.shape = null;
      wire(n);
      return;
    }
    if (colorKey !== key) {
      colorCurve = new Float32Array(4097);
      const transfer = colorTransfer(drive, bits);
      for (let i = 0; i < colorCurve.length; i++) colorCurve[i] = transfer(i / 2048 - 1);
      colorKey = key;
    }
    const fresh = !n.shape;
    n.shape ??= ctx.createWaveShaper();
    n.shape.curve = colorCurve;
    if (fresh || rewire) wire(n);
  }

  // Keep small sessions prewired so an isolated tap has no setup cost.
  const lazyEQ = () => (S.model?.tracks.length ?? 0) >= 12;

  // Peaking EQ uses linear Q. Unlike hp/lp, it is not expressed in dB.
  // Change the graph only if the number of active bands changes. A short
  // fade to unity keeps removal and undo smooth on a sustained stem.
  function setTrackEQ(n, now, wake = false) {
    const bands = monitorEQ(n.id,S.live.get(n.id)?.eq ?? S.arrById.get(n.id)?.eq ?? trackOf(S.model, n.id)?.eq);
    // Applying a macro to an arrangement can create hundreds of silent
    // filters. Defer idle strips until the scheduler queues their first hit.
    n.eqDormant = !wake && !n.voices.size && !n.eq?.length && lazyEQ() && !!bands?.length;
    if (n.eqDormant) return;
    if (!n.eq && !bands?.length) return;
    const wired = n.eq?.length ?? 0;
    let count = 0;
    if (Array.isArray(bands)) for (const band of bands) {
      if (!Array.isArray(band) || band.length !== 3 || !band.every(Number.isFinite)) continue;
      const [hz, db, q] = band;
      if (!db || hz < 20 || hz > 22000 || Math.abs(db) > 24 || q < .1 || q > 30) continue;
      const frequency = Math.min(hz, S.ctx.sampleRate * .499);
      const eq = n.eq ??= [];
      let f = eq[count++];
      if (!f) {
        f = S.ctx.createBiquadFilter();
        f.type = 'peaking';
        // Several hundred sample-rate coefficient ramps can starve the
        // output even when a meter upstream is still reporting a signal.
        // On large mixes keep the 12 ms smoothing, evaluated once per
        // render quantum. The audio itself is still filtered at full rate.
        if (lazyEQ()) {
          for (const p of [f.frequency, f.Q, f.gain, f.detune]) {
            if (p?.automationRate === 'a-rate') {
              try { p.automationRate = 'k-rate'; } catch { /* fixed-rate engine */ }
            }
          }
        }
        immediate(f.frequency, frequency);
        immediate(f.Q, q);
        f.gain.value = n.voices.size ? 0 : db;
        eq.push(f);
      } else {
        set(f.frequency, frequency, now);
        set(f.Q, q, now);
      }
      set(f.gain, db, now);
    }
    if (count > wired) wireEqTail(n, wired);
    if (!n.eq || n.eqCount === count) return;
    n.eqCount = count;
    clearTimeout(n.eqTimer);
    if (count < n.eq.length) {
      for (let i = count; i < n.eq.length; i++) set(n.eq[i].gain, 0, now);
      n.eqTimer = later(() => {
        if (S.tracks.get(n.id) !== n) return;
        for (const f of n.eq.splice(count)) f.disconnect();
        wireEqTail(n, count);
      }, 120);
    }
  }

  // Keep the chain warm between adjacent hits. Only the EQ is reclaimed,
  // never downstream automation, reverb tails, or the track's meter tap.
  function idleEQ(n) {
    if (n.voices.size || !n.eqCount || n.idleTimer || !lazyEQ()) return;
    n.idleTimer = later(() => {
      n.idleTimer = null;
      if (S.tracks.get(n.id) !== n || n.voices.size || !n.eqCount || !lazyEQ()) return;
      clearTimeout(n.eqTimer);
      for (const f of n.eq) f.disconnect();
      n.eq.length = n.eqCount = 0;
      wireEqTail(n, 0);
      n.eqDormant = true;
    }, 1000);
  }

  function ensureFilter(n, type) {
    if (n[type]) return n[type];
    const f = S.ctx.createBiquadFilter();
    f.type = type === 'lp' ? 'lowpass' : 'highpass';
    f.frequency.value = type === 'lp' ? S.ctx.sampleRate / 2 : HP_OFF;
    f.Q.value = 20 * Math.log10(0.7071);
    n[type] = f;
    wire(n);
    return f;
  }

  // A measured impulse belongs on its own send. Discard a late decode
  // if the user has already left the trial or chosen a different room.
  function roomFor(n,ref) {
    if (n.roomRef===ref) return;
    n.roomRef=ref;
    n.room?.disconnect();
    n.room=null;
    if (n.send) {
      n.send.disconnect();
      n.send.connect(ensureReverb());
    }
    if (!ref) return;
    need(ref,S.p).then(buf=>{
      if (!buf || n.roomRef!==ref || S.tracks.get(n.id)!==n) return;
      const ctx=S.ctx, conv=ctx.createConvolver();
      const len=Math.min(buf.length,3*buf.sampleRate);
      const impulse=ctx.createBuffer(Math.min(2,buf.numberOfChannels),len,buf.sampleRate);
      for (let ch=0;ch<impulse.numberOfChannels;ch++) {
        const d=impulse.getChannelData(ch);
        d.set(buf.getChannelData(ch).subarray(0,len));
        const fade=Math.min(len,Math.round(buf.sampleRate*.03));
        for (let i=0;i<fade;i++) d[len-1-i]*=i/fade;
      }
      conv.buffer=impulse;
      const send=ensureSend(n);
      send.disconnect();
      send.connect(conv);
      conv.connect(S.g.master);
      n.room=conv;
    });
  }

  function ensureSend(n) {
    if (n.send) return n.send;
    n.send = S.ctx.createGain();
    n.send.gain.value = 0;
    n.send.connect(ensureReverb());
    wire(n);
    return n.send;
  }

  function prepAuto(list) {
    if (!Array.isArray(list) || !list.length) return null;
    const a = { volume: [], pan: [], lp: null, hp: null, reverb: null };
    for (const au of list) {
      if (!au || !Array.isArray(au.points) || !au.points.length) continue;
      const pts = au.points.map((p) => [Number(p[0]), Number(p[1])]).sort((x, y) => x[0] - y[0]);
      if (au.type === 'volume') a.volume.push(pts);
      else if (au.type === 'pan') a.pan.push(pts);
      else if ((au.type === 'lp' || au.type === 'hp') && !a[au.type]) a[au.type] = { pts, q: au.q || 0.8, legacy: au.v5_window };
      else if (au.type === 'reverb' && !a.reverb) a.reverb = pts;
    }
    return a.volume.length || a.pan.length || a.lp || a.hp || a.reverb ? a : null;
  }

  // Only for the persistent strip controls below. Their last destination,
  // not AudioParam.value (which is still ramping), tells us whether a new
  // automation event is necessary. A replaced node gets its own fresh state.
  const targets = new WeakMap();
  function immediate(param, v) {
    if (!Number.isFinite(v) || targets.get(param) === v) return;
    param.value = v;
    targets.set(param, v);
  }

  function set(param, v, t) {
    if (!Number.isFinite(v) || targets.get(param) === v) return;
    param.setTargetAtTime(v, t, 0.012);
    targets.set(param, v);
  }

  function dryChange(id) {
    return !S.autoOn && S.layer?.changes.get(id);
  }

  function monitorEQ(id,bands) {
    return manualOnly(bands,dryChange(id)?.eq);
  }

  function monitorAutomation(t) {
    return S.printed?.id===t.id ? [] : manualOnly(t.automation,dryChange(t.id)?.automation);
  }

  function stripSettings(tr, lv, au, bar) {
    let vol = 1;
    let pa = [1, 1];
    let lp = null;
    let hp = null;
    let send = 0;
    let q = 0.8;
    let qh = 0.8;
    if (au) {
      for (const pts of au.volume) vol *= dbToLin(automationAt(pts, bar));
      for (const pts of au.pan) {
        const b = balance(automationAt(pts, bar));
        pa = [pa[0] * b[0], pa[1] * b[1]];
      }
      const enabled = f => f && (!f.legacy || (bar >= f.pts[0][0] && bar <= f.pts.at(-1)[0] + .3 / (S.model?.barS || 1)));
      if (enabled(au.lp)) { lp = automationAt(au.lp.pts, bar, 'lp'); q = au.lp.q; }
      if (enabled(au.hp)) { hp = automationAt(au.hp.pts, bar, 'hp'); qh = au.hp.q; }
      if (au.reverb) send = Math.max(0, Math.min(1, automationAt(au.reverb, bar)));
    }
    if (lv.lp != null) { lp = lv.lp; q = 0.7071; }
    if (lv.hp != null) { hp = lv.hp; qh = 0.7071; }
    if (lv.reverb != null) send = Math.max(0, Math.min(1, lv.reverb));
    const correction=S.model?.arr?.meta?.constellation_mix?.[tr.id];
    const undo=!S.autoOn && !S.firstMix && correction?.ref===tr.ref ? correction?.db || 0 : 0;
    const included = S.printed?.id===tr.id ? S.printed.trim : 0;
    const gdb = (lv.gain_db ?? tr.gain_db ?? 0) - included - (dryChange(tr.id)?.gain || 0) - undo;
    const pb = balance(lv.pan ?? tr.pan ?? 0);
    return { lp, hp, q, qh, send, gdb, pb, vol, pa };
  }

  function applyTrackParams(n, bar, t) {
    const tr = trackOf(S.model, n.id);
    if (!tr) return;
    const {lp,hp,q,qh,send,gdb,pb,vol,pa} = stripSettings(tr,S.live.get(n.id) || {},n.auto,bar);
    set(n.input.gain, S.libraryOnly && S.libraryOnly !== n.id ? 0 : dbToLin(gdb) * vol, t);
    set(n.gL.gain, pb[0] * pa[0], t);
    set(n.gR.gain, pb[1] * pa[1], t);
    if (lp != null || n.lp) {
      const f = ensureFilter(n, 'lp');
      set(f.frequency, Math.min(lp ?? NYQ_OFF, S.ctx.sampleRate / 2), t);
      immediate(f.Q, 20 * Math.log10(q));
    }
    if (hp != null || n.hp) {
      const f = ensureFilter(n, 'hp');
      set(f.frequency, Math.max(hp ?? HP_OFF, HP_OFF), t);
      immediate(f.Q, 20 * Math.log10(qh));
    }
    n.sendLevel = send;
    if (send > 0) ensureSend(n);
    applyMonitor(n,tr,t);
  }

  // Post-fader headphone mix. The sculpt sends already pick up n.out.
  // The independent reverb send needs exactly the same gain once.
  function applyMonitor(n,track,now) {
    const gain = audible(track) ? (S.monitorMix?.[voiceSlot(track)] ?? 1)
      * (S.autoOn && !S.printed && track.id===S.layer?.id ? dbToLin(S.layer.levels[1]) : 1) : 0;
    set(n.out.gain,gain,now);
    n.vocalRack?.audible(gain>0);
    if (n.send) set(n.send.gain,gain*(n.sendLevel || 0),now);
  }

  function currentBar() {
    const barS = S.model?.barS || 1;
    return (S.playing && S.ctx ? songAt(S.ctx.currentTime, S.tr) : S.pausedAt) / barS;
  }

  // One unconnected side tap for the sound editor. Disconnect only this
  // destination: the track's existing bus must keep playing uninterrupted.
  let tap = null;
  function detachLevel() {
    if (!tap?.out) return;
    tap.out.disconnect(tap.analyser);
    tap.out = tap.id = null;
  }

  // One stereo tap per populated group. The shared meter reads only
  // analyser nodes and has no connections to the output.
  let taps=null;
  function detachMixTaps() {
    if (!taps) return;
    for (const tap of taps) {
      if (!tap) continue;
      const {sources,split}=tap;
      for (const out of sources) try { out.disconnect(split); } catch { /* removed track */ }
      split.disconnect();
    }
    taps=null;
  }
  // Tela and Suono share the same passive readers. A view change must
  // never reconnect an output, including the wet returns of Auto.
  function mixTaps() {
    if (!taps) {
      const groups=Array.from({length:3},()=>({sources:[],ids:[]}));
      for (const t of S.model.tracks) {
        const n=S.tracks.get(t.id);
        if (!n) continue;
        const {sources,ids}=groups[voiceSlot(t)];
        ids.push(t.id);
        if (n.out) sources.push(n.out);
        if (n.vocalRack?.returns) sources.push(n.vocalRack.returns);
      }
      taps=groups.map(({sources,ids})=>{
        if (!sources.length) return null;
        const split=S.ctx.createChannelSplitter(2);
        for (const out of sources) out.connect(split);
        const meters=[0,1].map(ch=>{
          const m=S.ctx.createAnalyser();
          m.fftSize=S.g.aL.fftSize;
          m.smoothingTimeConstant=.65;
          split.connect(m,ch);
          return m;
        });
        return {sources,split,ids,meters,aL:meters[0],aR:meters[1],buffer:new Float32Array(meters[0].fftSize)};
      });
    }
    return taps;
  }
  function mixPeaks() {
    if (!S.ctx || !S.model || S.engine!=='anteprima') return null;
    return mixTaps().map(tap=>{
      if (!tap) return 0;
      const {meters,buffer}=tap;
      let p=0;
      for (const m of meters) {
        m.getFloatTimeDomainData(buffer);
        for (let i=Math.max(0,buffer.length-1024);i<buffer.length;i++) p=Math.max(p,Math.abs(buffer[i]));
      }
      return Math.min(1,p);
    });
  }

  // Instrument LUFS are a zero-output sink. Wire it once for this set of
  // outputs and pause its calculations when the instrument list is hidden.
  let levels = null;
  function detachLevels() {
    levels?.reader.close();
    levels = null;
  }
  function prepareLevels() {
    if (!S.ctx?.audioWorklet || !S.model) return;
    const ids = S.model.tracks.filter(t=>t.ref && !voiceSlot(t)).map(t=>t.id);
    const outputs = ids.map(id=>S.tracks.get(id)?.out);
    if (levels && !levels.reader.stale && levels.outputs.length===outputs.length &&
        outputs.every((out,i)=>out===levels.outputs[i])) return;
    detachLevels();
    const reader = monitor(S.ctx, outputs, false);
    if (reader) levels = {reader,outputs};
  }

  let spectrumTap = null;
  function detachSpectrum() {
    if (!spectrumTap) return;
    const { outputs, split } = spectrumTap;
    for (const out of outputs) out.disconnect(split);
    split.disconnect();
    spectrumTap = null;
  }

  function syncTrackNodes() {
    // Committing a new EQ or automation snapshot does not change the
    // post-fader outputs. Only rebuild readers when their sources change.
    // firstInsert also releases both sets when replacing vocal returns.
    if (taps || spectrumTap) {
      const rows = S.model?.tracks;
      const changed = !rows || rows.length !== S.tracks.size ||
        rows.some((t,i) => {
          const n = S.tracks.get(t.id);
          return !n || n.meterIndex !== i || n.meterSlot !== voiceSlot(t);
        });
      if (changed) {
        detachMixTaps();
        detachSpectrum();
      }
    }
    if (!S.ctx) return;
    const now = S.ctx.currentTime;
    const ids = new Set(S.model?.tracks.map((t) => t.id));
    for (const [id, n] of S.tracks) {
      if (ids.has(id)) continue;
      if (tap?.out === n.out) detachLevel();
      n.room?.disconnect();
      n.vocalRack?.dispose();
      n.vocalRack=null;
      sculptLive?.clear(n);
      setColor(n, null);
      fadeVoices(n, now, true);
      setTimeout(() => { try { n.out.disconnect(); } catch { /* gone */ } }, 200);
      S.tracks.delete(id);
    }
    if (!S.model) return;
    const bar = currentBar();
    let index = 0;
    for (const t of S.model.tracks) {
      const n = trackNode(t);
      n.meterIndex = index++;
      n.meterSlot = voiceSlot(t);
      const bus = t.bus || 'main';
      if (n.bus !== bus) {
        if (tap?.out === n.out) detachLevel();
        n.out.disconnect(busNode(n.bus));
        n.out.connect(busNode(bus));
        n.bus = bus;
      }
      firstInsert(n,t);
      n.auto = prepAuto(monitorAutomation(t));
      const ir=t.automation?.find(a=>a.type==='reverb')?.reverb?.ir;
      roomFor(n,typeof ir==='string' && ir.startsWith('pack:') ? ir : undefined);
      setColor(n, S.live.get(n.id)?.bake);
      setTrackEQ(n, now);
      setSculpt(n);
      applyTrackParams(n, bar, now);
    }
    if (S.playing || levels) prepareLevels();
  }

  function updateAutomation(now) {
    if (!S.model) return;
    const bar = songAt(now, S.tr) / S.model.barS;
    for (const n of S.tracks.values()) {
      // Static live controls are already applied at pointer time. Only curves need ticking.
      if (n.auto) applyTrackParams(n, bar, now);
    }
  }

  // ---------------------------------------------------------------- voices
  // Approximate downward-only ATTACCO with a short per-hit gain envelope.
  // Keep the choke, velocity and cut envelopes on their own gain node.
  function softenAttack(v, bake) {
    const depth = bake?.effetto === 'multiband' ? Math.min(1, Math.max(0, bake.parametri?.depth || 0)) : 0;
    if (v.offset || (v.depth || 0) === depth) return;
    const now = S.ctx.currentTime;
    const length = Math.min(0.045, (v.end - v.when) * 0.6);
    const at = Math.max(v.when, now);
    if (at >= v.when + length) return;
    if (!v.attack) {
      v.attack = S.ctx.createGain();
      v.src.disconnect();
      v.src.connect(v.attack);
      v.attack.connect(v.g);
    }
    const p = v.attack.gain;
    p.cancelScheduledValues(at);
    p.setValueAtTime(1 - 0.95 * depth * (1 - (at - v.when) / length), at);
    p.linearRampToValueAtTime(1, v.when + length);
    v.depth = depth;
  }

  function startVoice(n, buf, { when, offset = 0, dur, fade = 0, gain = 1, rate = 1, base = rate, choke = false, fadeIn = false, stem = false }) {
    const ctx = S.ctx;
    if (!buf || !(dur > 0)) return null;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    const bufOffset = Math.max(0, offset);
    const full = (buf.duration - bufOffset) / rate;
    const len = Math.min(dur, full);
    if (!(len > 0)) return null;
    if (fadeIn) {
      // Fractional start times can expose one sample before the first
      // automation event. Make that sample silent too.
      g.gain.value = 0;
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(gain, when + 0.005);
    } else {
      g.gain.setValueAtTime(gain, when);
    }
    const cut = len < full - 1e-6;
    if (cut && fade > 0) {
      g.gain.setValueAtTime(gain, Math.max(when + (fadeIn ? 0.005 : 0), when + len - fade));
      g.gain.linearRampToValueAtTime(0, when + len);
    }
    if (n.idleTimer) {
      clearTimeout(n.idleTimer);
      n.idleTimer = null;
    }
    if (n.eqDormant) setTrackEQ(n, ctx.currentTime, true);
    if (!n.voices.size) {
      clearTimeout(n.sculptIdle);
      n.sculptIdle = null;
      setSculpt(n,true);
    }
    src.connect(g);
    g.connect(n.input);
    src.start(when, bufOffset);
    if (cut) src.stop(when + len + 0.005);
    const v = { src, g, when, end: when + len, gain, stem, base, offset, hasStop: cut };
    softenAttack(v, S.live.get(n.id)?.bake);
    n.voices.add(v);
    src.onended = () => {
      n.voices.delete(v);
      if (n.lastChoke === v) n.lastChoke = null;
      try { g.disconnect(); } catch { /* gone */ }
      idleEQ(n);
      if (!n.voices.size && (n.rack || n.sculptSend) && !n.sculptIdle) {
        n.sculptIdle = later(()=>{
          n.sculptIdle = null;
          if (!n.voices.size) sculptLive.clear(n);
        },3000);
      }
    };
    if (choke) {
      const prev = n.lastChoke;
      if (prev && prev !== v && prev.when < when && prev.end > when) cutVoice(prev, when);
      n.lastChoke = v;
    }
    return v;
  }

  function cutVoice(v, t) {
    v.stopping = true;
    const a = Math.max(v.when, t - FADE);
    const p = v.g.gain;
    try {
      if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(a);
      else p.cancelScheduledValues(a);
      p.setValueAtTime(v.gain, a);
      p.linearRampToValueAtTime(0, Math.max(a + 0.0005, t));
      v.src.stop(t + 0.005);
      v.end = Math.min(v.end, t);
    } catch { /* already stopped */ }
  }

  /** Stop a track's voices: not yet started → cancelled; sounding → 10 ms fade (only when `all`). */
  function fadeVoices(n, t, all = true) {
    for (const v of [...n.voices]) {
      if (v.when >= t) {
        try { v.src.stop(); } catch { /* not started */ }
        try { v.g.disconnect(); } catch { /* gone */ }
        n.voices.delete(v);
      } else if (all) {
        v.stopping = true;
        try {
          const p = v.g.gain;
          if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(t);
          else p.cancelScheduledValues(t);
          p.setTargetAtTime(0, t, 0.004);
          v.src.stop(t + 0.04);
        } catch { /* stopped */ }
      }
    }
    if (all) n.lastChoke = null;
  }

  function stopAnteprima(t) {
    for (const n of S.tracks.values()) fadeVoices(n, t, true);
  }

  // ---------------------------------------------------------------- decode cache
  function keyOf(ref, p, file) {
    if (file) return `file|${ref}`;
    if (!LIBRARY.test(ref)) return `${p || ''}|${ref}`;
    // Two project names for the same catalog sample share the pending decode too.
    return `lib|${store.services.api?.soundInfo?.(ref)?.ref || ref}`;
  }

  function entry(ref, p, { file = false, prio = 0 } = {}) {
    const key = keyOf(ref, p, file);
    let e = S.cache.get(key);
    if (e) {
      e.lastUse = Date.now();
      if (prio === 0 && e.job) pool.promote(e.job);
      return e;
    }
    e = { key, ref, p, file, buffer: null, error: null, tracked: false, lastUse: Date.now() };
    const { promise, job } = pool.run(async () => {
      if (S.cache.get(key) !== e) return null;
      const api = store.services.api;
      if (!api) throw new Error('api non pronta');
      const ab = file ? await api.readFile(ref) : await api.readSound(ref, p);
      if (S.cache.get(key) !== e) return null;
      const ctx = ensureCtx();
      if (!ctx) throw new Error('niente Web Audio');
      const buf = await ctx.decodeAudioData(ab);
      if (S.cache.get(key) === e) e.buffer = buf;
      return buf;
    }, prio);
    e.job = job;
    e.promise = promise.then(
      (buf) => {
        e.job = null;
        if (S.cache.get(key) === e) {
          onReady(e);
          if (!e.file) trimAuditions(e);
        }
        return buf;
      },
      (err) => {
        e.job = null;
        e.error = err || new Error('decodifica fallita');
        console.warn('[audio] non carico', ref, err);
        return null;
      },
    );
    S.cache.set(key, e);
    return e;
  }

  /** Resolves to the AudioBuffer (or null on error). visible: counted in the loading bar. */
  function need(ref, p, { file = false, prio = 0, label = 'CARICO I SUONI' } = {}) {
    const e = entry(ref, p, { file, prio });
    if (e.buffer || e.error) return Promise.resolve(e.buffer);
    if (prio === 0 && !e.tracked) {
      e.tracked = true;
      trackProgress(e, label);
    }
    return e.promise;
  }

  // A palette can exceed the hover budget before it becomes the current
  // model. Keep its references and the originals for a synchronous undo.
  const auditionPins = new Set();
  function release(key) {
    for (const keys of auditionPins) if (keys.has(key)) return;
    const e = S.cache.get(key);
    S.cache.delete(key);
    if (!e || !e.buffer) return;
    for (const [id, pl] of S.plans) {
      if (pl.buffer === e.buffer) S.plans.set(id, { sig: 'attesa', hits: null, buffer: null });
    }
  }

  // The song and its active substitutes are pinned. A long visit to the
  // library can otherwise retain every hovered PCM buffer until project close.
  function trimAuditions(newest) {
    const pinned = new Set();
    for (const keys of auditionPins) for (const key of keys) pinned.add(key);
    for (const track of S.model?.tracks || []) {
      const original = track.ref || track.stem || S.arrById.get(track.id)?.stem;
      if (original) pinned.add(keyOf(original, S.p));
      const replacement = S.overrides.get(track.id)?.ref;
      if (replacement) pinned.add(keyOf(replacement, S.p));
    }
    const size = e => (e.buffer?.length || 0) * (e.buffer?.numberOfChannels || 1) * 4;
    let bytes = 0;
    const free = [];
    for (const e of S.cache.values()) {
      if (e.file || e.job || pinned.has(e.key)) continue;
      bytes += size(e);
      if (e !== newest) free.push(e);
    }
    if (bytes <= 32 * 1024 * 1024 && free.length < 96) return;
    free.sort((a,b) => a.lastUse - b.lastUse);
    for (let i = 0; i < free.length && (bytes > 32 * 1024 * 1024 || free.length - i >= 96); i++) {
      bytes -= size(free[i]);
      release(free[i].key);
    }
  }

  function trackProgress(e, label) {
    const pr = S.prog;
    pr.total++;
    pr.label = pr.total === 1 ? label : pr.label === label ? label : 'CARICO I SUONI';
    reportProgress();
    e.promise.then((buf) => {
      if (pr !== S.prog) return;
      pr.done++;
      if (!buf && S.cache.get(e.key) === e) pr.failed++;
      reportProgress();
    });
  }

  function reportProgress() {
    const pr = S.prog;
    if (pr.done >= pr.total) {
      const failed = pr.failed;
      pr.total = pr.done = pr.failed = 0;
      store.set({ loading: null });
      if (failed) {
        const testo = (failed === 1 ? 'Un suono non si carica.' : failed + ' suoni non si caricano.') +
          ' Verifica i file del brano e della libreria.';
        store.emit('toast', { testo, tipo: 'errore' });
      }
      return;
    }
    const testo = pr.total > 1 ? `${pr.label} ${pr.done}/${pr.total}` : pr.label;
    store.set({ loading: { testo, frazione: pr.total ? pr.done / pr.total : 0 } });
  }

  function onReady(e) {
    const m = S.model;
    if (!m) return;
    const ids = [];
    let usedByStem = false;
    for (const t of m.tracks) {
      const { ref } = soundOf(t);
      if (ref && keyOf(ref, S.p) === e.key) {
        ids.push(t.id);
        if (t.kind === 'stem') usedByStem = true;
      }
    }
    if (usedByStem) fileEnvelope(e);
    if (!ids.length) return;
    const changed = rebuildPlans(new Set(ids));
    if (S.playing && S.engine === 'anteprima') reschedule(changed);
  }

  // ---------------------------------------------------------------- plans
  function soundOf(t) {
    const ov = S.overrides.get(t.id);
    if (ov) return { ref: ov.ref, root: typeof ov.root_midi === 'number' ? ov.root_midi : null };
    const ref = t.ref || t.stem || (t.kind === 'stem' ? S.arrById.get(t.id)?.stem : null) || null;
    return { ref, root: typeof t.root_midi === 'number' ? t.root_midi : null };
  }

  // model.makeSound retains the sample trim only on the same file.
  // Never apply it to a different file during a replacement preview.
  function sampleGain(t, ref) {
    return ref === t.ref ? dbToLin(t.sound_gain_db) : 1;
  }

  function scoreSignature(t) {
    const row = S.arrById.get(t.id);
    return JSON.stringify([t.kind, t.mute, t.sound_gain_db, t.choke, t.max_s, t.release_ms, t.align_end, t.note,
      row?.choke, row?.max_s, row?.align_end, row?.parts?.map(p => [p.choke, p.max_s, p.align_end]),
      t.kind === 'stem' ? t.loops : null, S.model.barS, S.model.stepS, songEndOf(S.model)]);
  }

  // buildModel already returns immutable, time-ordered notes. Keep the
  // fallback for hand-built previews, without sorting the caller's array.
  function orderedNotes(events) {
    for (let i = 1; i < events.length; i++) {
      if (events[i].t < events[i-1].t) return events.slice().sort((a,b) => a.t - b.t);
    }
    return events;
  }

  // Compare only fields read by planSound and eventRules. A mix commit
  // can rebuild thousands of unchanged notes. Avoid allocating a tuple,
  // serializing it and sorting it again for every one of those notes.
  function sameNotes(a,b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (x.t !== y.t || x.vel !== y.vel || x.note !== y.note || x.part !== y.part ||
          x.choke !== y.choke || x.align_end !== y.align_end || x.max_s !== y.max_s || x.release_ms !== y.release_ms ||
          (x.durSteps ?? x.dur_steps) !== (y.durSteps ?? y.dur_steps)) return false;
    }
    return true;
  }

  /** Rebuild the plans of `only` (or all) tracks; returns {sound, stem, gone, fresh} id sets of what changed. */
  function rebuildPlans(only = null) {
    const m = S.model;
    const ch = { sound: new Set(), stem: new Set(), gone: new Set(), fresh: new Set() };
    if (!m) return ch;
    const endS = songEndOf(m);
    const ids = only ? null : new Set();
    const tracks = only ? Array.from(only, id => trackOf(m, id)) : m.tracks;
    for (const t of tracks) {
      if (!t) continue;
      ids?.add(t.id);
      const old = S.plans.get(t.id);
      const { ref, root } = soundOf(t);
      const e = ref ? S.cache.get(keyOf(ref, S.p)) : null;
      const printed=S.printed?.id===t.id;
      const buf = printed ? S.printed.buffer : S.overrides.get(t.id)?.buffer ?? e?.buffer;
      if (t.mute || !buf) {
        S.plans.set(t.id, { sig: t.mute ? 'mute' : 'attesa', hits: null, buffer: null });
        if (old && old.hits) ch.gone.add(t.id);
        continue;
      }
      // A drag changes playback timing, never the underlying immutable score.
      // Share its ordering and signature for all pointer events on this model.
      const notes = t.kind === 'stem' ? null : (t.events || []);
      let score = old?.score;
      if (!score || old.model !== m) {
        const signature = scoreSignature(t);
        const events = notes && notes !== score?.events ? orderedNotes(notes) : notes;
        if (!score || score.signature !== signature || !sameNotes(score.events,events)) {
          score = { signature, events };
        } else score.events = events; // release the previous snapshot's note objects
      }
      const lv = t.kind === 'stem' ? null : S.live.get(t.id);
      const sig = JSON.stringify([ref, root, buf.duration, liveRate(lv), lv?.max_s]);
      if (old?.sig === sig && old.buffer === buf && old.score === score) {
        old.model = m;
        continue;
      }
      let hits;
      if (t.kind === 'stem') {
        hits = planStem(printed ? [{t:0,gain:1}] : stemPlacements(t.loops, m.barS, buf.duration), buf.duration, endS);
      } else {
        const arrT = S.arrById.get(t.id);
        const stepS = m.stepS || m.barS / 16;
        hits = planSound(score.events, {
          bufDur: buf.duration,
          root_midi: root,
          soundGain: sampleGain(t, ref),
          // Only the sample changes speed. Score durations, choke times and
          // alignment stay on the same timeline as a committed transposition.
          scale: liveRate(lv),
          rules: (ev) => {
            const rule = eventRules(t, ev, arrT, stepS);
            if (lv?.max_s > 0) {
              const steps = ev.durSteps ?? ev.dur_steps;
              rule.max_s = steps ? Math.min(lv.max_s, steps * stepS) : lv.max_s;
            }
            return rule;
          },
          endS,
        });
      }
      S.plans.set(t.id, { sig, score, model: m, hits, buffer: buf });
      if (!old || !old.hits) ch.fresh.add(t.id);
      else if (t.kind === 'stem' || old.score?.events === null) ch.stem.add(t.id);
      else ch.sound.add(t.id);
    }
    if (!only) {
      for (const id of [...S.plans.keys()]) {
        if (!ids.has(id)) {
          S.plans.delete(id);
          ch.gone.add(id);
        }
      }
    }
    return ch;
  }

  // Coalesce bursts faster than a crossfade. Read the last buffer at
  // dispatch time and discard queued work on seek, stop or model change.
  function refreshWaveform(n,plan) {
    const ctx=S.ctx, anchor=S.tr;
    clearTimeout(n.swapTimer);
    const wait=(n.swapReady ?? 0)-ctx.currentTime;
    if (wait>0) {
      n.swapTimer=later(()=>{
        if (S.playing && S.engine==='anteprima' && S.tr===anchor &&
            S.tracks.get(n.id)===n && S.plans.get(n.id)===plan) refreshWaveform(n,plan);
      },Math.ceil(wait*1000));
      return;
    }
    const at=Math.ceil((ctx.currentTime+.012)*ctx.sampleRate)/ctx.sampleRate;
    fadeVoices(n,at,false);
    swapWaveform(n,plan.buffer,at);
    scheduleRange(at,S.cursor,new Set([n.id]));
  }

  // Same-length waveform edit. Switch sustained voices at their actual
  // sample offset, even across a loop seam. Complementary ramps keep unity
  // gain on unchanged PCM. Do not revive tails already being faded out.
  function swapWaveform(n, buffer, at) {
    for (const v of [...n.voices]) {
      if (v.stopping || v.when>=at || v.end-at<.025) continue;
      const rate=v.src.playbackRate.value;
      const offset=v.offset+(at-v.when)*rate;
      const dur=v.end-at;
      if (!(rate>0) || offset+rate*.025>=buffer.duration) continue;
      const next=startVoice(n,buffer,{when:at,offset,rate,base:v.base,gain:v.gain,
        dur,fade:FADE,fadeIn:true,stem:v.stem});
      if (!next) continue;
      n.swapReady=S.ctx.currentTime+.008; // leave time for the previous 5 ms fade
      next.index=v.index;
      next.elapsed=(v.elapsed || 0)+at-v.when;
      next.limit=v.limit;
      if (n.lastChoke===v) n.lastChoke=next;
      const gain=v.g.gain;
      gain.cancelScheduledValues(at);
      gain.setValueAtTime(v.gain,at);
      gain.linearRampToValueAtTime(0,at+.005);
      v.stopping=true;
      v.src.stop(at+.006);
    }
  }

  // ---------------------------------------------------------------- scheduler (anteprima)
  function inListeningGroup(id, group=S.libraryGroup, isolation=S.isolation) {
    const parent=S.previewParents?.get(id) ?? id;
    return (!group || group.has(parent)) && (!isolation || isolation.solo.includes(parent));
  }

  // A change of listening rows is a gain change, not a seek. Keep the
  // scheduler, effects and attacks on shared rows. Only chase added rows.
  function changeListeningRows(oldGroup, oldIsolation) {
    const now=S.ctx.currentTime;
    const fresh=new Set();
    const limit=!oldIsolation && S.isolation && activeLoop(S.tr);
    for (const {id} of S.model.tracks) {
      const was=inListeningGroup(id,oldGroup,oldIsolation);
      if (!inListeningGroup(id)) {
        const n=S.tracks.get(id);
        if (was && n?.voices.size) fadeVoices(n,now,true);
      } else if (!was) {
        fresh.add(id);
      } else if (limit) {
        // Already scheduled before Solo: honour the same boundary as startHit.
        for (const v of S.tracks.get(id)?.voices ?? []) {
          const end=v.when+limit[1]-songAt(v.when,S.tr);
          if (!v.stopping && v.end>end && end>now) {
            retimeTail(v,end-v.when,true,now);
            if (!v.stem) v.limit=(v.elapsed || 0)+end-v.when;
          }
        }
      }
    }
    if (fresh.size) {
      loadAnteprima();
      if (S.playing) reschedule({fresh,gone:[],stem:[],sound:[]},0);
    }
  }

  function scheduleRange(c0, c1, onlyIds = null, chaseIds = null, firstChase = CHASE) {
    const m = S.model;
    if (!m || !(c1 > c0)) return;
    const spans = songSpans(c0, c1, S.tr);
    let prev = onlyIds ? null : S.lastS1;
    for (let k = 0; k < spans.length; k++) {
      const sp = spans[k];
      const recovery = k === 0 && firstChase.from != null;
      const jump = onlyIds ? k > 0 : !recovery && (prev == null || Math.abs(sp.s0 - prev) > 1e-6);
      for (const t of m.tracks) {
        if (!onlyIds && t.id===S.layer?.id) {
          const rack=S.tracks.get(t.id)?.vocalRack;
          if (jump) rack?.cancel?.(sp.c0);
          rack?.schedule?.(sp);
        }
        if (onlyIds && !onlyIds.has(t.id)) continue;
        if (!inListeningGroup(t.id)) continue;
        const plan = S.plans.get(t.id);
        if (!plan || !plan.hits || !plan.hits.length) continue;
        const n = S.tracks.get(t.id);
        if (!n) continue;
        // An explicit loop can be enabled while a long take is playing.
        // End the previous pass at the seam, even when the clock tick was late.
        if (S.tr.loop && !onlyIds && jump && (prev != null || firstChase.wrapped)) {
          for (const v of n.voices) {
            if (v.stem && !v.stopping && v.when < sp.c0 && v.end > sp.c0) cutVoice(v, sp.c0);
          }
        }
        const chase = jump || recovery || (k === 0 && chaseIds && chaseIds.has(t.id));
        for (const { hit, offset } of hitsInSpan(plan.hits, sp.s0, sp.s1, chase ? (k ? CHASE : firstChase) : null)) {
          startHit(n, plan.buffer, hit, sp.c0 + (hit.start + offset - sp.s0), offset);
        }
      }
      prev = sp.s1;
    }
    if (!onlyIds) S.lastS1 = prev;
  }

  function startHit(n, buf, hit, when, offset) {
    const lv = S.live.get(n.id);
    const rate = hit.stem ? hit.rate * liveRate(lv) : hit.rate;
    let dur = hit.dur - offset;
    let fade = hit.fade;
    if (hit.stem) dur *= hit.rate / rate;
    // Avoid layering long stems across the downbeat. Let ordinary drum tails ring.
    const limit = S.isolation ? activeLoop(S.tr) : hit.stem && S.tr.repeat;
    if (limit) {
      const remaining = limit[1] - (hit.start + offset);
      if (dur > remaining) { dur = remaining; fade = FADE; }
    }
    const v = startVoice(n, buf, { when, offset: (hit.offset_s || 0) + offset * rate, dur, fade, gain: hit.gain, rate,
      base: rate / liveRate(lv), choke: hit.choke, fadeIn: offset > 0 || hit.offset_s > 0, stem: !!hit.stem });
    if (v && !hit.stem) {
      v.index = hit.i;
      v.elapsed = offset;
      v.limit = limit ? limit[1] - hit.start : Infinity;
    }
  }

  // A queued source retains its old stop() even after Esc. Replace the
  // envelope and stop in place so the attack isn't retriggered on each drag.
  function retimeTail(v, len, cut, now, release = FADE) {
    if (v.stopping) return;
    if (!cut && !v.hasStop) {
      v.end = v.when + len;
      return;
    }
    const at = Math.max(now, v.when + (v.offset ? .005 : 0));
    const end = Math.max(at + FADE, v.when + len);
    const gain = v.g.gain;
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(v.gain, at);
    if (cut) {
      gain.setValueAtTime(v.gain, Math.max(at, end - release));
      gain.linearRampToValueAtTime(0, end);
    }
    v.src.stop(end + .005);
    v.hasStop = true;
    v.end = end;
  }

  function reschedule(ch, lead = .01) {
    const ctx = S.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const from = now + lead;
    const only = new Set();
    const chase = new Set();
    for (const id of ch.gone) {
      const n = S.tracks.get(id);
      if (n) fadeVoices(n, now, true);
    }
    for (const id of ch.stem) {
      const n = S.tracks.get(id);
      if (n) fadeVoices(n, from, true);
      only.add(id);
      chase.add(id);
    }
    for (const id of ch.fresh) {
      const n = S.tracks.get(id);
      if (n) fadeVoices(n, from, false);
      only.add(id);
      chase.add(id);
    }
    for (const id of ch.sound) {
      const n = S.tracks.get(id);
      if (n) fadeVoices(n, from, false);
      only.add(id);
    }
    if (only.size && S.cursor > from) scheduleRange(from, S.cursor, only, chase);
  }

  function tick(firstChase = CHASE) {
    if (!S.playing || !S.ctx) return;
    const now = S.ctx.currentTime;
    const end = S.engine === 'render' ? (S.renderEnd ?? songEndOf(S.model)) : songEndOf(S.model);
    if (now >= S.tr.startCtx && !activeLoop(S.tr) && songAt(now, S.tr) >= end) {
      A.stop();
      S.pausedAt = end;
      return;
    }
    if (S.engine !== 'anteprima') return;
    if (S.cursor < now - 0.05) {
      // A slow frame (e.g. opening Suono) is not a seek. Web Audio has
      // continued playing every source scheduled up to the old cursor.
      // Recover only missed starts unless the clock crossed a loop seam.
      const from = S.lastS1;
      if (from != null) {
        const wrapped = Math.abs(songAt(now, S.tr) - from - (now - S.cursor)) > 1e-6;
        firstChase = wrapped ? {...firstChase, wrapped:true} : {...firstChase, from};
        if (wrapped) S.lastS1 = null;
      }
      S.cursor = now;
    }
    const until = now + HORIZON;
    if (until > S.cursor) {
      scheduleRange(S.cursor, until, null, null, firstChase);
      S.cursor = until;
    }
    if (now >= S.tr.startCtx) updateAutomation(now);
  }

  function startTimer() {
    if (S.timer) return;
    try {
      const code = `let id=null;onmessage=(e)=>{if(e.data==='go'){if(!id)id=setInterval(()=>postMessage(0),${TICK_MS});}else{clearInterval(id);id=null;}};`;
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      w.onmessage = () => tick();
      w.postMessage('go');
      S.timer = { stop: () => w.terminate() };
    } catch {
      const id = setInterval(tick, TICK_MS);
      S.timer = { stop: () => clearInterval(id) };
    }
  }

  function stopTimer() {
    if (S.timer) S.timer.stop();
    S.timer = null;
  }

  // ---------------------------------------------------------------- render engine
  function versionEntry() {
    const name = S.model?.version ?? store.state.version;
    const sp = store.state.project;
    const own = S.model && typeof S.model.project === 'object' ? S.model.project : null;
    const lists = [own && own.versioni, sp && (sp.p ?? null) === S.p ? sp.versioni : null];
    for (const vs of lists) {
      if (!Array.isArray(vs)) continue;
      const v = vs.find((x) => x && x.nome === name);
      if (v) return v;
    }
    return null;
  }

  function renderInfo() {
    if (liveOnly) return currentMaster(store.state,store.state.model);
    const v = versionEntry();
    return v && v.render && v.render.mix ? v.render : null;
  }

  // Track vocal stem changes separately from the master. Store the identity of
  // the source score separately from library trials and pending edits.
  function prepareReference() {
    if (!liveOnly || !S.model) return;
    const info=renderInfo();
    const rel=renderRel(S.p,info?.mix);
    const stamp=rel && JSON.stringify([rel,info.modificato,info.report,info.stems]);
    if (stamp===S.stamp) return;
    const old=S.referencePath;
    S.stamp=stamp;
    S.referencePath=rel;
    if (old) {
      release(keyOf(old,null,true));
      if (S.printed) release(keyOf(S.printed.rel,null,true));
      S.pendingPrint=S.printReady=null;
      S.reports.clear();
    }
    setTrim(-2);
    if (!info) return;
  }

  function loadReport(info) {
    const rel = renderRel(S.p, info.report);
    if (!rel || S.reports.has(rel)) {
      if (rel && Number.isFinite(S.reports.get(rel))) setTrim(S.reports.get(rel));
      return;
    }
    const pending={};
    S.reports.set(rel, pending);
    const api = store.services.api;
    if (!api) return;
    const read = api.readJSON ? api.readJSON(rel)
      : api.readFile(rel).then((ab) => JSON.parse(new TextDecoder().decode(ab)));
    Promise.resolve(read).then((r) => {
      if (S.reports.get(rel)!==pending) return;
      const a = r && r.master && r.master.lufs;
      const b = r && r.pre_master && r.pre_master.lufs;
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const trim = Math.max(-12, Math.min(6, a - b));
        if (S.reports.has(rel)) S.reports.set(rel, trim);
        const origin=renderInfo() || (liveOnly && store.state.project?.versioni?.find(
          v=>v.nome===S.layer?.print?.version)?.render);
        if (rel === renderRel(S.p,origin?.report)) setTrim(trim);
      }
    }).catch(() => {});
  }

  function setTrim(db) {
    S.trimDb = db;
    // Never use the wet render's makeup on the unattenuated dry beat.
    const live=S.layer && S.engine==='anteprima';
    const trim=live && !S.autoOn ? Math.min(-2,S.layer.levels[0]+db) :
      live && !S.printed ? S.layer.preview?.settings.master_trim_db ?? -2 :
      db+(S.firstMix?.settings.master_trim_db || 0);
    if (S.g) S.g.master.gain.setTargetAtTime(dbToLin(trim), S.ctx.currentTime, 0.02);
  }

  // The stereo master is the reference at unity. Move only the difference
  // on the corresponding printed buses. A shared bus with unequal levels
  // needs the live mixer, as do edits to the notes or individual takes.
  function busTrims() {
    if (!S.autoOn || !S.monitorMix) return null;
    const stems=renderInfo()?.stems, gains=new Map();
    for (const t of S.model.tracks) {
      if (t.mute) continue;
      const bus=t.bus || 'main', g=S.monitorMix[voiceSlot(t)];
      if (!stems?.[bus] || (gains.has(bus) && gains.get(bus)!==g)) return null;
      gains.set(bus,g);
    }
    return gains.size ? gains : null;
  }

  function stemLevel(bus,aud) {
    return aud[bus]===false ? 0 : S.busTrims?.get(bus) ?? 1;
  }

  // Reuse the one vocal print across beat previews, including timed
  // throws. Never replace an edited take or sum it with its own print.
  function selectPrint() {
    const layer=S.autoOn && S.layer;
    const print=layer && (S.sourcePrint || layer.print);
    const row=print && S.model?.timingTrial !== layer.id && matchingPrint(S.model,{...layer,print});
    S.printed=null;
    if (!row) return;
    const v=store.state.project?.versioni?.find(v=>v.nome===print.version);
    const path=v?.render?.stems?.[row.bus];
    if (!path) return;
    const rel=renderRel(S.p,path);
    if (liveOnly && !renderInfo() && v.render.report) loadReport(v.render);
    const buffer=cached(rel);
    if (buffer) S.printed={id:row.id,buffer,rel,trim:print.track.gain_db || 0};
    else if (S.pendingPrint!==rel && inListeningGroup(row.id)) {
      S.pendingPrint=rel;
      S.printReady=need(rel,null,{file:true,prio:1}).then(buf=>{
        if (S.pendingPrint!==rel || (buf && cached(rel)!==buf)) return;
        S.pendingPrint=null;
        if (buf && S.model && S.autoOn && !S.printed) refreshMonitor();
      });
    }
  }

  function refreshMonitor() {
    const old=S.printed;
    selectPrint();
    syncTrackNodes();
    setTrim(S.trimDb);
    if (old?.buffer!==S.printed?.buffer) {
      const changed=rebuildPlans();
      if (S.playing && S.engine==='anteprima') reschedule(changed);
      if (old && !S.printed) loadAnteprima();
    }
  }

  function loadRender() {
    const info = renderInfo();
    if (!info) return Promise.resolve(null);
    loadReport(info);
    const rel = renderRel(S.p, info.mix);
    const jobs = [need(rel, null, { file: true, label: 'CARICO IL RENDER' })];
    const aud = busAudibility(S.model, S.mute, S.solo, Object.keys(info.stems || {}));
    if (S.busTrims || needsStems(aud)) {
      for (const [bus, path] of Object.entries(info.stems || {})) {
        if (aud[bus]) jobs.push(need(renderRel(S.p, path), null, { file: true, label: 'CARICO LE TRACCE DEL RENDER' }));
      }
    }
    return Promise.all(jobs);
  }

  function cached(rel) {
    const e = rel ? S.cache.get(keyOf(rel, null, true)) : null;
    if (e) e.lastUse = Date.now();
    return e && e.buffer;
  }

  function startRenderSources(at, s) {
    const info = renderInfo();
    if (!info) return false;
    const mix = S.comparisonBuffer || cached(renderRel(S.p, info.mix));
    const aud = busAudibility(S.model, S.mute, S.solo, Object.keys(info.stems || {}));
    const stems = {};
    let useStems = !!S.busTrims || needsStems(aud);
    if (useStems) {
      for (const [bus, path] of Object.entries(info.stems || {})) {
        const b = cached(renderRel(S.p, path));
        if (b) stems[bus] = b;
        else if (aud[bus]) useStems = false;              // an audible stem is still loading: the mix meanwhile
      }
    }
    if (!useStems && !mix) return false;
    const L = activeLoop(S.tr);
    const mk = (buf, dest, gain, bus) => {
      if (s >= buf.duration && !L) return;
      const src = S.ctx.createBufferSource();
      src.buffer = buf;
      if (L) {
        src.loop = true;
        src.loopStart = L[0];
        src.loopEnd = Math.min(L[1], buf.duration);
      }
      const g = S.ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(gain, at + LIMITER_DELAY);
      src.connect(g);
      g.connect(dest);
      src.start(at, Math.min(s, buf.duration));
      S.renderVoices.push({ src, g, bus });
    };
    if (useStems) {
      let dur = 0;
      for (const [bus, buf] of Object.entries(stems)) {
        mk(buf, S.g.master, stemLevel(bus,aud), bus);
        dur = Math.max(dur, buf.duration);
      }
      S.renderEnd = dur || mix?.duration || songEndOf(S.model);
    } else {
      mk(mix, S.g.renderIn, 1, null);
      S.renderEnd = mix.duration;
    }
    S.renderUsesStems = useStems;
    return true;
  }

  // Only a switch to/from the direct stereo mix crosses two output paths.
  // Match its 6 ms fade at the *output* of the sampler. The compressor still
  // emits the previous 6 ms even after all the sampler voices have stopped.
  function fadeLive(at, entering) {
    const p = S.g.liveOut.gain;
    p.cancelScheduledValues(at);
    p.setValueAtTime(entering ? 0 : 1, at);
    p.linearRampToValueAtTime(entering ? 1 : 0, at + LIMITER_DELAY);
    if (!entering) {
      // Reopen for independent previews once the outgoing voices have ended.
      p.setValueAtTime(0, at + .05);
      p.linearRampToValueAtTime(1, at + .06);
    }
  }

  function stopRenderSources(t, handoff = false) {
    for (const v of S.renderVoices) {
      try {
        const p = v.g.gain;
        if (handoff && v.bus == null) {
          // Keep the mix until the first live samples clear the look-ahead.
          const at = t + LIMITER_DELAY;
          p.cancelScheduledValues(at);
          p.setValueAtTime(1, at);
          p.linearRampToValueAtTime(0, at + LIMITER_DELAY);
          fadeLive(at, true);
        } else {
          p.cancelScheduledValues(t);
          p.setTargetAtTime(0, t, 0.004);
        }
        v.src.stop(t + 0.04);
      } catch { /* stopped */ }
    }
    S.renderVoices = [];
    S.renderUsesStems = false;
  }

  function applyRenderAudibility() {
    const info = renderInfo();
    if (!info || S.engine !== 'render' || S.wantMode === 'anteprima') return;
    const aud = busAudibility(S.model, S.mute, S.solo, Object.keys(info.stems || {}));
    const want = !!S.busTrims || needsStems(aud);
    clearTimeout(S.stemFreeTimer);
    if (!want) {
      S.stemFreeTimer = later(() => {
        if (S.renderUsesStems) return;
        for (const path of Object.values(info.stems || {})) if (renderRel(S.p,path)!==S.printed?.rel) release(keyOf(renderRel(S.p, path), null, true));
      }, 60000);
    }
    const model = S.model;
    const { mute, solo, busTrims } = S;
    const restart = () => {
      if (busTrims!==S.busTrims) return;
      if (model !== S.model || mute !== S.mute || solo !== S.solo || info !== renderInfo()) return;
      if (!S.playing || S.engine !== 'render') return;
      const stems = Object.entries(info.stems || {});
      const ready = stems.every(([b, p]) => !aud[b] || cached(renderRel(S.p, p)));
      if (want && S.renderUsesStems) {
        const missing = stems.some(([b]) => aud[b] && !S.renderVoices.some((v) => v.bus === b));
        if (!missing) {
          for (const v of S.renderVoices) v.g.gain.setTargetAtTime(stemLevel(v.bus,aud), S.ctx.currentTime, 0.01);
          return;
        }
        if (ready) restartEngine();
        return;
      }
      if (want && ready) restartEngine();
      else if (!want && S.renderUsesStems) restartEngine();
    };
    restart();
    if (want) loadRender().then(restart);
  }

  // ---------------------------------------------------------------- transport helpers
  function loopSeconds() {
    const m = S.model;
    const bars = S.isolation?.loop ?? S.loopBars;
    return bars && m ? [bars[0] * m.barS, bars[1] * m.barS] : null;
  }

  function repeatSeconds() {
    // Voice capture owns a single pass. The separate multi-take recorder sets
    // an explicit loop, as do passage auditions. Never publish this in the HUD.
    const m = S.model;
    if (!m || store.state.voiceRec || S.loopBars || S.isolation?.loop) return null;
    const boundary = (m.end?.bar ?? m.bars) * m.barS;
    let end = boundary > 0 ? boundary : songEndOf(m);
    // A truncated render must not wrap earlier than its position clock.
    if (S.engine === 'render') {
      const mix = renderInfo()?.mix;
      const duration = mix && cached(renderRel(S.p, mix))?.duration;
      if (duration > 0) end = Math.min(end, duration);
    }
    return Number.isFinite(end) && end > 0 ? [0, end] : null;
  }

  function anchor(at, s) {
    const repeat = repeatSeconds();
    return { startCtx: at, startSong: repeat && s >= repeat[1] ? 0 : s, loop: loopSeconds(), repeat };
  }

  function isolationPosition(at) {
    const s = songAt(at, S.tr);
    const loop = loopSeconds();
    return S.isolation?.loop && loop && (s < loop[0] || s >= loop[1]) ? loop[0] : s;
  }

  function startEngine(at, s, { jump = true, handoff = false } = {}) {
    S.tr = anchor(at, s);
    if (S.engine === 'render') {
      if (!startRenderSources(at, S.tr.startSong)) {
        // no render buffer: play the sampler instead of staying silent
        S.engine = 'anteprima';
        if (S.layer) setTrim(S.trimDb);
        S.wantMode = 'anteprima';
        store.set({ mode: 'anteprima' });
        syncTrackNodes();
        loadAnteprima();
      } else {
        if (handoff && !S.renderUsesStems) fadeLive(at, false);
        return;
      }
    }
    prepareLevels();
    S.cursor = at;
    S.lastS1 = jump ? null : s;
    // Keep even short notes that were already sounding in the render.
    // Seeks and loop boundaries retain the normal long-note chase policy.
    tick(handoff ? { minLen: 0, minRest: .012 } : CHASE);
  }

  function stopEngine(t) {
    for (const n of S.tracks.values()) n.vocalRack?.cancel?.(t);
    stopRenderSources(t);
    stopAnteprima(t);
  }

  function restartEngine() {
    if (!S.playing || !S.ctx) return;
    const at = S.ctx.currentTime + 0.03;
    const s = songAt(at, S.tr);
    stopEngine(at);
    startEngine(at, s, { jump: true });
  }

  function reanchor() {
    if (!S.playing || !S.ctx) return;
    const now = S.ctx.currentTime;
    const at = now + 0.02;
    const s = songAt(at, S.tr);
    const L = loopSeconds() ?? repeatSeconds();
    if (L && s >= L[1]) {                                    // the new loop is behind the playhead: go into it
      stopEngine(now + 0.005);
      startEngine(now + 0.03, L[0], { jump: true });
      store.emit('transport', { playing: true, seconds: L[0] });
      return;
    }
    if (S.engine === 'render') {
      stopRenderSources(at);
      S.tr = anchor(at, s);
      startRenderSources(at, s);
      return;
    }
    for (const n of S.tracks.values()) fadeVoices(n, at, false);
    S.tr = anchor(at, s);
    S.cursor = at;
    S.lastS1 = s;
    tick();
  }

  // ---------------------------------------------------------------- modes
  function evaluateMode() {
    if (!S.model) return;
    // A trial borrows the sampler only while it has audible changes. The
    // mode explicitly chosen in the transport survives Esc, Keep and Undo.
    S.busTrims=busTrims();
    // Live transport never changes source when a master arrives or a view opens.
    if (liveOnly) {
      S.wantMode='anteprima';
      return;
    }
    const forced = busTrials.size || S.libraryGroup || (S.layer && !S.autoOn) || (S.monitorMix && !S.busTrims) || S.phraseTrial || S.isolation || S.live.size || S.overrides.size || mutedVoice(S.model, S.mute) ? 'anteprima' : S.forced;
    const want = wantedMode({ hasRender: !!renderInfo(), dirty: !!store.state.dirty, forced });
    if (want === S.wantMode && want === S.engine) return;
    S.wantMode = want;
    switchTo(want);
  }

  function activateEngine(m) {
    S.engine=m;
    if (S.layer) {
      setTrim(S.trimDb);
      for (const t of S.model.tracks) {
        const n=S.tracks.get(t.id);
        if (n) firstInsert(n,t);
      }
    }
  }

  async function switchTo(m) {
    const token = ++S.switchToken;
    if (!liveOnly && m === 'anteprima' && store.state.dirty && !S.toastDone) {
      S.toastDone = true;
      store.emit('toast', { testo: 'ANTEPRIMA: senti le modifiche, il render è la versione vera', tipo: 'info' });
    }
    clearTimeout(S.modeFreeTimer);
    // Give quick A/B switches a grace period, starting after the new engine is ready.
    const scheduleRelease = () => {
      S.modeFreeTimer = later(() => {
        if (S.engine !== m || S.wantMode !== m) return;
        if (m === 'render') freeAnteprimaStems();
        else for (const [k, e] of S.cache) if (e.file && e.ref!==S.printed?.rel) release(k);
      }, 10000);
    };
    if (S.engine === m) {
      scheduleRelease();
      if (m === 'anteprima') loadAnteprima();
      else loadRender().then(() => { if (token === S.switchToken) applyRenderAudibility(); });
      return;
    }
    if (S.playing) {
      await (m === 'render' ? loadRender() : loadAnteprima());
      if (token !== S.switchToken) return;
      if (m === 'render') detachLevel();
      scheduleRelease();
      if (!S.playing) {
        activateEngine(m);
        store.set({ mode: m });
        return;
      }
      const at = S.ctx.currentTime + 0.03;
      const s = isolationPosition(at);
      stopRenderSources(at, m === 'anteprima');
      stopAnteprima(at);
      activateEngine(m);
      store.set({ mode: m });
      syncTrackNodes();
      startEngine(at, s, { handoff: true });
    } else {
      if (m === 'render') detachLevel();
      scheduleRelease();
      activateEngine(m);
      store.set({ mode: m });
      if (m === 'render') loadRender();
      else loadAnteprima();
    }
  }

  function loadAnteprima() {
    const m = S.model;
    if (!m) return Promise.resolve();
    const seen = new Set();
    const sounds = [];
    const stems = [];
    for (const t of m.tracks) {
      if (t.mute || !inListeningGroup(t.id)) continue;
      const ir=S.tracks.get(t.id)?.roomRef;
      if (ir && !seen.has(ir)) { sounds.push(ir); seen.add(ir); }
      if (t.id===S.printed?.id) continue;
      const { ref } = soundOf(t);
      if (!ref || seen.has(ref)) continue;
      seen.add(ref);
      (t.kind === 'stem' ? stems : sounds).push(ref);
    }
    const buffers=Promise.all([...sounds, ...stems].map((ref) => need(ref, S.p)));
    // Keep the first transient in the compressor path on cold starts.
    const pending=[...busProcessors.values()].map(bus=>bus.loading).filter(Boolean);
    return pending.length ? Promise.all([buffers,...pending]).then(([audio])=>audio) : buffers;
  }

  function freeAnteprimaStems() {
    if (!S.model) return;
    const oneShots = new Set(S.model.tracks.filter(t => t.kind !== 'stem').map(t => soundOf(t).ref));
    for (const t of S.model.tracks) {
      if (t.kind !== 'stem') continue;
      const { ref } = soundOf(t);
      if (ref && !oneShots.has(ref)) release(keyOf(ref, S.p));
    }
  }

  // ---------------------------------------------------------------- envelopes
  function fileEnvKey(key) {
    return `${key}|${S.model.stepS || S.model.barS / 16}`;
  }

  // The decoder may deliver several 3-minute stems in the same frame.
  // Serialize only their drawing work, never playback or the decoder.
  const scans = new Map();
  let scanTail = Promise.resolve();
  function fileEnvelope(e) {
    const m = S.model;
    if (!m || !e.buffer) return null;
    const k = fileEnvKey(e.key);
    if (S.fileEnv.has(k)) return S.fileEnv.get(k);
    if (scans.has(k)) return scans.get(k);
    const b = e.buffer;
    const step = m.stepS || m.barS / 16;
    if (b.length * b.numberOfChannels > 524288 && b.copyFromChannel) {
      const job = scanTail.then(async () => {
        const scan = stemPower(b, step);
        while (scans.get(k) === job && !S.fileEnv.has(k)) {
          const until = performance.now() + 3;
          do {
            const result = scan.next();
            if (result.done) {
              S.fileEnv.set(k, { pow: result.value, dur: b.duration });
              return;
            }
          } while (performance.now() < until);
          await new Promise(resolve => later(resolve, 0));
        }
      }).catch(err => console.warn('[audio] onda non disponibile', e.ref, err))
        .finally(() => { if (scans.get(k) === job) scans.delete(k); });
      scans.set(k, job);
      scanTail = job;
      return job;
    }
    const chans = [];
    for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c));
    const fe = { pow: stepPower(chans, b.sampleRate, step), dur: b.duration };
    S.fileEnv.set(k, fe);
    return fe;
  }

  function scheduleEnvelopePass() {
    clearTimeout(S.envTimer);
    if (!hasWindow) return;
    S.envTimer = later(runEnvelopePass, store.services.api?.wave ? 0 : 1500);
  }

  async function runEnvelopePass() {
    const m = S.model;
    if (!m) return;
    const api = store.services.api;
    const seen = new Set();
    for (const t of m.tracks) {
      if (S.model !== m) return;
      if (t.kind !== 'stem' || !inListeningGroup(t.id)) continue;
      const { ref } = soundOf(t);
      if (!ref) continue;
      const key = keyOf(ref, S.p);
      const k = fileEnvKey(key);
      if (S.fileEnv.has(k) || seen.has(k)) continue;
      seen.add(k);
      const cached = S.cache.get(key);
      if (cached?.buffer) {
        fileEnvelope(cached);
        continue;
      }
      if (api?.wave) {
        // Playing the sampler already requests audio. onReady will derive its envelope.
        if (cached?.job) continue;
        try {
          const wave = await api.wave(ref, S.p);
          if (S.model !== m) return;
          if (!S.fileEnv.has(k)) S.fileEnv.set(k, waveEnvelope(wave, m.stepS || m.barS / 16));
        } catch (err) {
          // A failed drawing request must never trigger a full stem download.
          console.warn('[audio] onda non disponibile', ref, err);
        }
        continue;
      }
      const had = !!cached;
      const buf = await need(ref, S.p, { prio: 1 });
      if (!buf) continue;
      const e = S.cache.get(key);
      if (e?.buffer !== buf) continue;
      await fileEnvelope(e);
      if (S.model !== m) return;
      if (!had && S.engine !== 'anteprima' && S.wantMode !== 'anteprima') release(key);
    }
  }

  // ---------------------------------------------------------------- project change
  function onProjectChange(p) {
    detachLevels();
    detachMixTaps();
    detachLevel();
    ++S.switchToken;
    ++S.playToken;
    clearTimeout(S.envTimer);
    clearTimeout(S.stemFreeTimer);
    clearTimeout(S.modeFreeTimer);
    S.referencePath=S.sourcePrint=S.stamp=S.score=S.printReady=null;
    busTrials.clear();
    for (const bus of busProcessors.values()) bus.update(null);
    S.printed=S.pendingPrint=S.layer=S.busTrims=S.libraryGroup=null;
    S.autoOn=false;
    S.wantMode = S.forced = S.renderEnd = S.comparisonBuffer = S.monitorMix = S.firstMix = null;
    for (const n of S.tracks.values()) if (n.firstCfg) firstInsert(n,null);
    S.pausedAt = 0;
    S.hasPos = false;
    S.prog = { total: 0, done: 0, failed: 0, label: '' };
    store.set({ loading: null });
    auditionPins.clear();
    S.cache.clear();
    S.fileEnv.clear();
    scans.clear();
    S.arrById.clear();
    if (S.ctx) A.preview(null);
    setTrim(-2);
    S.envCache.clear();
    S.plans.clear();
    S.overrides.clear();
    for (const id of S.live.keys()) {
      const n = S.tracks.get(id);
      if (n) setColor(n, null);
    }
    if (sculptLive) for (const n of S.tracks.values()) sculptLive.clear(n);
    S.live.clear();
    S.reports.clear();
    S.p = p;
  }

  // ================================================================ public API
  const A = {
    // A working copy may reference an unchanged isolated lead, never
    // the previous stereo master. Revalidate it against the child score.
    vocalPrint() { return S.sourcePrint; },
    // null bypasses the sum, undefined restores the saved version.
    previewBus(name, cfg) {
      const bus=busProcessors.get(name);
      if (!bus || !S.model) return;
      if (cfg===undefined) busTrials.delete(name);
      else busTrials.set(name,cfg);
      bus.update(busSetting(name));
      evaluateMode();
    },
    get ctx() { return ensureCtx(); },
    closeSession() { if (S.ctx && S.ctx.state!=='closed') S.ctx.close().catch(()=>{}); },
    get engine() { return S.engine; },
    get masterIn() { return ensureCtx() ? S.g.limiter : null; },
    /** The transport anchor: song second `startSong` plays (in the graph) at context time `startCtx`. */
    get transport() { return { ...S.tr, playing: S.playing }; },

    unlock() {
      const c = ensureCtx();
      if (c && c.state !== 'running') return c.resume().catch(() => {});
      return Promise.resolve();
    },

    /** Output-path latency in seconds (what the listener hears lags the graph by this much). */
    latency() {
      return outLatency();
    },

    load(model) {
      if (model && model !== S.model) A.update(model);
      if (!S.model) return Promise.resolve();
      return (S.wantMode === 'render' ? loadRender() : loadAnteprima()).then(() => undefined);
    },

    update(model, previewParents = null, phraseTrial = false) {
      // Keep the preview engine only for the lifetime of the borrowed phrase.
      // This leaves the user's own render/preview preference intact.
      S.phraseTrial = phraseTrial;
      if (S.previewParents !== previewParents) {
        detachLevel();
        S.previewParents = previewParents;
        S.previewVariants.clear();
        // soundPlan splits each row at most once.
        if (previewParents) for (const [variant, parent] of previewParents) {
          if (variant !== parent) S.previewVariants.set(parent, variant);
        }
      }
      S.auditionRequests.clear();
      if (model !== S.model) storedSculpt.clear();
      if (!model) {
        A.stop();
        S.model = null;
        onProjectChange(null);
        // Release track nodes and fade manual hits even if transport was paused.
        syncTrackNodes();
        return;
      }
      if (model === S.model) { if (liveOnly) evaluateMode(); return; }
      A.compareBuffer(null);
      ensureCtx();
      const p = projectOf(model) ?? store.state.project?.p ?? null;
      const newProject=p!==S.p;
      if (newProject) {
        if (S.playing) A.stop();
        onProjectChange(p);
      }
      const changedVersion = S.model?.version !== model.version;
      const previousStems = (S.model?.tracks || []).filter(t => t.kind === 'stem').map(t => soundOf(t).ref);
      const replaceMix = changedVersion && S.playing && S.engine === 'render';
      S.model = model;
      busTrials.clear();
      for (const [name,bus] of busProcessors) bus.update(busSetting(name));
      if (newProject || (changedVersion && model===store.state.model)) {
        S.sourcePrint=S.score=null;
        S.pendingPrint=S.printReady=null;
      }
      prepareReference();
      if (liveOnly && model===store.state.model && !store.state.dirty) {
        S.score=model.arr;
        S.sourcePrint=versionPrint(model,renderInfo());
      }
      if (changedVersion && (!liveOnly || model===store.state.model)) {
        S.forced = null;
        S.renderEnd = null;
        clearTimeout(S.stemFreeTimer);
        const info = renderInfo();
        const keep = new Set([info?.mix, ...Object.values(info?.stems || {})].map(path => renderRel(p, path)));
        for (const [k, e] of S.cache) if (e.file && !keep.has(e.ref)) release(k);
      }
      S.arrById = new Map(((model.arr && model.arr.tracks) || []).map((t) => [t.id, t]));
      for (const [id, ov] of S.overrides) {
        const track = trackOf(model, id);
        if (!track || (!ov.buffer && track.kind !== 'sound') || (ov.buffer &&
            (changedVersion || track.ref !== ov.ref || track.root_midi !== ov.root_midi))) S.overrides.delete(id);
      }
      for (const id of [...S.live.keys()]) if (!trackOf(model, id)) S.live.delete(id);
      if (newProject && model===store.state.model) store.services.syncMonitorMix?.();
      if (S.layer || S.printed) selectPrint();
      syncTrackNodes();
      if (S.layer) setTrim(S.trimDb);
      const ch = rebuildPlans();
      // release() clears plans backed by the old PCM. Classify transitions
      // first so a replaced stem fades even when its file is no longer used.
      if (previousStems.length && !phraseTrial) {
        const used = new Set(model.tracks.map(t => soundOf(t).ref));
        for (const ref of previousStems) if (ref && !used.has(ref)) release(keyOf(ref, p));
      }
      // Re-anchor from the old clock when tempo or arrangement length changes.
      if (S.playing && !replaceMix &&
          (!sameList(S.tr.loop, loopSeconds()) || !sameList(S.tr.repeat, repeatSeconds()))) restartEngine();
      else if (S.playing && S.engine === 'anteprima') reschedule(ch);
      S.envCache.clear();
      evaluateMode();
      if (S.wantMode === 'anteprima') loadAnteprima();
      else {
        loadRender().then(() => {
          // one-shots in the background so clicks and MIDI sound at once
          if (S.model !== model) return;
          if (replaceMix && S.engine === 'render' && S.wantMode === 'render') restartEngine();
          for (const t of model.tracks) {
            if (t.kind === 'stem' || t.mute) continue;
            const { ref } = soundOf(t);
            if (ref) need(ref, S.p, { prio: 1 });
          }
        });
      }
      scheduleEnvelopePass();
    },

    // Temporary override leaves the user's explicit/automatic mode preference intact.
    // Whole-row selections in Costellazione are temporary. Keep the
    // transport's own Solo, pinned handles, mute and loop unchanged.
    libraryGroup(ids) {
      const old=S.libraryGroup;
      if (ids===old || (!ids && !old) ||
          (old && ids && ids.size===old.size && [...ids].every(id=>old.has(id)))) return;
      S.libraryGroup=ids;
      if (!S.model || !S.ctx) return;
      const runningLive=S.engine==='anteprima' && S.wantMode==='anteprima';
      if (S.layer && S.autoOn && !S.printed && (S.sourcePrint || S.layer.print) && inListeningGroup(S.layer.id)) refreshMonitor();
      evaluateMode();
      applyAudibility();
      if (runningLive && S.wantMode==='anteprima') changeListeningRows(old ?? null,S.isolation);
      scheduleEnvelopePass();
    },

    librarySolo(id) {
      if (S.libraryOnly === id) return;
      S.libraryOnly = id;
      if (liveOnly) evaluateMode();
      if (!S.ctx) return;
      const bar = currentBar();
      for (const n of S.tracks.values()) applyTrackParams(n, bar, S.ctx.currentTime);
    },

    setIsolation(range, transport) {
      const old=S.isolation;
      S.isolation = range;
      if (S.layer && S.autoOn && !S.printed && (S.sourcePrint || S.layer.print) && inListeningGroup(S.layer.id)) refreshMonitor();
      // Publish all three transport settings together. Changing them one by
      // one would restart the rendered stems and re-anchor the loop twice.
      if (transport) {
        S.solo = [...transport.solo];
        S.mute = [...transport.mute];
        S.loopBars = transport.loop && [...transport.loop];
      }
      evaluateMode();
      if (!transport || !S.model || !S.ctx) return;
      applyAudibility();
      if (S.engine !== 'anteprima' || S.wantMode !== 'anteprima') return;
      const at = S.ctx.currentTime + 0.03;
      const position = isolationPosition(at);
      if (S.playing && (!sameList(S.tr.loop, loopSeconds()) || !sameList(S.tr.repeat, repeatSeconds()) ||
          position !== songAt(at,S.tr))) {
        loadAnteprima();
        stopEngine(at);
        startEngine(at, position, { jump: true });
      } else {
        changeListeningRows(S.libraryGroup,old);
      }
    },

    setMode(mode) {
      if (S.isolation) {
        store.set({ mode: 'anteprima' });
        return;
      }
      // 'anteprima' on a clean model is a choice (HUD) and stays until setMode('render');
      // asked while the model is dirty it only repeats what the edit implies (app.js does it on every edit)
      if (mode === 'anteprima') {
        if (!store.state.dirty) S.forced = 'anteprima';
      } else {
        S.forced = null;
      }
      // A render can take longer to hand off than one pointer frame. Further
      // gestures update the live values without restarting the same load.
      if (S.wantMode !== mode) evaluateMode();
      // The HUD may have set the requested mode optimistically during a
      // trial. Keep showing what is audible until the actual handoff.
      if (S.model && store.state.mode !== S.engine) store.set({ mode: S.engine });
    },

    play(fromS, opts = {}) {
      const c = ensureCtx();
      if (!c || !S.model) return Promise.resolve();
      if (S.playing) {
        if (fromS != null) A.seek(fromS);
        return Promise.resolve();
      }
      const token = ++S.playToken;
      const go = () => {
        if (token !== S.playToken || S.playing) return;
        const end = S.engine === 'render' ? (S.renderEnd ?? songEndOf(S.model)) : songEndOf(S.model);
        let s = Math.max(0, fromS ?? S.pausedAt ?? 0);
        if (S.isolation?.loop) {
          const [a, b] = loopSeconds();
          if (s < a || s >= b) s = a;
        } else if (s >= (repeatSeconds()?.[1] ?? end)) s = 0;
        const at = Math.max(opts.at ?? 0, c.currentTime + 0.03);
        S.playing = true;
        S.hasPos = true;
        startEngine(at, s, { jump: true });
        startTimer();
        store.set({ playing: true });
        store.emit('transport', { playing: true, seconds: s });
      };
      const resumed = A.unlock();
      if (liveOnly && !S.isolation && !opts.excerpt && opts.at==null) {
        // Start on a common downbeat, once the selected source audio is ready.
        return Promise.all([resumed,loadAnteprima(),S.printReady]).then(([,buffers])=>{
          if (token!==S.playToken) return;
          if (buffers?.some(b=>!b)) store.emit('toast',{testo:'Alcune sorgenti audio non sono disponibili.',tipo:'errore'});
          go();
        });
      }
      if (S.isolation || opts.excerpt) {
        return Promise.all([resumed, loadAnteprima()]).then(([, buffers]) => {
          if (token !== S.playToken) return;
          if (!buffers?.length || (opts.excerpt ? !A.sampleCached(opts.excerpt) : buffers.some(b => !b))) throw new Error('Audio non disponibile');
          go();
        });
      }
      if (S.engine === 'render' && renderInfo()) {
        return Promise.all([resumed, loadRender()]).then(go);
      }
      go();
      return Promise.resolve(resumed);
    },

    stop() {
      ++S.playToken;
      if (!S.playing) {
        if (S.isolation) store.emit('isolationStop');
        return;
      }
      S.pausedAt = Math.max(0, A.position());
      S.playing = false;
      if (S.ctx) stopEngine(S.ctx.currentTime);
      stopTimer();
      store.set({ playing: false });
      store.emit('transport', { playing: false, seconds: S.pausedAt });
      if (S.isolation) store.emit('isolationStop');
    },

    toggle() {
      return S.playing || S.isolation ? A.stop() : A.play();
    },

    seek(s) {
      const end = S.engine === 'render' ? (S.renderEnd ?? songEndOf(S.model)) : songEndOf(S.model);
      s = Math.max(0, Math.min(Number(s) || 0, end || Infinity));
      if (S.isolation?.loop) {
        const [a, b] = loopSeconds();
        if (s < a || s >= b) s = a;
      }
      S.hasPos = true;
      if (S.playing && S.ctx) {
        const at = S.ctx.currentTime + 0.03;
        stopEngine(S.ctx.currentTime + 0.005);
        startEngine(at, s, { jump: true });
        s = S.tr.startSong;
      } else {
        S.pausedAt = s;
      }
      if (S.ctx && S.model) updateAutomation(S.ctx.currentTime);
      store.emit('transport', { playing: S.playing, seconds: s });
    },

    seekBar(bar) {
      if (S.model) A.seek(bar * S.model.barS);
    },

    loopPass() {
      return S.playing && S.ctx ? loopPass(S.ctx.currentTime-outLatency(),S.tr) : null;
    },

    position() {
      if (!S.playing || !S.ctx) return S.pausedAt;
      const c = S.ctx.currentTime - outLatency();
      return c <= S.tr.startCtx ? S.tr.startSong : songAt(c, S.tr);
    },

    // A/B is a listening override only. The transport anchor, sampler and arrangement stay intact.
    compareBuffer(buffer) {
      if (buffer === S.comparisonBuffer) return;
      const original = cached(renderRel(S.p, renderInfo()?.mix));
      const end = (S.model?.end?.bar ?? S.model?.bars) * S.model?.barS;
      if (buffer) {
        if (!original || S.engine !== 'render' || S.wantMode !== 'render' || S.mute.length || S.solo.length ||
            S.isolation || store.state.dirty || S.renderUsesStems) throw new Error('Per il confronto ascolta il render completo.');
        if (Math.min(buffer.duration, original.duration) + 1e-4 < end) throw new Error('Uno dei due render termina prima della fine del brano.');
      }
      S.comparisonBuffer = buffer;
      if (!S.playing || S.engine !== 'render' || !original) return;
      const at = Math.max(S.tr.startCtx, S.ctx.currentTime + .016);
      stopRenderSources(at);
      startRenderSources(at, songAt(at, S.tr));
    },

    setLoop(l) {
      const norm = Array.isArray(l) && Number(l[1]) > Number(l[0]) ? [Number(l[0]), Number(l[1])] : null;
      const same = sameList(norm, S.loopBars);
      S.loopBars = norm;
      if (!sameList(store.state.loop, norm)) store.set({ loop: norm });
      if (!same && S.playing) reanchor();
    },

    // The vocal trace follows the print in render mode and the live rack during edits.
    voiceTrail(id,now) {
      if (S.engine!=='anteprima') {
        if (S.printed?.id!==id) return null;
        const b=S.printed.buffer, data=S.printed.trail ??= {peaks:new Float32Array(72),hop:1/60};
        data.peaks.fill(0);
        const trim=S.monitorMix?.[1] ?? 1;
        for (let ch=0;ch<b.numberOfChannels;ch++) {
          const samples=b.getChannelData(ch);
          for (let i=0;i<72;i++) {
            const start=Math.floor((now+(i-72)*data.hop)*b.sampleRate);
            const end=Math.min(samples.length,start+b.sampleRate*data.hop);
            for (let k=Math.max(0,start);k<end;k+=8) data.peaks[i]=Math.max(data.peaks[i],Math.abs(samples[k])*trim);
          }
        }
        return {data,head:72,slot:1};
      }
      return S.tracks.get(id)?.vocalRack?.trail(now) ?? null;
    },

    backingMeter() {
      if (!S.ctx || !S.model || S.engine!=='anteprima') return null;
      const outputs=S.model.tracks.filter(t=>!voiceSlot(t) && audible(t)).map(t=>S.tracks.get(t.id)?.merge).filter(Boolean);
      return outputs.length ? backingTap(S.ctx,outputs) : null;
    },

    setMonitorMix(levels,firstMix=null,layer=null,enabled=false) {
      const transition=layer!==(S.layer ?? null) || enabled!==!!S.autoOn;
      S.layer=layer;
      S.autoOn=!!layer && enabled;
      const gains = [0,1,2].map(i=>dbToLin(Math.max(-36,Math.min(i ? 12 : 6,Number(levels[i]) || 0))
        -(S.autoOn ? layer.levels[i] : 0)));
      const active = !!firstMix || gains.some(g=>g!==1);
      if (firstMix!==S.firstMix) {
        S.firstMix=firstMix;
        setTrim(S.trimDb);
        if (S.model) for (const t of S.model.tracks) {
          const n=S.tracks.get(t.id);
          if (n) {
            firstInsert(n,t);
            if (S.model.arr?.meta?.constellation_mix) applyTrackParams(n,currentBar(),S.ctx.currentTime);
          }
        }
      }
      const changed = active !== !!S.monitorMix;
      S.monitorMix = active ? gains : null;
      if (transition && S.model) refreshMonitor();
      if (liveOnly || changed || transition || layer) evaluateMode();
      if (layer && S.engine==='render' && S.wantMode==='render' && S.playing) applyRenderAudibility();
      if (S.ctx) for (const n of S.tracks.values()) {
        applyMonitor(n,trackOf(S.model,n.id),S.ctx.currentTime);
      }
    },

    setMute(ids) {
      S.mute = [...(ids || [])];
      if (!sameList(store.state.mute, S.mute)) store.set({ mute: S.mute });
      evaluateMode();
      applyAudibility();
    },

    setSolo(ids) {
      S.solo = [...(ids || [])];
      if (!sameList(store.state.solo, S.solo)) store.set({ solo: S.solo });
      if (liveOnly) evaluateMode();
      applyAudibility();
    },

    preview(ref, { p, note, root_midi } = {}) {
      const token = ++S.previewToken;
      const c = ensureCtx();
      if (!c) return Promise.resolve();
      if (S.previewVoice) {
        const v = S.previewVoice;
        S.previewVoice = null;
        try {
          v.g.gain.setTargetAtTime(0, c.currentTime, 0.008);
          v.src.stop(c.currentTime + 0.06);
        } catch { /* ended */ }
      }
      if (!ref) return Promise.resolve();
      A.unlock();
      return need(ref, p ?? S.p, { label: 'CARICO IL SUONO' }).then((buf) => {
        if (!buf || token !== S.previewToken) return;
        const level = isolatedGain(buf);
        const now = c.currentTime + 0.005;
        const src = c.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rateFor(note, typeof root_midi === 'number' ? root_midi : null);
        const g = c.createGain();
        const maxLen = 10;
        const len = buf.duration / src.playbackRate.value;
        g.gain.setValueAtTime(level, now);
        if (len > maxLen) {
          g.gain.setValueAtTime(level, now + maxLen - 0.3);
          g.gain.linearRampToValueAtTime(0, now + maxLen);
          src.stop(now + maxLen + 0.01);
        }
        src.connect(g);
        g.connect(S.g.preview);
        src.start(now);
        const v = { src, g };
        S.previewVoice = v;
        src.onended = () => {
          if (S.previewVoice === v) S.previewVoice = null;
          try { g.disconnect(); } catch { /* gone */ }
        };
      });
    },

    async audition(trackId, ref, opts = null) {
      const track = S.model && trackOf(S.model, trackId);
      if (!track || track.kind === 'stem') return;
      // Keep playing the previous sample until its replacement has actually decoded.
      // Leaving a point or moving again invalidates its outstanding request.
      const ticket = {};
      S.auditionRequests.set(trackId, ticket);
      // Esc must drop the override synchronously. A model change (e.g.
      // adding a layer) cancels pending requests and could otherwise leave
      // the substitute playing twice while the original is still decoding.
      const cached = ref && S.cache.get(keyOf(ref, S.p));
      if (cached) cached.lastUse = Date.now();
      const ready = ref && (cached?.buffer || await need(ref, S.p));
      if (ref == null && track.ref) need(track.ref, S.p);
      if (S.auditionRequests.get(trackId) !== ticket) return;
      S.auditionRequests.delete(trackId);
      const hadOverrides = S.overrides.size;
      if (ref == null || !ready) S.overrides.delete(trackId);
      else S.overrides.set(trackId, { ref, root_midi: opts?.root_midi ?? null });
      const ch = rebuildPlans(new Set([trackId]));
      if (S.playing && S.engine === 'anteprima') reschedule(ch);
      if (!!hadOverrides !== !!S.overrides.size) evaluateMode();
    },

    // A scheduled or fading source can still read its AudioBuffer. A brush
    // must not change its samples while preparing the next crossfade.
    activeBuffers() {
      const active = new Set();
      for (const n of S.tracks.values()) for (const v of n.voices) active.add(v.src.buffer);
      return active;
    },

    // Keep an edited waveform private to this row, including when several rows
    // share a ref. The original decode stays untouched in the sample cache.
    auditionBuffer(trackId, buffer) {
      const t = S.model && trackOf(S.model, trackId);
      if (!t?.ref || !['stem','sound'].includes(t.kind)) return false;
      if (t.kind==='stem' && buffer && buffer.duration!==S.plans.get(trackId)?.buffer?.duration) return false;
      const prev = S.overrides.get(trackId);
      if (buffer == null) {
        if (!prev?.buffer) return false;
        S.overrides.delete(trackId);
      } else {
        if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || typeof buffer.getChannelData !== 'function') return false;
        S.auditionRequests.delete(trackId);
        S.overrides.set(trackId, { ref: t.ref, root_midi: t.root_midi, buffer });
      }
      const plan = S.plans.get(trackId);
      const next = buffer ?? S.cache.get(keyOf(t.ref, S.p))?.buffer;
      const only = new Set([trackId]);
      // A local edit generally leaves duration and pitch unchanged. Reuse
      // the entire plan, even when the caller edits the same buffer again.
      if (plan?.hits && (!prev || prev.buffer) && next && next.duration === plan.buffer.duration) {
        plan.buffer = next;
        if (S.playing && S.engine === 'anteprima') {
          const n=S.tracks.get(trackId);
          if (n) refreshWaveform(n,plan);
        }
      } else {
        const ch = rebuildPlans(only);
        if (S.playing && S.engine === 'anteprima') reschedule(ch, 0);
      }
      if (!prev?.buffer || buffer == null) evaluateMode();
      return true;
    },

    // A held MIDI key can be released independently, including while its sample is loading.
    playHit(trackId, vel = 1, note = null, key = null) {
      const t = trackOf(S.model, trackId);
      const c = ensureCtx();
      if (!t || !c || t.kind === 'stem') return;
      A.unlock();
      const n = trackNode(t);
      if (!n.auto && !S.live.has(t.id)) applyTrackParams(n, currentBar(), c.currentTime);
      const { ref, root } = soundOf(t);
      if (!ref) return;
      const when0 = c.currentTime;
      const model = S.model, live = S.live.get(trackId), override = S.overrides.get(trackId);
      const ready = override?.buffer ? Promise.resolve(override.buffer) : need(ref, S.p);
      ready.then((buf) => {
        if (!buf || model !== S.model || live !== S.live.get(trackId) || override !== S.overrides.get(trackId)) return;
        const when = Math.max(c.currentTime, when0) + 0.002;
        if (when - when0 > 0.4) return;                    // loaded too late: a late hit is worse than none
        const lv = S.live.get(t.id) || {};
        const base = rateFor(note ?? t.note, root);
        const rate = base * liveRate(lv);
        const full = buf.duration / rate;
        const maxS = lv.max_s ?? t.max_s;
        const dur = maxS ? Math.min(full, maxS) : full;
        if (key?.released) return;
        const fade = sampleRelease(t.release_ms);
        const voice = startVoice(n, buf, { when, dur, fade, gain: Math.max(0, Math.min(1.5, vel)) * sampleGain(t, ref),
          rate, base, choke: !key && !!t.choke });
        if (key && voice) key.release = () => {
          const end = Math.max(voice.when, c.currentTime) + FADE;
          if (!voice.stopping && end < voice.end) cutVoice(voice, end);
        };
      });
    },

    envelope(trackId) {
      const m = S.model;
      const t = trackOf(m, trackId);
      if (!t || t.kind !== 'stem') return null;
      const { ref } = soundOf(t);
      if (!ref) return null;
      const fe = S.fileEnv.get(fileEnvKey(keyOf(ref, S.p)));
      if (!fe) return null;
      const c = S.envCache.get(trackId);
      if (c && c.track === t && c.fe === fe) return c.env;
      const env = envelopeFromFile(fe.pow, stemPlacements(t.loops, m.barS, fe.dur), m.stepS || m.barS / 16,
        Math.max(0, Math.round(m.bars * 16)), dbToLin(t.gain_db));
      S.envCache.set(trackId, { track: t, fe, env });
      return env;
    },

    // The map waits for this low-priority decode before touching the mix.
    // The hover scheduler allows one request and one latest pointer target.
    pinAudition(refs, p) {
      const keys = new Set();
      for (const ref of refs) if (ref) keys.add(keyOf(ref,p ?? S.p));
      auditionPins.add(keys);
      return () => {
        if (auditionPins.delete(keys)) trimAuditions();
      };
    },

    warmOrchestra(notes) {
      if (!S.model || !S.layer || !S.autoOn || S.engine!=='render' || S.libraryGroup || S.isolation) return;
      // The first hover may replace dozens of one-shots. Prepare long
      // unscored parts once while the map opens, outside the gesture.
      for (const t of S.model.tracks) if (t.kind==='stem' && !t.mute && t.id!==S.printed?.id && !notes?.has(t.id) && t.ref)
        need(t.ref,S.p,{prio:1});
    },

    prepareHover(ref, p) {
      return need(ref, p ?? S.p, { prio: 1 });
    },

    warmSample(ref, p) {
      // Share this low priority decode with preview/audition on confirmation.
      // Avoid queuing a backlog if the pointer sweeps through many points.
      if (!ref || S.cache.has(keyOf(ref, p ?? S.p))) return;
      if (S.warming) return;
      S.warming = need(ref, p ?? S.p, { prio: 1 }).finally(() => { S.warming = null; });
    },

    // Views may inspect a decoded sample without fetching a stem or pinning PCM.
    sampleCached(ref, p) {
      return ref ? S.cache.get(keyOf(ref, p ?? S.p))?.buffer ?? null : null;
    },

    sample(ref, p) {
      return need(ref, p ?? S.p, { label: 'CARICO IL SUONO' }).then((buf) => {
        if (!buf) throw new Error(`non riesco a caricare ${ref}`);
        return buf;
      });
    },

    // Replacement is for a whole gesture snapshot. Omitting one axis then
    // restores that track's original curve/value without disturbing the rest.
    setLive(trackId, params, replace = false) {
      const had = S.live.size;
      const previous = S.live.get(trackId);
      const next = params == null ? {} : { ...(replace ? null : previous), ...params };
      if (next.bake == null) delete next.bake;
      if (next.eq == null) delete next.eq;
      const keys = Object.keys(next);
      if (!keys.length) {
        if (!previous) return;
        S.live.delete(trackId);
      } else {
        if (previous && Object.keys(previous).length === keys.length &&
            keys.every(key => Object.hasOwn(previous, key) && previous[key] === next[key])) return;
        S.live.set(trackId, next);
      }
      const n = S.tracks.get(trackId);
      if (n && S.ctx) {
        const lv = S.live.get(trackId);
        const now = S.ctx.currentTime;
        // The macro editor may send the same full strip snapshot for every
        // track. A point on one EQ curve does not change the faders or voices.
        if (previous?.gain_db !== lv?.gain_db || previous?.pan !== lv?.pan || previous?.lp !== lv?.lp ||
            previous?.hp !== lv?.hp || previous?.reverb !== lv?.reverb) {
          applyTrackParams(n, currentBar(), now);
        }
        if (previous?.eq !== lv?.eq) setTrackEQ(n, now);
        if (previous?.bake !== lv?.bake) setColor(n, lv?.bake);
        if (previous?.sculpt !== lv?.sculpt) setSculpt(n);
        if (previous?.bake === lv?.bake && previous?.semis === lv?.semis && previous?.max_s === lv?.max_s) {
          if (!!had !== !!S.live.size) evaluateMode();
          return;
        }
        const k = liveRate(lv);
        const rateChanged = liveRate(previous) !== k;
        const track = trackOf(S.model, trackId);
        const timing = track?.kind === 'sound' && (rateChanged || previous?.max_s !== lv?.max_s);
        let hits;
        if (timing) {
          const ch = rebuildPlans(new Set([trackId]));
          hits = S.plans.get(trackId)?.hits;
          // Align-end events change their *start*, too. Only those need a
          // new scheduling pass for the next 120 ms of this track.
          if (S.playing && S.engine === 'anteprima' && (track.align_end || track.events?.some(e => e.align_end))) {
            reschedule(ch, 0);
          }
        }
        for (const v of n.voices) {
          if (v.stopping) continue;
          // Event order is stable except for omitted or end-aligned hits.
          const hit = hits && v.index != null
            ? (hits[v.index]?.i === v.index ? hits[v.index] : hits.find(h => h.i === v.index))
            : null;
          if (hit) {
            v.base = hit.rate / k;
            const len = Math.min(hit.dur, v.limit) - v.elapsed;
            retimeTail(v, len, len < hit.full - v.elapsed - 1e-6, now, hit.dur <= v.limit && hit.fade ? hit.fade : FADE);
          } else if (timing && v.index == null) {
            const full = v.src.buffer.duration / (v.base * k);
            const cap = lv?.max_s ?? track.max_s ?? Infinity;
            retimeTail(v, Math.min(full, cap), cap < full, now, sampleRelease(track.release_ms));
          }
          if (timing || rateChanged) v.src.playbackRate.setTargetAtTime(v.base * k, now, 0.01);
          if (timing || previous?.bake !== lv?.bake) softenAttack(v, lv?.bake);
        }
      }
      if (!!had !== !!S.live.size) evaluateMode();
    },

    async outputs() {
      const md = hasWindow && navigator.mediaDevices;
      if (!md || !md.enumerateDevices) return [];
      const ds = await md.enumerateDevices();
      let k = 0;
      return ds.filter((d) => d.kind === 'audiooutput').map((d) => ({
        id: d.deviceId,
        nome: d.label || (d.deviceId === 'default' ? 'Uscita predefinita' : `Uscita ${++k}`),
        gruppo: d.groupId,
      }));
    },

    get output() { return S.sinkId || 'default'; },

    async setOutput(id) {
      const c = ensureCtx();
      if (!c || typeof c.setSinkId !== 'function') {
        store.emit('toast', { testo: 'Questo browser non sceglie l\'uscita: usa Chrome o Edge', tipo: 'info' });
        return false;
      }
      try {
        await c.setSinkId(!id || id === 'default' ? '' : id);
        S.sinkId = id || 'default';
        try { if (!store.services.api?.demo) localStorage.setItem('roccia.audio.uscita', S.sinkId); } catch { /* storage blocked */ }
        return true;
      } catch (err) {
        store.emit('toast', { testo: 'Non riesco a usare questa uscita', tipo: 'errore' });
        console.warn('[audio] setSinkId', err);
        return false;
      }
    },

    // Cheap activity estimate for many simultaneous shapes. No graph changes
    // or analyser per row. The focused shape can still use trackLevel for RMS.
    activity(id) {
      if (S.engine !== 'anteprima' || !trackOf(S.model, id)) return null;
      if (!S.playing || !S.ctx) return 0;
      const now = S.ctx.currentTime - outLatency();
      let peak = 0;
      const measure = key => {
        const n = S.tracks.get(key);
        if (!n?.voices.size || !audible(trackOf(S.model, key))) return;
        const gain = n.input.gain.value ?? 1;
        for (const v of n.voices) {
          if (now < v.when || now >= v.end) continue;
          if (v.stem) {
            const env = A.envelope(key);
            if (env) {
              const step = Math.floor(songAt(now, S.tr) / (S.model.stepS || S.model.barS / 16));
              peak = Math.max(peak, env[step] || 0);
              continue;
            }
          }
          const age = now - v.when + v.offset;
          const tail = Math.min(1, (v.end - now) / .04);
          peak = Math.max(peak, Math.sqrt(v.gain * gain) * tail / (1 + age * 3));
        }
      };
      measure(id);
      // A split preview retains the original id in the visible arrangement.
      const variant = S.previewVariants.get(id);
      if (variant) measure(variant);
      return Math.min(1, peak);
    },

    /** Post-fader mono RMS, -48..0 dBFS mapped to 0..1. Pass null on leaving the editor. */
    trackLevel(id) {
      if (id == null || !S.model || S.engine !== 'anteprima' || S.ctx?.state !== 'running') {
        detachLevel();
        return null;
      }
      if (!tap?.out || tap.id !== id) {
        detachLevel();
        // Resolve a split only on attachment. The view still knows the original id.
        const target = S.previewVariants.get(id) ?? id;
        const out = S.tracks.get(target)?.out;
        if (!out) return null;
        if (!tap) {
          const analyser = S.ctx.createAnalyser();
          analyser.fftSize = 512;
          tap = { analyser, samples: new Float32Array(analyser.fftSize) };
        }
        if (!tap.analyser.getFloatTimeDomainData) return null;
        out.connect(tap.analyser);
        tap.id = id;
        tap.out = out;
      }
      const samples = tap.samples;
      tap.analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
      return powerToLevel(energy / samples.length);
    },

    // Both analysers are already attached to the final stereo output. Read FFTs
    // only when the mix page is visible and reuse the buffers between frames.
    releaseSpectrum: detachSpectrum,
    mixPeaks, releaseMixTaps:detachMixTaps,
    // Snapshot the targets used by the scheduler, including trial overrides.
    // No analyser, AudioNode or transport change is required while paused.
    stripAt(id, bar, fallback) {
      const tr = trackOf(S.model,id) || fallback;
      if (!tr) return null;
      const lv = S.live.get(id) || {};
      const strip = stripSettings(tr,lv,prepAuto(monitorAutomation(tr)),bar);
      return { ...strip, id, ref:tr.ref, pan:lv.pan ?? tr.pan ?? 0,
        eq:monitorEQ(id,lv.eq ?? S.arrById.get(id)?.eq ?? tr.eq ?? []), bake:lv.bake,
        semis:lv.semis, maxS:lv.max_s ?? tr.max_s, sampleGain:tr.sound_gain_db,
        autoMix:S.tracks.get(id)?.firstCfg, sculpt:sculptSteps(id), enabled:audible(tr) };
    },

    spectrum(ids = null) {
      let g = S.g;
      if (ids?.length) {
        if (S.engine !== 'anteprima' || !g?.aL.getFloatFrequencyData) return null;
        const group = mixTaps().find(t=>t && t.ids.length===ids.length && t.ids.every((id,i)=>id===ids[i]));
        if (group && spectrumTap) detachSpectrum();
        if (!group && !sameList(spectrumTap?.ids, ids)) {
          detachSpectrum();
          const outputs = ids.flatMap(id=>{
            const n=S.tracks.get(id);
            return [n?.out,n?.vocalRack?.returns].filter(Boolean);
          });
          if (!outputs.length) return null;
          const split = S.ctx.createChannelSplitter(2);
          const aL = S.ctx.createAnalyser(), aR = S.ctx.createAnalyser();
          aL.fftSize = aR.fftSize = g.aL.fftSize;
          aL.smoothingTimeConstant = aR.smoothingTimeConstant = .65;
          split.connect(aL,0);
          split.connect(aR,1);
          for (const out of outputs) out.connect(split);
          spectrumTap = {outputs,split,ids:[...ids],aL,aR};
        }
        g = group || spectrumTap;
      }
      if (!g?.aL.getFloatFrequencyData) return null;
      const data = g.spectrum ??= {
        left: new Float32Array(g.aL.frequencyBinCount), right: new Float32Array(g.aR.frequencyBinCount),
        binHz: S.ctx.sampleRate / g.aL.fftSize,
      };
      g.aL.getFloatFrequencyData(data.left);
      g.aR.getFloatFrequencyData(data.right);
      return data;
    },

    meterTracks(ids) {
      if (S.engine !== 'anteprima' || !S.playing) return null;
      if (!levels || levels.reader.stale) prepareLevels();
      const outputs = ids.map(id=>S.tracks.get(id)?.out);
      if (!levels || outputs.length!==levels.outputs.length ||
          outputs.some((out,i)=>out!==levels.outputs[i])) return monitor(S.ctx, outputs);
      const {reader} = levels;
      reader.setActive(true);
      return {
        get values() { return reader.values; },
        get stale() { return reader.stale; },
        close() { reader.setActive(false); },
      };
    },

    meter() {
      if (!S.g) return { l: 0, r: 0 };
      const peak = (an, buf) => {
        an.getFloatTimeDomainData(buf);
        let m = 0;
        for (let i = 0; i < buf.length; i++) {
          const a = Math.abs(buf[i]);
          if (a > m) m = a;
        }
        return m;
      };
      return { l: peak(S.g.aL, S.g.bufL), r: peak(S.g.aR, S.g.bufR) };
    },
  };

  function audible(t) {
    const parent = S.previewParents?.get(t?.id);
    return (!S.libraryGroup || S.libraryGroup.has(parent ?? t?.id)) &&
      trackAudible(parent ? trackOf(S.model, parent) : t, S.mute, S.solo);
  }

  function applyAudibility() {
    if (S.ctx) {
      const now = S.ctx.currentTime;
      for (const n of S.tracks.values()) {
        const t = trackOf(S.model, n.id);
        applyMonitor(n,t,now);
        if (n.sculptSend) sculptLive.gate(n,audible(t));
      }
    }
    applyRenderAudibility();
  }

  // ---------------------------------------------------------------- wiring to the store
  store.clock = () => (S.playing || S.hasPos ? A.position() : null);
  if (!store.services.audio) store.services.audio = A;

  store.on('model', (m) => A.update(m));
  store.on('dirty', () => evaluateMode());
  store.on('voiceRec',()=>{ if (liveOnly) evaluateMode(); });
  store.on('project', (pr) => {
    if (liveOnly) {
      if (!S.model || pr?.p!==S.p) return;
      const before=S.stamp;
      prepareReference();
      if (before!==S.stamp) {
        if (S.model===store.state.model && (!store.state.dirty || S.score===S.model.arr)) S.sourcePrint=versionPrint(S.model,renderInfo());
        else S.sourcePrint=null;
        refreshMonitor();
        evaluateMode();
      }
      return;
    }
    if (!S.model || (pr?.p ?? null) !== S.p) return;   // another project is opening: wait for its model
    S.wantMode = null;
    evaluateMode();
  });
  store.on('loop', (l) => { if (!sameList(l, S.loopBars)) A.setLoop(l); });
  store.on('mute', (ids) => { if (!sameList(ids, S.mute)) A.setMute(ids || []); });
  store.on('solo', (ids) => { if (!sameList(ids, S.solo)) A.setSolo(ids || []); });
  store.on('files', (paths) => {
    // a render written again at the same path: forget the decoded copy
    let hit = false;
    for (const p of paths || []) {
      if (S.comparisonBuffer && p === renderRel(S.p, renderInfo()?.mix)) A.compareBuffer(null);
      const e = S.cache.get(keyOf(p, null, true));
      if (e) {
        S.cache.delete(e.key);
        hit = true;
      }
    }
    if (hit) {
      if (liveOnly) {
        S.stamp=S.pendingPrint=null;
        S.reports.clear();
        prepareReference();
        refreshMonitor();
      }
      S.wantMode = null;
      evaluateMode();
    }
  });

  if (hasWindow && typeof window.addEventListener === 'function') {
    const once = () => {
      A.unlock();
      window.removeEventListener('pointerdown', once, true);
      window.removeEventListener('keydown', once, true);
    };
    window.addEventListener('pointerdown', once, true);
    window.addEventListener('keydown', once, true);
  }

  if (store.state.model) A.update(store.state.model);
  return A;
}

export default createAudio;
