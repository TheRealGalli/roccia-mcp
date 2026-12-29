// Roccia MCP: splitting a track for the SUONO view (contract §10.6). Pure functions on an arrangement
// (roccia.arrangement/1), no DOM, node-testable (tests/studio/js/model-split.test.mjs). Like model.js's edit.*, every
// function returns a NEW arrangement and leaves its input untouched; the results pass /api/valida.
//
// splitHits(arr, id, hits)                 some hits of a sound track → their own track "<id>-2" (same bus, params,
//                                          a copy of the sound entry under the new id). Sidechains it fed, it feeds.
// stemSourceRange(arr, id, from, to, s)    which seconds of a stem's file sound in bars [from, to)
// stemBakePlan(arr, id, from, to, s)       what to cut and how the baked section plays (one rule, documented below)
// splitStemRange(arr, id, from, to, file, lengthBars, opts)
//                                          the stem stops sounding in [from, to); "<id>-fx-N" plays the baked file there
// undoSplit(arr, primaTrack, primaSound, newId)   back to how the track was before a split
// selectionFocus(arr, sel, id)             what the view works on: the whole line, some hits, bars of a stem
//
// How the engine places a stem (engine.arrangement.stem_loops): every part plays the WHOLE file from its start at
// `from`, again every `length_bars` (default: the file length in bars, Python-rounded), and the last placement is cut
// at `to` for a partial loop. Explicit offset_s trims the source and enforces the end even for a whole loop.

import { clone, partToHits, barSeconds, cellOf } from './model.js';

const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const SILENT_DB = -80;        // the engine's volume floor
const DIP_FADE = 0.01;        // bars: the volume dip ramps over 1/100 of a bar (no click)

