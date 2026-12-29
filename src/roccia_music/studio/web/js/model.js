import { t as ui } from './lingua.js';
// Roccia MCP: the song model (contract §7.3). Pure functions, no DOM: node-testable.
//
// buildModel(arr) reads an arrangement (roccia.arrangement/1, ENGLISH keys) and expands every sound track into the
// same events as the engine's `engine.arrangement.track_events` (same times, velocities, notes, choke, max_s,
// align_end, same order). The edit.* functions return a NEW arrangement and never touch their input; editing a
// pattern part turns only that part into an equivalent `hits` part.
//
// Not handled here (the render is the truth):
// - legacy Italian keys (battute/tracce/suoni...): the studio expects the English keys that `load()` produces.
//   buildModel marks such a file with `model.legacy = true` (and an empty track list) so the UI can say so.
// - `tuning`: events carry the written note; the engine retunes it at render time (`model.tuning` names it).

export const VELOCITY = { x: 1.0, o: 0.78, g: 0.45 };
export const DEFAULT_TAIL_S = 1.5;
const LEGACY_MARKERS = ['battute', 'tracce', 'suoni'];
const TRACK_PARAMS = new Set(['gain_db', 'pan', 'mute', 'note', 'max_s', 'release_ms', 'choke', 'align_end']);
const BOOL_PARAMS = new Set(['mute', 'choke', 'align_end']);
const AUTOMATION_RANGE = { lp: [20, 22000], hp: [20, 22000], volume: [-80, 12], reverb: [0, 1] };
const PART_KEEP = ['vel', 'gain_db', 'note', 'choke', 'max_s', 'align_end'];

// ---------------------------------------------------------------- small helpers

const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
/** Python's dict.get(k, default): a present key wins even when its value is null. */
const get = (o, k, d) => (has(o, k) ? o[k] : d);
const round = (x, n = 6) => {
  const f = 10 ** n;
  return Math.round(x * f) / f;
};

export function clone(x) {
  if (typeof structuredClone === 'function') return structuredClone(x);
  return JSON.parse(JSON.stringify(x));
}

/** Global sixteenth index of a (bar, step) pair; fractional positions go to the nearest cell. */
export function cellOf(bar, step) {
  return Math.round(bar * 16 + step);
}

/** Seconds per bar at `bpm` in 4/4, computed exactly like engine bars_to_seconds(arr, 1). */
export function barSeconds(bpm) {
  return (1 * 4 * 60) / bpm;
}

export function isLegacy(arr) {
  return !!arr && LEGACY_MARKERS.some((k) => has(arr, k));
}

function partGain(p) {
  return get(p, 'vel', 1.0) * 10 ** (get(p, 'gain_db', 0) / 20);
}

function patternsOf(p) {
  return Array.isArray(p.pattern16) ? p.pattern16 : [p.pattern16];
}

/** Hits [bar, step, vel] of a pattern part, in the engine's expansion order. */
function patternHits(p) {
  const pats = patternsOf(p);
  const out = [];
  const from = Math.trunc(p.from);
  const to = Math.trunc(p.to);
  for (let b = from, k = 0; b < to; b++, k++) {
    const pat = b === p.to - 1 && p.last ? p.last : pats[k % pats.length];
    const s = String(pat ?? '');
    for (let i = 0; i < s.length; i++) {
      const v = VELOCITY[s[i]];
      if (v !== undefined) out.push([b, i, v]);
    }
  }
  return out;
}

/** A pattern part as an equivalent hits part (same vel, gain_db, note, choke, max_s, align_end). */
export function partToHits(p) {
  if (has(p, 'hits')) return clone(p);
  const q = { hits: patternHits(p) };
  for (const k of PART_KEEP) if (has(p, k)) q[k] = clone(p[k]);
  return q;
}

function inferBars(arr) {
  let hi = 0;
  for (const t of arr.tracks || []) {
    for (const p of t.parts || []) {
      if (has(p, 'to')) hi = Math.max(hi, Math.trunc(p.to));
      for (const h of p.hits || []) hi = Math.max(hi, Math.trunc(h[0]) + 1);
    }
  }
  return hi;
}

function mainIds(arr) {
  const m = arr.main;
  const ids = typeof m === 'string' ? [m] : Array.isArray(m) ? [...m] : [];
  for (const t of arr.tracks || []) if (t && t.main && t.id) ids.push(t.id);
  return new Set(ids);
}

// ---------------------------------------------------------------- events (engine track_events)

const validRelease = ms => Number.isFinite(ms) && ms >= 4 && ms <= 250;

/** Events of a sound track sorted by time, as the engine computes them, plus bar/step/durSteps/part. */
export function trackEvents(arr, track) {
  const bar = barSeconds(arr.bpm);
  const step = bar / 16;
  const ev = [];
  const parts = track.parts || [];
  for (let j = 0; j < parts.length; j++) {
    const p = parts[j];
    const max_s = get(p, 'max_s', get(track, 'max_s', null));
    const align = get(p, 'align_end', get(track, 'align_end', false));
    const note0 = get(p, 'note', get(track, 'note', null));
    const choke = get(p, 'choke', get(track, 'choke', false));
    const g = partGain(p);
    if (has(p, 'hits')) {
      for (const h of p.hits || []) {
        let ms = max_s;
        const dur = h.length > 4 && h[4] ? h[4] : null;
        if (dur) {
          const d = dur * step;
          ms = ms ? Math.min(ms, d) : d;
        }
        const note = h.length > 3 && h[3] !== null && h[3] !== undefined ? h[3] : note0;
        ev.push(makeEvent(h[0], h[1], h[0] * bar + h[1] * step, h[2] * g, note, choke, ms, align, dur, j));
      }
      continue;
    }
    for (const [b, s, v] of patternHits(p)) {
      ev.push(makeEvent(b, s, b * bar + s * step, v * g, note0, choke, max_s, align, null, j));
    }
  }
  // Carry the optional cut envelope through all preview plans, including solo and offline exports.
  if (validRelease(track.release_ms)) for (const e of ev) e.release_ms = track.release_ms;
  ev.sort((a, b) => a.t - b.t); // stable, like Python's sort
  return ev;
}