/** Python's round(): halves go to the even neighbour (round(2.5) = 2), as the engine computes length_bars. */
export function pyRound(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

function trackOf(a, id) {
  const t = (a.tracks || []).find((x) => x && x.id === id);
  if (!t) throw new Error(`traccia "${id}" non trovata`);
  return t;
}

function uniqueKey(obj, base) {
  if (!has(obj, base)) return base;
  let n = 2;
  while (has(obj, `${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** The first free track id "<base>-<n>", n from `first`. */
export function freeTrackId(arr, base, first = 2) {
  const ids = new Set((arr.tracks || []).map((t) => t && t.id));
  let n = first;
  while (ids.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** The id splitHits will give the new track: "kick-2", or "kick-3" when taken. */
export function splitTrackId(arr, id) {
  return freeTrackId(arr, id, 2);
}

/** The id splitStemRange will give the baked section: "lead-fx-1", "lead-fx-2"… */
export function fxTrackId(arr, id) {
  return freeTrackId(arr, `${id}-fx`, 1);
}

function cellsOf(hits) {
  const out = new Set();
  for (const h of hits || []) {
    if (Array.isArray(h)) out.add(cellOf(h[0], h[1]));
    else if (h && h.bar != null && h.step != null) out.add(cellOf(h.bar, h.step));
  }
  return out;
}

/** Every sixteenth cell where a sound track has a hit (patterns expanded like the engine). */
export function trackHitCells(t) {
  const out = new Set();
  for (const p of (t && t.parts) || []) {
    const hits = has(p, 'hits') ? p.hits || [] : has(p, 'pattern16') ? partToHits(p).hits : [];
    for (const h of hits) out.add(cellOf(h[0], h[1]));
  }
  return out;
}

/** A copy of track `t` for a new id: every key but id, the sound/stem, the parts and `main`. */
function copyMeta(arr,id,nid) {
  for(const name of ['roccia_sculpt','roccia_rack','roccia_locks','roccia_forme','roccia_vertices']) {
    const map=arr.meta?.[name];
    if(map && Object.hasOwn(map,id)) map[nid]=clone(map[id]);
  }
}

function copyParams(t, nid, srcKey, srcVal) {
  const out = { id: nid };
  if (has(t, 'bus')) out.bus = clone(t.bus);
  out[srcKey] = srcVal;
  for (const [k, v] of Object.entries(t)) {
    if (k === 'id' || k === 'bus' || k === 'sound' || k === 'stem' || k === 'parts' || k === 'main') continue;
    out[k] = clone(v);
  }
  return out;
}

/** A track fed a sidechain: the new track feeds it too, so the mix does not change. */
function shareSidechain(a, id, nid) {
  const list = Array.isArray(a.sidechain) ? a.sidechain : a.sidechain && typeof a.sidechain === 'object' ? [a.sidechain] : [];
  for (const sc of list) {
    if (Array.isArray(sc.from) && sc.from.includes(id) && !sc.from.includes(nid)) sc.from.push(nid);
    else if (sc.from === id) sc.from = [id, nid];
  }
}

function dropFromSidechain(a, nid) {
  const list = Array.isArray(a.sidechain) ? a.sidechain : a.sidechain && typeof a.sidechain === 'object' ? [a.sidechain] : [];
  for (const sc of list) if (Array.isArray(sc.from)) sc.from = sc.from.filter((x) => x !== nid);
}

/**
 * Moves the given hits ([{bar, step}] or [[bar, step]], matched by sixteenth cell like model.js) of sound track `id`
 * into a new track splitTrackId(arr, id), placed right after it. Only the parts holding a moved hit change: a pattern
 * part becomes its equivalent hits part first (same vel, gain_db, note, choke, max_s, align_end) and the moved hits
 * go to a part with the same settings, so every hit sounds exactly as before. No hit matched → unchanged copy.
 * Not imitated: `choke` between the two halves (each track now chokes only itself).
 */
export function splitHits(arr, id, hits) {
  const a = clone(arr);
  const t = trackOf(a, id);
  if (has(t, 'stem')) throw new Error(`"${id}" è una traccia audio (stem), non ha colpi`);
  const want = cellsOf(hits);
  const moved = [];
  const parts = [];
  for (const p of t.parts || []) {
    const hp = has(p, 'hits') ? p : has(p, 'pattern16') ? partToHits(p) : p;
    const src = Array.isArray(hp.hits) ? hp.hits : [];
    const go = src.filter((h) => want.has(cellOf(h[0], h[1])));
    if (!go.length) {
      parts.push(p);
      continue;
    }
    const settings = {};
    for (const [k, v] of Object.entries(hp)) if (k !== 'hits') settings[k] = clone(v);
    const stay = src.filter((h) => !want.has(cellOf(h[0], h[1])));
    if (stay.length) parts.push({ ...settings, hits: clone(stay) });
    moved.push({ ...clone(settings), hits: clone(go) });
  }
  if (!moved.length) return a;
  t.parts = parts;
  const nid = splitTrackId(a, id);
  a.sounds = a.sounds || {};
  const key = uniqueKey(a.sounds, nid);
  a.sounds[key] = clone(a.sounds[t.sound] ?? { file: null });
  const nt = copyParams(t, nid, 'sound', key);
  nt.parts = moved;
  a.tracks.splice(a.tracks.indexOf(t) + 1, 0, nt);
  copyMeta(a,t.id,nid);
  shareSidechain(a, id, nid);
  return a;
}

/**
 * What the SUONO view works on, from a selection (contract §10.4) and the track shown:
 * {mode: 'riga'} the whole line (scope 'riga', no hits, every hit of the track, or a selection of another track);
 * {mode: 'colpi', hits: [[bar, step]], n} some hits of a sound track (by sixteenth cell, only hits that exist);
 * {mode: 'onda', from, to} bars of a stem track (scope 'zona' or any selection with bars, not 'riga').
 */
export function selectionFocus(arr, sel, id) {
  const t = ((arr && arr.tracks) || []).find((x) => x && x.id === id);
  const s = sel || {};
  if (!t || s.scope === 'riga') return { mode: 'riga' };
  const hitsOf = (s.hits || []).filter((h) => h && h.track === id);
  const named = (s.tracks || []).includes(id) || hitsOf.length > 0;
  if (!named) return { mode: 'riga' };
  if (has(t, 'stem')) {
    const b = s.bars;
    if (Array.isArray(b) && b.length === 2 && b[1] > b[0]) return { mode: 'onda', from: b[0], to: b[1] };
    return { mode: 'riga' };
  }
  let hits = hitsOf;
  if (!hits.length && s.scope === 'colpo' && s.cell && s.cell.track === id) hits = [s.cell];
  if (!hits.length) return { mode: 'riga' };
  const all = trackHitCells(t);
  const cells = new Map();
  for (const h of hits) {
    const c = cellOf(h.bar, h.step);
    if (all.has(c)) cells.set(c, [Math.floor(c / 16), c % 16]);
  }
  if (!cells.size || cells.size >= all.size) return { mode: 'riga' };
  const list = [...cells.entries()].sort((x, y) => x[0] - y[0]).map((e) => e[1]);
  return { mode: 'colpi', hits: list, n: list.length };
}

// ---------------------------------------------------------------- stems: where the audio comes from

// Same per-part bound as arrangement.stem_loops. The editor can see a
// legacy or unfinished score before validation, so skip invalid ranges here.
export function stemPeriod(from, to, explicit, fallback) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(from < to)) return 0;
  if (explicit == null && fallback === Infinity) return Infinity; // unknown file length, one placement
  const length = explicit ?? fallback;
  if (!Number.isFinite(length) || !(length > 0) || (to - from) / length > 65536) return 0;
  return from + length > from && to + length > to ? length : 0;
}

/** The engine's placements of a stem track: [{parte, start, end, L}] in bars (end = where that placement stops). */
export function stemPlacements(arr, t, stemS = null) {
  const bar = barSeconds(arr.bpm);
  const out = [];
  (t.parts || []).forEach((p, j) => {
    if (!has(p, 'from') || !has(p, 'to')) return;
    const L = stemPeriod(p.from, p.to, p.length_bars, stemS > 0 ? Math.max(1, pyRound(stemS / bar)) : Infinity);
    if (!L) return;
    for (let b = p.from; b < p.to - 1e-9; b += L) {
      out.push({ parte: j, start: b, end: Math.min(b + L, p.to), L });
      if (!Number.isFinite(L)) break;
    }
  });
  return out;
}

/**
 * Which seconds of the stem file sound in bars [from, to): {inizio_s, fine_s, da, a} when the range sits inside one
 * placement (one loop of one part), else a list of pieces [{da, a, inizio_s, fine_s, parte, loop, inizioLoop}] in time
 * order, one per placement it crosses; null when nothing plays there. Bars where no part plays are left out. When
 * the file is shorter than its loop, fine_s stops at the file's end. `stemS` = the file length in seconds: needed only
 * for parts without `length_bars` (without it such a part counts as one long placement).
 * Not counted: the tail of a file longer than its loop, which rings under the next placement.
 */
export function stemSourceRange(arr, id, from, to, stemS = null) {
  const t = trackOf(arr, id);
  const bar = barSeconds(arr.bpm);
  const pieces = [];
  for (const pl of stemPlacements(arr, t, stemS)) {
    const lo = Math.max(from, pl.start);
    const hi = Math.min(to, pl.end);
    if (!(lo < hi)) continue;
    const skip = t.parts[pl.parte].offset_s || 0;
    const ini = skip + (lo - pl.start) * bar;
    let fin = skip + (hi - pl.start) * bar;
    if (stemS > 0) {
      if (ini >= stemS) continue;
      fin = Math.min(fin, stemS);
    }
    pieces.push({ da: lo, a: hi, inizio_s: r6(ini), fine_s: r6(fin), parte: pl.parte, loop: pl.L, inizioLoop: pl.start });
  }
  pieces.sort((x, y) => x.da - y.da);
  if (!pieces.length) return null;
  if (pieces.length === 1) {
    const p = pieces[0];
    return { inizio_s: p.inizio_s, fine_s: p.fine_s, da: p.da, a: p.a };
  }
  return pieces;
}

/**
 * The rule for baking a section of a stem → {taglio: {inizio_s, fine_s}, da, a, lengthBars, modo}:
 * - 'sezione': the range is inside one placement → cut exactly those seconds; the new track plays them once.
 * - 'loop': the range starts where a loop starts and covers whole loops of one part (the last may be partial) →
 *   bake ONE loop and let the new track repeat it every `loop` bars (8 bars of a 4-bar loop = the loop twice).
 * - 'ridotto': anything else (starts mid-loop and crosses a restart, or spans two parts) → only the FIRST piece is
 *   baked, and the range shrinks to it [da, a); the view says so. One cut of the file cannot hold two pieces.
 * null when nothing plays in [from, to).
 */
export function stemBakePlan(arr, id, from, to, stemS = null) {
  const r = stemSourceRange(arr, id, from, to, stemS);
  if (!r) return null;
  if (!Array.isArray(r)) {
    return { taglio: { inizio_s: r.inizio_s, fine_s: r.fine_s }, da: r.da, a: r.a, lengthBars: r.a - r.da, modo: 'sezione' };
  }
  const p0 = r[0];
  const oneLoop = r.every((p) => p.parte === p0.parte && p.loop === p0.loop && Number.isFinite(p.loop));
  const contiguous = r.every((p, i) => i === 0 || r[i - 1].a === p.da);
  const whole = r.every((p, i) => p.da === p.inizioLoop && (i === r.length - 1 || p.a - p.da === p.loop));
  if (oneLoop && contiguous && whole) {
    const fine = Math.max(...r.map((p) => p.fine_s));
    return { taglio: { inizio_s: p0.inizio_s, fine_s: fine }, da: p0.da, a: r[r.length - 1].a, lengthBars: p0.loop, modo: 'loop' };
  }
  return { taglio: { inizio_s: p0.inizio_s, fine_s: p0.fine_s }, da: p0.da, a: p0.a, lengthBars: p0.a - p0.da, modo: 'ridotto' };
}

// ---------------------------------------------------------------- stems: the split

/** The value of a held/linear automation curve at bar x (before the first point and after the last it is held). */
export function curveAt(points, x, dflt = 0) {
  const pts = (points || []).slice().sort((p, q) => p[0] - q[0]);
  if (!pts.length) return dflt;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return x1 === x0 ? y1 : r6(y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
    }
  }
  return pts[pts.length - 1][1];
}

/** The track's volume automation with [from, to) silenced (−80 dB, 1/100-bar ramps); the rest of the curve kept. */
export function volumeDip(automation, from, to) {
  const list = Array.isArray(automation) ? clone(automation) : [];
  const idx = list.findIndex((x) => x && x.type === 'volume');
  const old = idx >= 0 ? (list[idx].points || []).slice().sort((p, q) => p[0] - q[0]) : [];
  const a0 = r6(Math.max(0, from - DIP_FADE));
  const b0 = r6(Math.max(from, to - DIP_FADE));
  const pts = old.filter((p) => p[0] < a0).map((p) => [p[0], p[1]]);
  if (a0 < from) pts.push([a0, curveAt(old, a0, 0)]);
  pts.push([from, SILENT_DB]);
  if (b0 > from) pts.push([b0, SILENT_DB]);
  pts.push([to, curveAt(old, to, 0)]);
  for (const p of old) if (p[0] > to) pts.push([p[0], p[1]]);
  const entry = { ...(idx >= 0 ? list[idx] : {}), type: 'volume', points: pts };
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  return list;
}

function songBars(a) {
  if (Number.isFinite(a.bars)) return a.bars;
  let hi = 0;
  for (const t of a.tracks || []) {
    for (const p of t.parts || []) {
      if (has(p, 'to')) hi = Math.max(hi, Math.trunc(p.to));
      for (const h of p.hits || []) hi = Math.max(hi, Math.trunc(h[0]) + 1);
    }
  }
  return hi;
}

/** The part of the baked section: once, ringing `coda` bars past `to` (inside the song), or looped every lengthBars. */
export function fxPart(arr, from, to, lengthBars, coda = 0) {
  if (lengthBars > 0 && lengthBars < to - from) return { from, to, length_bars: lengthBars };
  const end = Math.max(to, Math.min(to + Math.max(0, Math.ceil(coda || 0)), songBars(arr)));
  return { from, to: end, length_bars: end - from };
}

/**
 * The stem track `id` stops sounding in bars [from, to) and a new track fxTrackId(arr, id) (same bus and params,
 * right after it) plays `bakedFile` there: once (lengthBars ≥ to − from; with opts.codaBattute it rings that many bars
 * past `to`, for reverb and echo tails) or looped every lengthBars bars.
 * The old track's parts are cut where that is exact: the left side always; the right side when `to` is where a loop
 * of that part restarts (or the part ends by `to`). Otherwise the right side would restart the file from its top, so
 * that part is kept whole and a volume dip (−80 dB) silences [from, to): same timing, nothing restarts.
 * opts.stemS = the stem file length in seconds (for parts without length_bars).
 */
export function splitStemRange(arr, id, from, to, bakedFile, lengthBars = to - from, opts = {}) {
  const a = clone(arr);
  const t = trackOf(a, id);
  if (!has(t, 'stem')) throw new Error(`"${id}" non è una traccia audio (stem)`);
  if (!(to > from)) throw new Error('intervallo di battute vuoto');
  const orig = clone(t);
  const bar = barSeconds(a.bpm);
  const stemS = opts.stemS ?? null;
  let dip = false;
  const parts = [];
  for (const p of t.parts || []) {
    if (!has(p, 'from') || !has(p, 'to') || p.to <= from || p.from >= to) {
      parts.push(p);
      continue;
    }
    const L = p.length_bars || (stemS > 0 ? Math.max(1, pyRound(stemS / bar)) : null);
    const right = p.to > to;
    const k = L ? (to - p.from) / L : NaN;
    const exact = !right || (Number.isFinite(k) && Math.abs(k - Math.round(k)) < 1e-9);
    if (!exact) {
      parts.push(p);
      dip = true;
      continue;
    }
    if (p.from < from) parts.push({ ...clone(p), to: from });
    if (right) parts.push({ ...clone(p), from: to });
  }
  t.parts = parts;
  if (dip) t.automation = volumeDip(t.automation, from, to);
  const nid = fxTrackId(a, id);
  const ft = copyParams(orig, nid, 'stem', bakedFile);
  ft.parts = [fxPart(a, from, to, lengthBars, opts.codaBattute || 0)];
  a.tracks.splice(a.tracks.indexOf(t) + 1, 0, ft);
  copyMeta(a,t.id,nid);
  return a;
}

/** Points the baked-section track at a new file (a second CUOCI with another chain), with its part recomputed. */
export function replaceStemSection(arr, fxId, bakedFile, from, to, lengthBars = to - from, coda = 0) {
  const a = clone(arr);
  const t = trackOf(a, fxId);
  t.stem = bakedFile;
  t.parts = [fxPart(a, from, to, lengthBars, coda)];
  return a;
}

/** Back to before a split: the new track goes (with its own sound entry and its sidechain place), the old one is put
 * back exactly as it was (`primaTrack`, and its sound entry `primaSound` when it had one). */
export function undoSplit(arr, primaTrack, primaSound, newId) {
  const a = clone(arr);
  const gone = (a.tracks || []).find((t) => t && t.id === newId);
  if (gone) {
    a.tracks = a.tracks.filter((t) => t !== gone);
    dropFromSidechain(a, newId);
    for(const key of ['roccia_sculpt','roccia_rack','roccia_locks','roccia_forme','roccia_vertices']) {
      if (a.meta?.[key]) delete a.meta[key][newId];
    }
    if (gone.sound != null && a.sounds && !a.tracks.some((t) => t.sound === gone.sound)) delete a.sounds[gone.sound];
  }
  const i = (a.tracks || []).findIndex((t) => t && t.id === primaTrack.id);
  if (i >= 0) {
    const nowKey = a.tracks[i].sound;
    a.tracks[i] = clone(primaTrack);
    if (primaTrack.sound != null && primaSound) {
      a.sounds = a.sounds || {};
      a.sounds[primaTrack.sound] = clone(primaSound);
    }
    if (nowKey != null && nowKey !== primaTrack.sound && a.sounds && !a.tracks.some((t) => t.sound === nowKey)) {
      delete a.sounds[nowKey];
    }
  }
  return a;
}

export const editSplit = { splitHits, splitStemRange, stemSourceRange, stemBakePlan, replaceStemSection, undoSplit, selectionFocus };
export default editSplit;