function makeEvent(hb, hs, t, vel, note, choke, max_s, align_end, durSteps, part) {
  const pos = hb * 16 + hs;
  const bar = Math.floor(pos / 16 + 1e-9);
  return {
    bar, step: round(pos - bar * 16), t, vel, note: note ?? null,
    durSteps, part, choke: !!choke, max_s: max_s ?? null, align_end: !!align_end,
  };
}

// History snapshots are immutable. Filter edits usually copy the same thousands
// of notes. Share those arrays again after the edit, never during the callback.
function sameScoreData(a,b) {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object' || typeof b!=='object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length!==b.length) return false;
    for (let i=0;i<a.length;i++) if (!sameScoreData(a[i],b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>has(b,k) && sameScoreData(a[k],b[k]));
}

export function shareParts(arr,previous) {
  if (!Array.isArray(arr?.tracks) || !previous?.byId) return arr;
  let tracks;
  arr.tracks.forEach((row,i)=>{
    const parts=previous.byId.get(row?.id)?.parts;
    if (parts && parts!==row?.parts && sameScoreData(parts,row.parts)) {
      tracks ??= arr.tracks.slice();
      tracks[i]={...row,parts};
    }
  });
  return tracks ? {...arr,tracks} : arr;
}

// Auditions receive a finished draft. A timbre swap can reuse the score,
// but changed notes and timing still go through buildModel. Recompute any warnings.
export function previewModel(arr, base) {
  if (!base?.byId?.get) return buildModel(arr, base || {});
  return buildModel(arr, {
    previous: base, project: base.project, version: base.version, file: base.file,
  });
}

// Never reuse a failed expansion. A plugin notice or a tuning warning
// on another row, however, has no impact on the event timeline.
const invalidScore = new WeakSet();

// ---------------------------------------------------------------- the model

/**
 * buildModel(arr, {project, version, file}) → SongModel (contract §7.3).
 * Extra fields besides the contract: title, key, genre, legacy, tuning, warnings; tracks get index, role, parts.
 */
export function buildModel(arr, meta = {}) {
  const a = arr || {};
  const legacy = isLegacy(a);
  const bpm = Number(a.bpm) > 0 ? Number(a.bpm) : 120;
  const bars = Number.isInteger(a.bars) && a.bars > 0 ? a.bars : Math.max(1, inferBars(a));
  const barS = barSeconds(bpm);
  const stepS = barS / 16;
  const endIn = a.end && typeof a.end === 'object' ? a.end : {};
  const end = { bar: get(endIn, 'bar', bars) ?? bars, tail_s: get(endIn, 'tail_s', DEFAULT_TAIL_S) ?? DEFAULT_TAIL_S };
  // Geometry and audio always use the original section ids and bar ranges.
  const scene = a.meta?.roccia_scene;
  const sections = Object.entries(a.sections || {})
    .filter(([, v]) => Array.isArray(v) && v.length === 2)
    .map(([name, [from, to]]) => {
      const section = { name, from, to };
      const entry = get(scene, name, null);
      const title = typeof entry?.title === 'string' ? entry.title.trim().replace(/\s+/gu, ' ') : '';
      if (title && [...title].length <= 24) section.title = title;
      if (typeof entry?.color === 'string' && /^#[0-9a-f]{6}$/i.test(entry.color)) section.color = entry.color;
      return section;
    })
    .sort((x, y) => x.from - y.from);
  const sounds = a.sounds || {};
  const mains = mainIds(a);
  const warnings = [];
  if (legacy) warnings.push('formato vecchio (chiavi italiane): il modello è vuoto');
  if (a.tuning) warnings.push(`accordatura ${a.tuning}: le note sono quelle scritte, il render le riaccorda`);
  const activeChain = t => Array.isArray(t?.inserts) && t.inserts.some(s => s && !s.bypass && s.mix !== 0);
  if (activeChain(a.master) || (Array.isArray(a.tracks) && a.tracks.some(activeChain))) {
    warnings.push('Suono e Auto lavorano dal vivo. I plugin nativi e gli effetti non disponibili nel browser si ascoltano nel render finale.');
  }
  const calc = { ...a, bpm };
  const tracks = [];
  const buses = [];
  const byId = new Map();
  const list = legacy ? [] : a.tracks || [];
  list.forEach((t, index) => {
    if (!t || typeof t !== 'object') return;
    const kind = has(t, 'stem') ? 'stem' : 'sound';
    const snd = kind === 'sound' ? sounds[t.sound] || null : null;
    const customRelease = kind === 'sound' && validRelease(t.release_ms);
    if (has(t, 'release_ms') && !customRelease) warnings.push(`${t.id}: release_ms richiede una traccia suono e un valore da 4 a 250 ms`);
    const tr = {
      id: t.id, index, bus: t.bus, kind,
      soundKey: kind === 'sound' ? t.sound ?? null : null,
      ref: kind === 'sound' ? (snd ? snd.file ?? null : null) : t.stem ?? null,
      root_midi: snd ? snd.root_midi ?? null : null,
      sound_gain_db: snd ? snd.gain_db ?? 0 : 0,
      gain_db: t.gain_db ?? 0,
      pan: t.pan ?? 0,
      mute: !!t.mute,
      main: mains.has(t.id),
      note: t.note ?? null,
      choke: !!t.choke,
      max_s: t.max_s ?? null,
      ...(customRelease ? { release_ms: t.release_ms } : {}),
      align_end: !!t.align_end,
      eq: t.eq || [],
      inserts: t.inserts || [],
      automation: t.automation || [],
      role: t.role ?? (snd ? snd.role ?? null : null),
      parts: t.parts || [],
      events: [],
      loops: [],
      active: new Uint8Array(bars),
    };
    const previous=meta.previous;
    const old=previous?.byId.get(tr.id);
    // Compare the raw defaults as trackEvents distinguishes omitted and null values.
    const source=old && previous.arr.tracks[old.index];
    if (source && !invalidScore.has(old) && old.parts===tr.parts && old.kind===kind && previous.bpm===bpm && previous.bars===bars &&
        (kind==='stem' || ['note','align_end','choke','max_s','release_ms'].every(k=>source[k]===t[k] && has(source,k)===has(t,k)))) {
      tr.events=old.events;
      tr.loops=old.loops;
      tr.active=old.active;
    } else if (kind === 'sound') {
      try {
        tr.events = trackEvents(calc, t);
      } catch (err) {
        invalidScore.add(tr);
        warnings.push(`${t.id}: parti illeggibili (${err.message})`);
      }
      for (const e of tr.events) {
        const b = Math.floor(e.t / barS + 1e-9);
        if (b >= 0 && b < bars) tr.active[b] = 1;
      }
    } else {
      for (const p of t.parts || []) {
        if (!has(p, 'from') || !has(p, 'to')) continue;
        tr.loops.push({
          bar: p.from, t: p.from * barS, toBar: p.to,
          ...(p.offset_s != null ? { offset_s: p.offset_s } : {}),
          lengthBars: p.length_bars ?? null, gain: 10 ** ((p.gain_db ?? 0) / 20),
        });
        for (let b = Math.max(0, Math.trunc(p.from)); b < Math.min(bars, Math.ceil(p.to)); b++) tr.active[b] = 1;
      }
    }
    if (t.tuning) warnings.push(`${t.id}: accordatura ${t.tuning} non imitata in anteprima`);
    if (tr.bus && !buses.includes(tr.bus)) buses.push(tr.bus);
    tracks.push(tr);
    if (tr.id != null && !byId.has(tr.id)) byId.set(tr.id, tr);
  });
  return {
    arr: a,
    project: meta.project ?? null,
    version: meta.version ?? null,
    file: meta.file ?? null,
    title: a.title ?? a.titolo ?? null,
    key: a.key ?? null,
    genre: a.genre ?? null,
    bpm, bars, barS, stepS,
    durationS: end.bar * barS + end.tail_s,
    end, sections, buses, tracks, byId,
    legacy, tuning: a.tuning ?? null, warnings,
  };
}

/** An empty model with the same tempo: the "base" of a first draft (everything Claude wrote is new). */
export function emptyModel(like = {}) {
  const arr = { schema: 'roccia.arrangement/1', bpm: like.bpm || 120, bars: like.bars || 8, tracks: [], sounds: {} };
  return buildModel(arr, { project: like.project ?? null, version: null, file: null });
}

// ---------------------------------------------------------------- diff

function evKey(e) {
  // A timing edit is meaningful even when both onsets round to one cell.
  return `${e.bar}:${e.step}|${round(e.vel, 2)}|${e.note ?? ''}`;
}

function sameJSON(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * diffModels(base, next) → {any, tracks: {[id]: {added, removed, sound, params, isNew}}, gone: [ids], globals: [keys]}.
 * added/removed: [{bar, step, vel, note}]. A hit whose velocity or note changed is both removed and added.
 * Stem tracks: added/removed list the bars (step 0) that started/stopped sounding.
 * sound: null or {from, to} (the ref changed, or its root_midi/gain). params: names of changed track settings.
 */
export function diffModels(base, next) {
  const out = { any: false, tracks: {}, gone: [], globals: [] };
  if (!next) return out;
  const b = base || emptyModel(next);
  for (const k of ['bpm', 'bars']) if (b[k] !== next[k] && b.tracks.length) out.globals.push(k);
  for (const k of ['sections', 'buses', 'sidechain', 'master', 'tape_stops', 'end', 'key']) {
    if (b.tracks.length && !sameJSON(b.arr?.[k], next.arr?.[k])) out.globals.push(k);
  }
  for (const t of next.tracks) {
    const old = b.byId.get(t.id);
    const d = { added: [], removed: [], sound: null, params: [], isNew: !old };
    if (t.events===old?.events && t.loops===old.loops && t.active===old.active) {
      // Only channel parameters below can differ.
    } else if (t.kind === 'sound' && (!old || old.kind === 'sound')) {
      const count = new Map();
      for (const e of old ? old.events : []) {
        const k = evKey(e);
        if (!count.has(k)) count.set(k, []);
        count.get(k).push(e);
      }
      for (const e of t.events) {
        const k = evKey(e);
        const l = count.get(k);
        if (l && l.length) l.shift();
        else d.added.push({ bar: e.bar, step: e.step, vel: e.vel, note: e.note });
      }
      for (const l of count.values()) for (const e of l) d.removed.push({ bar: e.bar, step: e.step, vel: e.vel, note: e.note });
    } else {
      const was = old ? old.active : new Uint8Array(0);
      const n = Math.max(was.length, t.active.length);
      for (let i = 0; i < n; i++) {
        const x = t.active[i] || 0;
        const y = was[i] || 0;
        if (x && !y) d.added.push({ bar: i, step: 0, vel: 1, note: null });
        if (y && !x) d.removed.push({ bar: i, step: 0, vel: 1, note: null });
      }
      if (old && !sameJSON(old.loops, t.loops)) d.params.push('parti');
    }
    if (old) {
      if (old.ref !== t.ref || old.root_midi !== t.root_midi || old.sound_gain_db !== t.sound_gain_db || old.kind !== t.kind) {
        d.sound = { from: old.ref, to: t.ref };
      }
      for (const k of ['bus', 'gain_db', 'pan', 'mute', 'note', 'choke', 'max_s', 'release_ms', 'align_end', 'main']) {
        if (old[k] !== t[k]) d.params.push(k);
      }
      if (!sameJSON(old.eq, t.eq)) d.params.push('eq');
      if (!sameJSON(old.inserts, t.inserts)) d.params.push('inserts');
      if (!sameJSON(old.automation, t.automation)) d.params.push('automation');
    }
    if (d.isNew || d.added.length || d.removed.length || d.sound || d.params.length) out.tracks[t.id] = d;
  }
  for (const t of b.tracks) if (!next.byId.has(t.id)) out.gone.push(t.id);
  out.any = out.globals.length > 0 || out.gone.length > 0 || Object.keys(out.tracks).length > 0;
  return out;
}

/** Italian one-liners for a diff (registro "modifiche", the Claude panel). */
export function diffSummary(diff) {
  const out = [];
  if (!diff) return out;
  for (const [id, d] of Object.entries(diff.tracks)) {
    if (d.isNew) {
      out.push(`${id}: ${ui('traccia nuova', 'new track')}`);
      continue;
    }
    const bits = [];
    if (d.added.length) bits.push(`${d.added.length} ${d.added.length === 1 ? ui('colpo aggiunto', 'hit added') : ui('colpi aggiunti', 'hits added')}`);
    if (d.removed.length) bits.push(`${d.removed.length} ${d.removed.length === 1 ? ui('tolto', 'removed') : ui('tolti', 'removed')}`);
    if (d.sound) bits.push(`${ui('suono', 'sound')} → ${d.sound.to}`);
    if (d.params.length) bits.push(d.params.join(', '));
    out.push(`${id}: ${bits.join(' · ')}`);
  }
  for (const id of diff.gone) out.push(`${id}: ${ui('tolta', 'removed')}`);
  if (diff.globals.length) out.push(`${ui('brano', 'song')}: ${diff.globals.join(', ')}`);
  return out;
}

// ---------------------------------------------------------------- edits

function trackOf(a, id) {
  const t = (a.tracks || []).find((x) => x && x.id === id);
  if (!t) throw new Error(`traccia "${id}" non trovata`);
  return t;
}

function soundTrackOf(a, id, initParts = true) {
  const t = trackOf(a, id);
  if (has(t, 'stem')) throw new Error(`"${id}" è una traccia audio (stem), non ha colpi`);
  if (initParts && !Array.isArray(t.parts)) t.parts = [];
  return t;
}

function uniqueKey(obj, base) {
  if (!has(obj, base)) return base;
  let n = 2;
  while (has(obj, `${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function uniqueTrackId(a, base, sep = '-') {
  const ids = new Set((a.tracks || []).map((t) => t && t.id));
  if (!ids.has(base)) return base;
  let n = 2;
  while (ids.has(`${base}${sep}${n}`)) n++;
  return `${base}${sep}${n}`;
}

const hitPos = (h) => h[0] * 16 + h[1];
const sortHits = (hits) => hits.sort((x, y) => hitPos(x) - hitPos(y));
// A round trip through event.t / stepS may change the last bits. Never use
// the rounded grid cell for a drag: it can contain several distinct attacks.
const sameAttack = (x, y) => Math.abs(x - y) <= 4 * Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(y));

/** Indices of parts holding a hit in `cell` (pattern parts included, not converted). */
function partsAtCell(t, cell) {
  const out = [];
  t.parts.forEach((p, j) => {
    const hits = has(p, 'hits') ? p.hits || [] : has(p, 'pattern16') ? patternHits(p) : [];
    if (hits.some((h) => Math.round(hitPos(h)) === cell)) out.push(j);
  });
  return out;
}

function toHitsAt(t, j) {
  if (!has(t.parts[j], 'hits')) t.parts[j] = partToHits(t.parts[j]);
  if (!Array.isArray(t.parts[j].hits)) t.parts[j].hits = [];
  return t.parts[j];
}

function dropEmptyHitParts(t) {
  t.parts = t.parts.filter((p) => !(has(p, 'hits') && (!p.hits || p.hits.length === 0)));
}

function storedVel(p, vel) {
  const g = partGain(p);
  return round(g > 0 ? vel / g : vel, 4);
}

/** The part a new hit at `bar` should join: the pattern part covering it, else the hits part nearest in bars. */
function targetPart(t, bar) {
  let j = t.parts.findIndex((p) => has(p, 'pattern16') && Math.trunc(p.from) <= bar && bar < Math.trunc(p.to));
  if (j >= 0) return toHitsAt(t, j);
  let best = -1;
  let dist = Infinity;
  t.parts.forEach((p, k) => {
    if (!has(p, 'hits')) return;
    for (const h of p.hits || []) {
      const d = Math.abs(Math.floor(hitPos(h) / 16 + 1e-9) - bar);
      if (d < dist) {
        dist = d;
        best = k;
      }
    }
    if (best < 0 && (!p.hits || !p.hits.length)) best = k;
  });
  if (best >= 0) return toHitsAt(t, best);
  t.parts.push({ hits: [] });
  return t.parts[t.parts.length - 1];
}

function addHit(t, bar, step, vel, note) {
  const p = targetPart(t, bar);
  const h = [bar, step, storedVel(p, vel)];
  if (note !== undefined && note !== null) h.push(note);
  p.hits.push(h);
  sortHits(p.hits);
}

function removeAtCell(t, cell, parts) {
  for (const j of parts) {
    const p = toHitsAt(t, j);
    p.hits = p.hits.filter((h) => Math.round(hitPos(h)) !== cell);
  }
  dropEmptyHitParts(t);
}

function makeSound(ref, opts = {}, old = null) {
  // A new root on the same file must preserve its gain, licence and metadata.
  const s = old?.file === ref ? { ...old } : { file: ref };
  s.root_midi = has(opts, 'root_midi') ? opts.root_midi ?? null : null;
  if (has(opts, 'gain_db') && opts.gain_db != null) s.gain_db = opts.gain_db;
  const role = has(opts, 'role') ? opts.role : old?.role;
  if (role) s.role = role;
  for (const k of ['licence', 'description']) if (opts[k]) s[k] = opts[k];
  return s;
}

function replaceSound(a,id,ref,opts) {
  const t = trackOf(a, id);
  const shape=a.meta?.roccia_vertices?.[id];
  if (shape) shape.ref=ref;
  if (has(t, 'stem')) {
    t.stem = ref;
    return a;
  }
  a.sounds = a.sounds || {};
  const key = t.sound;
  const shared = (a.tracks || []).some((x) => x && x !== t && x.sound === key);
  const old = a.sounds[key] || null;
  if (shared || key == null) {
    const nk = uniqueKey(a.sounds, String(t.id));
    a.sounds[nk] = makeSound(ref, opts, old);
    t.sound = nk;
  } else {
    a.sounds[key] = makeSound(ref, opts, old);
  }
}

function cleanUnusedSound(a, key) {
  if (key == null || !a.sounds || !has(a.sounds, key)) return;
  if (!(a.tracks || []).some((t) => t && t.sound === key)) delete a.sounds[key];
}

function applySounds(a, choices) {
  for (const {id,ref,options,events,tonic} of choices) {
    if (events) {
      const row=trackOf(a,id);
      const {stem,parts}=row;
      if (!stem || !events.length) throw new Error('Partitura mancante');
      a.meta ??= {};
      a.meta.roccia_midi ??= {};
      a.meta.roccia_midi[id]={stem,parts,score:'compose/notes.mid'};
      delete row.stem;
      row.sound=null;
      row.parts=[{hits:events.map(e=>[e.bar,e.step,e.vel,e.note,e.max_s*16/barSeconds(a.bpm)])}];
    }
    replaceSound(a,id,ref,options);
    // Give a pitched accent a default note. Written parts and hits keep their own pitch.
    if (Number.isFinite(tonic) && !events) trackOf(a,id).note ??= tonic;
  }
  return a;
}

// Only for immutable Studio previews. Copy every branch written by
// replaceSound, stem conversion and Auto. Never copy or edit the score.
export function previewSounds(arr, choices) {
  const draft={...arr, tracks:arr.tracks.map(t=>t && {...t})};
  if (arr.sounds) draft.sounds={...arr.sounds};
  if (arr.meta) {
    const meta=draft.meta={...arr.meta};
    if (meta.roccia_midi) meta.roccia_midi={...meta.roccia_midi};
    if (meta.roccia_vertices) {
      meta.roccia_vertices={...meta.roccia_vertices};
      for (const [id,shape] of Object.entries(meta.roccia_vertices)) {
        if (shape) meta.roccia_vertices[id]={...shape};
      }
    }
  }
  return applySounds(draft, choices);
}

export const edit = {
  /** Add a hit at (bar, step) with event velocity `vel`, or remove every hit in that cell. */
  // Paused hits are absent from both the render and the preview, including
  // choke and sidechain triggers. Keep their exact part settings in the song.
  pauseHits(arr, id, cells, resume=false) {
    const a=clone(arr);
    const t=soundTrackOf(a,id);
    const wanted=new Set(cells);
    const meta=a.meta ||= {};
    const saved=meta.roccia_pauses ||= [];
    if (resume) {
      meta.roccia_pauses=saved.filter(row=>{
        if (row.id!==id || !wanted.has(row.cell)) return true;
        const {hits,...props}=row.part;
        const part=t.parts.find(p=>{
          if (!p.hits) return false;
          const {hits:existing,...options}=p;
          return JSON.stringify(options)===JSON.stringify(props);
        });
        if (part) part.hits=sortHits(part.hits.concat(hits));
        else t.parts.push(row.part);
        return false;
      });
      if (!meta.roccia_pauses.length) delete meta.roccia_pauses;
      return a;
    }
    t.parts.forEach((source,j)=>{
      const part=partToHits(source);
      if (!part.hits.some(h=>wanted.has(Math.round(hitPos(h))))) return;
      const {hits,...props}=part;
      const removed=new Map();
      part.hits=hits.filter(h=>{
        const cell=Math.round(hitPos(h));
        if (!wanted.has(cell)) return true;
        if (!removed.has(cell)) removed.set(cell,[]);
        removed.get(cell).push(h);
        return false;
      });
      for (const [cell,group] of removed) saved.push({id,cell,part:{...props,hits:group}});
      t.parts[j]=part;
    });
    dropEmptyHitParts(t);
    if (!a.bars) a.bars=inferBars(arr);
    return a;
  },

  toggleHit(arr, id, bar, step, vel = 1, opts = {}) {
    const a = clone(arr);
    const t = soundTrackOf(a, id);
    const cell = cellOf(bar, step);
    const at = partsAtCell(t, cell);
    if (at.length) removeAtCell(t, cell, at);
    else addHit(t, bar, step, vel, opts.note);
    return a;
  },

  /**
   * Remove many hits in one go: `hits` = [{bar, step}] (or [{track, bar, step}]: other tracks' entries are skipped,
   * or [bar, step] pairs). Only the pattern parts holding one of those cells become hits parts.
   */
  removeHits(arr, id, hits) {
    const a = clone(arr);
    const t = soundTrackOf(a, id);
    const cells = new Set();
    for (const h of hits || []) {
      if (Array.isArray(h)) cells.add(cellOf(h[0], h[1]));
      else if (h && (h.track === undefined || h.track === null || h.track === id)) cells.add(cellOf(h.bar, h.step));
    }
    if (!cells.size) return a;
    const at = [];
    t.parts.forEach((p, j) => {
      const hs = has(p, 'hits') ? p.hits || [] : has(p, 'pattern16') ? patternHits(p) : [];
      if (hs.some((h) => cells.has(Math.round(hitPos(h))))) at.push(j);
    });
    for (const j of at) {
      const p = toHitsAt(t, j);
      p.hits = p.hits.filter((h) => !cells.has(Math.round(hitPos(h))));
    }
    dropEmptyHitParts(t);
    return a;
  },

  /** Set the event velocity of the hits in a cell (vel ≤ 0 removes them; an empty cell gets a new hit). */
  setHitVel(arr, id, bar, step, vel) {
    const a = clone(arr);
    const t = soundTrackOf(a, id);
    const cell = cellOf(bar, step);
    const at = partsAtCell(t, cell);
    if (!(vel > 0)) {
      if (at.length) removeAtCell(t, cell, at);
      return a;
    }
    if (!at.length) {
      addHit(t, bar, step, vel);
      return a;
    }
    for (const j of at) {
      const p = toHitsAt(t, j);
      for (const h of p.hits) if (Math.round(hitPos(h)) === cell) h[2] = storedVel(p, vel);
    }
    return a;
  },

  /** Move one attack, including simultaneous notes across parts. Positions are absolute sixteenths. */
  moveHit(arr, id, fromStep, toStep) {
    const a = clone(arr);
    const t = soundTrackOf(a, id, false);
    if (!Number.isFinite(fromStep) || !Number.isFinite(toStep)) throw new Error('Posizione del colpo non valida.');
    if (!t.parts?.length || sameAttack(fromStep, toStep)) return a;
    const bars = a.bars ?? Math.max(1, inferBars(a));
    if (toStep < 0 || toStep >= bars * 16) throw new Error('Sposta il colpo entro i limiti del brano.');
    const bar = Math.floor(toStep / 16);
    const step = toStep - bar * 16;
    let moved = false;
    let occupied = false;
    t.parts.forEach((p, i) => {
      const part = has(p, 'hits') ? p : partToHits(p);
      let changed = false;
      for (const hit of part.hits || []) {
        const pos = hitPos(hit);
        if (sameAttack(pos, fromStep)) {
          hit[0] = bar;
          hit[1] = step;
          changed = true;
        } else if (sameAttack(pos, toStep)) occupied = true;
      }
      if (changed) {
        sortHits(part.hits);
        t.parts[i] = part;
        moved = true;
      }
    });
    if (moved && occupied) throw new Error('Posizione occupata da un altro colpo. Scegli un punto libero.');
    if (moved && a.meta?.roccia_pauses?.some(p=>p.id===id && p.cell===Math.round(toStep))) {
      throw new Error('Posizione occupata da un colpo spento. Scegli un punto libero.');
    }
    // Keep trailing rests when the final pattern or hit defined the length.
    if (moved && a.bars == null && inferBars(a) < bars) a.bars = bars;
    return a;
  },

  /** Rotate the hits inside [fromBar, toBar) by `steps` sixteenths (wrapping inside the window). */
  shiftHits(arr, id, fromBar, toBar, steps) {
    const a = clone(arr);
    const t = soundTrackOf(a, id);
    const lo = fromBar * 16;
    const hi = toBar * 16;
    const len = hi - lo;
    if (!(len > 0) || !steps) return a;
    t.parts.forEach((p, j) => {
      const hits = has(p, 'hits') ? p.hits || [] : has(p, 'pattern16') ? patternHits(p) : [];
      if (!hits.some((h) => hitPos(h) >= lo && hitPos(h) < hi)) return;
      const q = toHitsAt(t, j);
      for (const h of q.hits) {
        const pos = hitPos(h);
        if (pos < lo || pos >= hi) continue;
        const np = lo + ((((pos - lo + steps) % len) + len) % len);
        const nb = Math.floor(np / 16 + 1e-9);
        h[0] = nb;
        h[1] = round(np - nb * 16);
      }
      sortHits(q.hits);
    });
    return a;
  },

  /** Change the sound of a track. A sound key shared with other tracks gets a new key (the track id). */
  setSound(arr, id, ref, opts = {}) {
    const a = clone(arr);
    replaceSound(a,id,ref,opts);
    return a;
  },

  // A complete orchestration gets one private copy, including shared sound keys.
  setSounds(arr, choices) {
    const a=clone(arr);
    return applySounds(a, choices);
  },

  /** "+": a copy of the track (id "<id>+2", same parts) that plays the new sound, right after it. */
  layerSound(arr, id, ref, opts = {}) {
    return edit.layerSounds(arr, [id], ref, opts).arr;
  },

  // Batch layering copies the arrangement once, even on a large selection.
  layerSounds(arr, sources, ref, opts = {}) {
    const a = clone(arr);
    a.sounds = a.sounds || {};
    const ids = new Set(a.tracks.map((x) => x && x.id));
    const layers = new Map();
    for (const id of new Set(sources)) {
      const t = soundTrackOf(a, id);
      let n = 2;
      while (ids.has(`${id}+${n}`)) n++;
      const nid = `${id}+${n}`;
      ids.add(nid);
      const key = uniqueKey(a.sounds, nid);
      a.sounds[key] = makeSound(ref, opts, a.sounds[t.sound]);
      const copy = clone(t);
      copy.id = nid;
      copy.sound = key;
      if (a.meta?.roccia_vertices?.[id]) a.meta.roccia_vertices[nid]={...clone(a.meta.roccia_vertices[id]),ref};
      for (const key of ['roccia_rack','roccia_locks','roccia_forme']) {
        if (a.meta?.[key]?.[id]) a.meta[key][nid]=clone(a.meta[key][id]);
      }
      if (a.meta?.roccia_sculpt?.[id]) a.meta.roccia_sculpt[nid]=clone(a.meta.roccia_sculpt[id]);
      if (opts.role) delete copy.role;
      delete copy.main;
      a.tracks.splice(a.tracks.indexOf(t) + 1, 0, copy);
      layers.set(id, copy);
    }
    return { arr: a, layers };
  },

  /** gain_db, pan, mute, note, max_s, release_ms, choke, align_end. null (or false for booleans) removes the key. */
  setTrackParam(arr, id, key, value) {
    if (!TRACK_PARAMS.has(key)) throw new Error(`parametro "${key}" non modificabile`);
    const a = clone(arr);
    const t = trackOf(a, id);
    if (value === null || value === undefined || (BOOL_PARAMS.has(key) && value === false)) delete t[key];
    else if (key === 'release_ms' && (!t.sound || !validRelease(value))) {
      throw new Error('release_ms richiede una traccia suono e un valore da 4 a 250 ms');
    }
    else if (key === 'pan') t[key] = Math.max(-1, Math.min(1, Number(value)));
    else t[key] = value;
    return a;
  },

  /** Set constant 'lp'|'hp'|'reverb'|'volume' automation (null removes it). */
  setAutomationConst(arr, id, type, value) {
    const a = clone(arr);
    writeAutomationConst(a, trackOf(a,id), type, value);
    return a;
  },

  /** A new empty sound track (its sound key is the track id; ids get -2, -3 when taken). */
  addSoundTrack(arr, { id, bus = 'drums', ref, root_midi = null, note = null, parts = [] } = {}) {
    const a = clone(arr);
    a.tracks = a.tracks || [];
    a.sounds = a.sounds || {};
    const tid = uniqueTrackId(a, id || 'traccia');
    const key = uniqueKey(a.sounds, tid);
    a.sounds[key] = makeSound(ref, { root_midi });
    const t = { id: tid, bus, sound: key, parts: clone(parts) };
    if (note !== null && note !== undefined) t.note = note;
    a.tracks.push(t);
    return a;
  },

  /** A new stem track: the file plays from `from` to `to`, looped every lengthBars (null = the file length). */
  addStemTrack(arr, { id, bus = 'music', stem, from = 0, to, lengthBars = null, gain_db = null } = {}) {
    const a = clone(arr);
    a.tracks = a.tracks || [];
    const tid = uniqueTrackId(a, id || 'audio');
    const part = { from, to: to ?? (Number.isInteger(a.bars) ? a.bars : from + 4) };
    if (lengthBars) part.length_bars = lengthBars;
    const t = { id: tid, bus, stem, parts: [part] };
    if (gain_db !== null && gain_db !== undefined) t.gain_db = gain_db;
    a.tracks.push(t);
    return a;
  },

  /** Remove a track, its sound when no other track uses it, and its mentions in sidechain and main. */
  removeTrack(arr, id) {
    const a = clone(arr);
    const t = trackOf(a, id);
    a.tracks = a.tracks.filter((x) => x !== t);
    if (a.meta?.roccia_pauses) a.meta.roccia_pauses=a.meta.roccia_pauses.filter(p=>p.id!==id);
    if (a.meta?.voice_takes) delete a.meta.voice_takes[id];
    for(const key of ['roccia_vertices','roccia_rack','roccia_locks','roccia_forme','roccia_sculpt']) {
      if (a.meta?.[key]) delete a.meta[key][id];
    }
    if (Array.isArray(a.meta?.voice_mix?.changes)) {
      a.meta.voice_mix.changes = a.meta.voice_mix.changes.filter(c => c.id !== id);
    }
    cleanUnusedSound(a, t.sound);
    if (a.sidechain) {
      const list = (Array.isArray(a.sidechain) ? a.sidechain : [a.sidechain])
        .map((sc) => (sc && Array.isArray(sc.from) ? { ...sc, from: sc.from.filter((x) => x !== id) } : sc))
        .filter((sc) => !(sc && Array.isArray(sc.from) && sc.from.length === 0));
      if (list.length) a.sidechain = list;
      else delete a.sidechain;
    }
    if (a.main === id) delete a.main;
    else if (Array.isArray(a.main)) {
      a.main = a.main.filter((x) => x !== id);
      if (!a.main.length) delete a.main;
    }
    return a;
  },

  /**
   * The base arrangement with the tracks `idsFromNext` taken from `nextArr` ("UNA ALLA VOLTA").
   * A track missing in next is removed; a new one is placed after its neighbour in next. Its sound comes along
   * (renamed when the key means another sound in base and other base tracks use it); its bus settings too if new.
   */
  mergeTracks(baseArr, nextArr, idsFromNext) {
    let a = clone(baseArr);
    a.tracks = a.tracks || [];
    a.sounds = a.sounds || {};
    const next = nextArr || {};
    const nextTracks = next.tracks || [];
    let needBars = 0;
    for (const id of idsFromNext || []) {
      const nt = nextTracks.find((x) => x && x.id === id);
      const bi = a.tracks.findIndex((x) => x && x.id === id);
      if (!nt) {
        if (bi >= 0) a = edit.removeTrack(a, id);
        continue;
      }
      const t = clone(nt);
      if (has(t, 'sound')) {
        const ns = (next.sounds || {})[t.sound];
        const bs = a.sounds[t.sound];
        const usedByOthers = a.tracks.some((x) => x && x.id !== id && x.sound === t.sound);
        if (ns && bs && !sameJSON(ns, bs) && usedByOthers) {
          const nk = uniqueKey(a.sounds, String(id));
          a.sounds[nk] = clone(ns);
          t.sound = nk;
        } else if (ns) {
          a.sounds[t.sound] = clone(ns);
        }
      }
      if (t.bus && next.buses && has(next.buses, t.bus) && !(a.buses && has(a.buses, t.bus))) {
        a.buses = a.buses || {};
        a.buses[t.bus] = clone(next.buses[t.bus]);
      }
      const old = bi >= 0 ? a.tracks[bi] : null;
      if (bi >= 0) a.tracks[bi] = t;
      else {
        const ni = nextTracks.indexOf(nt);
        let at = a.tracks.length;
        for (let k = ni - 1; k >= 0; k--) {
          const prev = a.tracks.findIndex((x) => x && x.id === nextTracks[k].id);
          if (prev >= 0) {
            at = prev + 1;
            break;
          }
        }
        a.tracks.splice(at, 0, t);
      }
      if (old && old.sound !== t.sound) cleanUnusedSound(a, old.sound);
      for (const p of t.parts || []) {
        if (has(p, 'to')) needBars = Math.max(needBars, Math.ceil(p.to) - 1);
        for (const h of p.hits || []) needBars = Math.max(needBars, Math.trunc(h[0]) + 1);
      }
    }
    if (Number.isInteger(a.bars) && needBars > a.bars && Number.isInteger(next.bars)) {
      a.bars = Math.max(a.bars, next.bars);
    }
    return a;
  },
};

// ---------------------------------------------------------------- key names (HUD in Italian, files in English)

const NOTE_IT = { C: 'DO', D: 'RE', E: 'MI', F: 'FA', G: 'SOL', A: 'LA', B: 'SI' };
const NOTE_EN = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };
const MODE_IT = {
  minor: 'MIN', min: 'MIN', m: 'MIN', minore: 'MIN', major: 'MAG', maj: 'MAG', '': 'MAG', maggiore: 'MAG',
  dorian: 'DORICO', phrygian: 'FRIGIO', lydian: 'LIDIO', mixolydian: 'MISOLIDIO', locrian: 'LOCRIO', aeolian: 'EOLIO',
  ionian: 'IONICO', dorico: 'DORICO', frigio: 'FRIGIO', lidio: 'LIDIO', misolidio: 'MISOLIDIO', locrio: 'LOCRIO',
};
const MODE_EN = {
  min: 'minor', minore: 'minor', minor: 'minor', m: 'minor', mag: 'major', maggiore: 'major', major: 'major', '': 'major',
  dorico: 'dorian', frigio: 'phrygian', lidio: 'lydian', misolidio: 'mixolydian', locrio: 'locrian', eolio: 'aeolian',
};

/** 'A minor' → 'LA MIN', 'Bb major' → 'SI♭ MAG', 'F# dorian' → 'FA♯ DORICO'; unknown text is uppercased. */
export function keyToItalian(key) {
  if (!key) return '';
  const s = String(key).trim();
  const m = /^([A-Ga-g])\s*([#♯b♭]?)\s*(.*)$/.exec(s);
  if (!m) return s.toUpperCase();
  const note = NOTE_IT[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? '♯' : m[2] ? '♭' : '';
  const mode = MODE_IT[m[3].toLowerCase()];
  if (mode === undefined) return `${note}${acc} ${m[3].toUpperCase()}`.trim();
  return `${note}${acc} ${mode}`;
}

/** What the user types in the form ('la minore', 'Sib maggiore', 'A minor') → the engine's 'A minor'. */
export function keyToEnglish(text) {
  if (!text) return null;
  const s = String(text).trim();
  const it = /^(do|re|mi|fa|sol|la|si)\s*([#♯b♭]?)\s*(.*)$/i.exec(s);
  if (it) {
    const acc = it[2] === '#' || it[2] === '♯' ? '#' : it[2] ? 'b' : '';
    const mode = MODE_EN[it[3].toLowerCase()] ?? it[3].toLowerCase();
    return `${NOTE_EN[it[1].toLowerCase()]}${acc} ${mode}`.trim();
  }
  const en = /^([A-Ga-g])\s*([#♯b♭]?)\s*(.*)$/.exec(s);
  if (en) {
    const acc = en[2] === '#' || en[2] === '♯' ? '#' : en[2] ? 'b' : '';
    const mode = MODE_EN[en[3].toLowerCase()] ?? (/^(dorian|phrygian|lydian|mixolydian|locrian|aeolian|ionian)$/i.test(en[3]) ? en[3].toLowerCase() : null);
    if (mode === null) return s;
    return `${en[1].toUpperCase()}${acc} ${mode}`.trim();
  }
  return s;
}

// ---------------------------------------------------------------- text helpers for the UI (pure)

/** 'v13' → 'VERSIONE 13'; other names as written. */
export function versionLabel(name) {
  if (!name) return '';
  const m = /^v(\d+)$/.exec(String(name));
  return `${ui('VERSIONE', 'VERSION')} ${m ? m[1] : String(name).toUpperCase()}`;
}

/** Localized number (Italian example): 132.5 → '132,5', -10.09 → '−10,1' (true minus sign). */
export function fmtNum(x, digits = 1) {
  if (x === null || x === undefined || Number.isNaN(Number(x))) return '';
  const n = Number(x);
  const s = Math.abs(n).toFixed(digits).replace(/\.0+$/, '').replace('.', ui(',', '.'));
  return (n < 0 ? '−' : '') + s;
}

/** Bars count from 0 on screen too, as in the arrangement: [16, 24) → '16–24'. */
export function barsLabel(bars) {
  if (!Array.isArray(bars) || bars.length < 2) return '';
  const a = Math.floor(bars[0]);
  const b = Math.ceil(bars[1]);
  return b > a ? `${a}–${b}` : `${a}`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------------------------------------------------------------- versions

/** 'v14' after ['v1', 'v13', 'bozza']; 'v1' when there is none. */
export function nextVersionName(names) {
  let max = 0;
  for (const n of names || []) {
    const m = /^v(\d+)$/.exec(String(n));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `v${max + 1}`;
}

/** Sort version names like the server: vN numerically first, then the others (by `date` when given). */
export function sortVersionNames(names, date = () => 0) {
  const num = (n) => {
    const m = /^v(\d+)$/.exec(String(n));
    return m ? parseInt(m[1], 10) : null;
  };
  return [...names].sort((a, b) => {
    const x = num(a);
    const y = num(b);
    if (x !== null && y !== null) return x - y;
    if (x !== null) return -1;
    if (y !== null) return 1;
    return date(a) - date(b);
  });
}

export default {
  buildModel, emptyModel, diffModels, diffSummary, edit, nextVersionName, sortVersionNames, partToHits, trackEvents, cellOf,
  isLegacy, clone, keyToItalian, keyToEnglish,
};

// Batch mix edits own a detached arrangement. Avoid cloning the whole
// song twice per instrument when committing a single gesture.
export function writeAutomationConst(a, t, type, value) {
  const range = AUTOMATION_RANGE[type];
  if (!range) throw new Error(`automazione "${type}" non prevista`);
  const list = Array.isArray(t.automation) ? t.automation : [];
  const idx = list.findIndex((x) => x && x.type === type);
  let out;
  if (value === null || value === undefined) {
    out = list.filter((x) => !(x && x.type === type));
  } else {
    const v = Math.max(range[0], Math.min(range[1], Number(value)));
    const points = [[0, v]];
    if (type === 'lp' || type === 'hp') {
      // The engine filters only through the last cutoff point plus a short settle.
      const bars = Number.isInteger(a.bars) && a.bars > 0 ? a.bars : Math.max(1, inferBars(a));
      points.push([bars, v]);
    }
    const entry = { ...(idx >= 0 ? list[idx] : {}), type, points };
    delete entry.v5_window;
    out = [];
    list.forEach((x, i) => {
      if (i === idx) out.push(entry);
      else if (!(x && x.type === type)) out.push(x);
    });
    if (idx < 0) out.push(entry);
  }
  if (out.length) t.automation = out;
  else delete t.automation;
}
