// Roccia MCP: geometry and data shared by the two main views, TELA and RUOTA (piece C).
// Pure functions over a SongModel (contract §7.3) and plain numbers. Nothing here touches window or document, so the
// module imports in node and the tests in tests/studio/js/ cover it. The two small drawing helpers at the end take
// G (glyph.js) as an argument and only run inside a frame.

import { TOKENS } from './store.js';

export const SPB = 16;                    // sixteenths per bar
export const EDGE = { top: 64, bottom: 56, left: 28, right: 28 };   // the HUD edges stay free
export const MAX_PPS = 56;                // px per sixteenth at the deepest zoom
export const LOD_STEP_PX = 7;             // a sixteenth narrower than this: one glyph per beat or per bar
export const LOD_BEAT_PX = 4.5;           // a beat narrower than this: one glyph per bar
export const LOD_CELL = { step: 1, beat: 4, bar: 16 };
export const VEL = { x: 1, o: 0.78, g: 0.45 };

const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const mod = (a, n) => ((a % n) + n) % n;
export const smooth = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };

// ------------------------------------------------------------------ order of the tracks

const BUS_RANKS = [
  [/^(drums?|batteria|percussion[ei]?|perc|ritmo|beat)$/i, 0],
  [/^(bass[oi]?|sub|808|low)$/i, 1],
  [/^(music|musica|synth|keys|chords?|accordi|melod|lead|pad|strumenti|inst)/i, 2],
  [/^(voc|voce|voci|vox|voice|cant)/i, 3],
  [/^(fx|sd|sfx|effetti|sound.?design)$/i, 5],
];

/** Canonical bus order, the same in both views: drums, bass, music, voice, other buses, fx. */
export function busRank(bus) {
  const b = String(bus || '');
  for (const [re, r] of BUS_RANKS) if (re.test(b)) return r;
  return 4;
}

const ROLE_RANKS = [
  [/kick|bassdrum/, 0],
  [/tom|conga|surdo/, 1],
  [/hat|shaker|tamb|cymbal|ride|crash|bell|triangle|splash/, 3],
  [/snare|clap|rim|perc|snap|stick/, 2],
];
const NAME_RANKS = [
  [/kick|cassa|(^|[^a-z])bd([^a-z]|$)|808|(^|[^a-z])sub/, 0],
  [/tom|timbal.?lo|timb.?lo|_lo([^a-z]|$)|conga|surdo|floor/, 1],
  [/hat|shak|tamb|(^|[^a-z])tri([^a-z]|$)|triang|cym|ride|crash|bell|cowbell|tss|ratchet|chime|splash/, 3],
];

const GENERIC_ROLE = /^(perc|percussion[ei]?|fx|other|altro|loop|one.?shot|hit|foley)$/;

/**
 * Register of a drum track, low to high: 0 kick, 1 low toms, 2 snares/claps/mid perc, 3 hats/shakers/metal.
 * A precise role decides; a generic one ("perc") lets the track's name speak first (shaker, timbal_lo, tri…).
 */
export function pitchRank(track, arr) {
  const role = String(track?.role || arr?.sounds?.[track?.soundKey]?.role || '').toLowerCase();
  if (role && !GENERIC_ROLE.test(role)) for (const [re, r] of ROLE_RANKS) if (re.test(role)) return r;
  const name = `${track?.id || ''} ${track?.soundKey || ''}`.toLowerCase();
  for (const [re, r] of NAME_RANKS) if (re.test(name)) return r;
  const ref = String(track?.ref || '').toLowerCase();
  for (const [re, r] of NAME_RANKS) if (re.test(ref)) return r;
  return 2;
}

function busFirst(model) {
  const first = new Map();
  (model.buses || []).forEach((b, i) => first.set(b, i));
  model.tracks.forEach((t, i) => { if (!first.has(t.bus)) first.set(t.bus, 1000 + i); });
  return first;
}

export function printedVoice(track) {
  return !!(track?.kind==='stem' || track?.stem) && /^vocal_(double|fx)$/i.test(track.role);
}

export function isVoice(track) {
  return voiceSlot(track) !== 0;
}

// Keep the recorder's historical ids. Explicit roles override the name.
// Accept either a SongModel track or its source arrangement record.
export function voiceSlot(track) {
  if (!track || !(track.kind==='stem' || track.stem)) return 0;
  // A parallel print can share the FX bus with instruments. Group it for
  // editing without re-routing audio or adding a second playback source.
  if (printedVoice(track)) return 2;
  if (!/^(voce|voice|vocals?)$/i.test(track.bus)) return 0;
  const backing=/(?:^|[^a-z])(?:double[sd]?|doppi[aeo]?|ad[ _-]?libs?|back(?:ing)?|bgv|harmon(?:y|ies)|armoni[ae]|cori)(?:$|[^a-z])/i;
  if (backing.test(track.role)) return 2;
  if (/^(lead|main|principal[e]?)(?:$|[^a-z])/i.test(track.role)) return 1;
  return /^voce-2(?:$|[-_])/i.test(track.id) || backing.test(track.id) ? 2 : 1;
}

export function voiceGroups(model) {
  const groups=[[],[]];
  for (const track of model?.tracks || []) {
    const slot=voiceSlot(track);
    if (slot) groups[slot-1].push(track);
  }
  return groups;
}

/** Track indices for the TELA rows: grouped by bus (canonical order), arrangement order inside a bus. */
export function telaOrder(model) {
  const first = busFirst(model);
  return model.tracks.map((t, i) => i).sort((a, b) => {
    const ta = model.tracks[a], tb = model.tracks[b];
    return (busRank(ta.bus) - busRank(tb.bus)) || (first.get(ta.bus) - first.get(tb.bus)) || (a - b);
  });
}

/** Track indices for the RUOTA rings, centre out: drums low → high (kick at the centre), bass, music, voice, fx. */
export function ringOrder(model) {
  const first = busFirst(model);
  const pr = model.tracks.map((t) => (busRank(t.bus) === 0 ? pitchRank(t, model.arr) : 0));
  return model.tracks.map((t, i) => i).sort((a, b) => {
    const ta = model.tracks[a], tb = model.tracks[b];
    return (busRank(ta.bus) - busRank(tb.bus)) || (first.get(ta.bus) - first.get(tb.bus)) || (pr[a] - pr[b]) || (a - b);
  });
}

// ------------------------------------------------------------------ the grid of a model (cached on the model)

const GRIDS = new WeakMap();

/** Absolute sixteenth of an event (float). */
export function stepOf(e, model) {
  if (Number.isFinite(e.bar) && Number.isFinite(e.step)) return e.bar * SPB + e.step;
  if (Number.isFinite(e.t) && model?.stepS > 0) return e.t / model.stepS;
  return NaN;
}

/** Loudness of a stem sixteenth (0..1) → a velocity for the sign. */
export function envVel(e) {
  return e >= 0.6 ? 1 : e >= 0.3 ? 0.7 : e >= 0.05 ? 0.4 : 0;
}

function trackGrid(t, ti, n, model) {
  const vel = new Float32Array(n);
  const offsets = t.kind === 'sound' ? new Float32Array(n) : null;
  const cnt = new Uint8Array(n);
  let hits = 0;
  let src = 'events';
  let alpha = 1;
  if (t.kind === 'stem') {
    src = 'active';
    alpha = 0.5;
    const act = t.active || [];
    for (let b = 0; b * SPB < n; b++) {
      if (!act[b]) continue;
      for (let q = 0; q < 4; q++) { const i = b * SPB + q * 4; vel[i] = 0.7; cnt[i] = 1; }
    }
  } else {
    for (const e of t.events || []) {
      const v = Number(e.vel);
      if (!(v > 0)) continue;
      const i = Math.round(stepOf(e, model));
      if (!(i >= 0 && i < n)) continue;
      if (v > vel[i]) {
        vel[i] = v;
        if (offsets) offsets[i] = stepOf(e,model)-i;
      }
      if (cnt[i] < 255) cnt[i]++;
      hits++;
    }
  }
  return { id: t.id, ti, kind: t.kind, vel, offsets, cnt, hits, src, alpha, agg: {} };
}

/**
 * Per-model step grid: for every track a Float32Array(bars*16) of the strongest velocity on each sixteenth (sound
 * tracks: events rounded to the nearest sixteenth; stems: the audio envelope when known, else '•' on the beats of the
 * active bars) and the hit counts. Built once per SongModel object.
 */
export function songGrid(model) {
  if (!model || !Array.isArray(model.tracks)) return null;
  let g = GRIDS.get(model);
  if (g) return g;
  const bars = Math.max(1, Math.ceil(Number(model.bars) || 1));
  const n = bars * SPB;
  const tracks = model.tracks.map((t, ti) => trackGrid(t, ti, n, model));
  const barHits = new Float32Array(bars);
  const barStems = new Float32Array(bars);
  let totalHits = 0;
  let stems = 0;
  const envPending = new Set();
  tracks.forEach((tg, ti) => {
    if (tg.kind === 'stem') {
      stems++;
      envPending.add(tg.id);
      const act = model.tracks[ti].active || [];
      for (let b = 0; b < bars; b++) if (act[b]) barStems[b] += 1;
    } else {
      totalHits += tg.hits;
      for (let i = 0; i < n; i++) if (tg.cnt[i]) barHits[(i / SPB) | 0] += tg.cnt[i];
    }
  });
  g = { bars, n, tracks, totalHits, stems, barHits, barStems, envPending, envChecked: -1e9, activity: null };
  GRIDS.set(model, g);
  return g;
}

/** Replace a stem's fallback with its loudness envelope (Float32Array, one value 0..1 per sixteenth). */
export function applyEnvelope(tg, env) {
  const n = tg.vel.length;
  tg.vel.fill(0);
  tg.cnt.fill(0);
  const m = Math.min(n, env.length);
  for (let i = 0; i < m; i++) {
    const v = envVel(env[i]);
    if (v > 0) { tg.vel[i] = v; tg.cnt[i] = 1; }
  }
  tg.src = 'env';
  tg.alpha = 0.85;
  tg.agg = {};
}

/** Ask audio for the envelopes still missing (at most every 400 ms). Returns true if something changed. */
export function refreshEnvelopes(grid, audio, nowMs) {
  if (!grid || !grid.envPending.size || !audio || typeof audio.envelope !== 'function') return false;
  if (nowMs - grid.envChecked < 400) return false;
  grid.envChecked = nowMs;
  let changed = false;
  for (const tg of grid.tracks) {
    if (!grid.envPending.has(tg.id)) continue;
    let env = null;
    try { env = audio.envelope(tg.id); } catch { env = null; }
    if (env && env.length) {
      applyEnvelope(tg, env);
      grid.envPending.delete(tg.id);
      changed = true;
    }
  }
  return changed;
}

/** One cell per `cs` sixteenths: strongest velocity and hit count (cached on the track grid). */
export function aggregate(tg, cs) {
  if (cs <= 1) return tg;
  let a = tg.agg[cs];
  if (a) return a;
  const n = tg.vel.length;
  const nc = Math.ceil(n / cs);
  const vel = new Float32Array(nc);
  const cnt = new Uint16Array(nc);
  for (let i = 0; i < n; i++) {
    const c = (i / cs) | 0;
    if (tg.vel[i] > vel[c]) vel[c] = tg.vel[i];
    cnt[c] += tg.cnt[i];
  }
  a = { vel, cnt };
  tg.agg[cs] = a;
  return a;
}

/** Alpha of an aggregated cell from its hit count: a lone hit is quieter than a busy cell. */
export function countAlpha(n, cs) {
  if (cs <= 1) return 1;
  return 0.42 + 0.58 * Math.min(1, n / (cs / 2));
}

/** Activity per bar, 0..1 (hits plus a weight for the stems playing), for the outer ring of the RUOTA. */
export function barActivity(grid) {
  if (grid.activity) return grid.activity;
  const a = new Float32Array(grid.bars);
  let max = 0;
  for (let b = 0; b < grid.bars; b++) { a[b] = grid.barHits[b] + 3 * grid.barStems[b]; if (a[b] > max) max = a[b]; }
  if (max > 0) for (let b = 0; b < grid.bars; b++) a[b] /= max;
  grid.activity = a;
  return a;
}

// ------------------------------------------------------------------ proposals (state.diff)

const DIFFS = new WeakMap();

/**
 * Map id → {added: Uint8Array(n), removed: Float32Array(n), isNew} from diffModels(base, next). Cached on the diff.
 * Sound tracks: hits. Stem tracks (diffModels lists the bars that started/stopped sounding, at step 0): an added bar
 * marks its 16 sixteenths, a removed bar its 4 beats. `model` tells the two apart.
 */
export function diffGrid(diff, n, model = null) {
  if (!diff || !diff.tracks) return null;
  let c = DIFFS.get(diff);
  if (c && c.n === n) return c.map;
  const map = new Map();
  for (const [id, d] of Object.entries(diff.tracks)) {
    if (!d) continue;
    const added = new Uint8Array(n);
    const removed = new Float32Array(n);
    const stem = model?.byId?.get?.(id)?.kind === 'stem';
    let any = false;
    for (const h of d.added || []) {
      const i = Math.round(stepOf(h, null));
      if (!(i >= 0 && i < n)) continue;
      any = true;
      if (stem) added.fill(1, i, Math.min(n, i + SPB));
      else added[i] = 1;
    }
    for (const h of d.removed || []) {
      const i = Math.round(stepOf(h, null));
      if (!(i >= 0 && i < n)) continue;
      any = true;
      if (stem) for (let q = 0; q < SPB && i + q < n; q += 4) removed[i + q] = 0.7;
      else removed[i] = Math.max(removed[i], Number(h.vel) || 0.5);
    }
    map.set(id, { added, removed, isNew: !!d.isNew, any, agg: {} });
  }
  DIFFS.set(diff, { n, map });
  return map;
}

export function diffAgg(dg, cs) {
  if (cs <= 1) return dg;
  let a = dg.agg[cs];
  if (a) return a;
  const nc = Math.ceil(dg.added.length / cs);
  const added = new Uint8Array(nc);
  const removed = new Float32Array(nc);
  for (let i = 0; i < dg.added.length; i++) {
    const c = (i / cs) | 0;
    if (dg.added[i]) added[c] = 1;
    if (dg.removed[i] > removed[c]) removed[c] = dg.removed[i];
  }
  a = { added, removed };
  dg.agg[cs] = a;
  return a;
}

// ------------------------------------------------------------------ sections and words

export function sectionAt(model, bar) {
  for (const s of model?.sections || []) if (bar >= s.from && bar < s.to) return s;
  return null;
}

/** "BATTUTE 16–20 · HOOK1" (bars as in the arrangement: from 0, end exclusive). */
export function windowLabel(model, win, bar = win.from) {
  const sec = sectionAt(model, bar);
  const bars = win.len === 1 ? `BATTUTA ${win.from}` : `BATTUTE ${win.from}–${win.from + win.len}`;
  return sec ? `${bars} · ${String(sec.title || sec.name).toUpperCase()}` : bars;
}

/** The short name of a track's sound: last part of the ref or stem path, no extension. */
export function soundLabel(track) {
  let s = String(track?.ref || track?.stem || track?.soundKey || '');
  s = s.replace(/^(pack|starter|user):/, '');
  s = s.split('/').pop() || '';
  s = s.replace(/\.(wav|mp3|flac|ogg|aif+|m4a)$/i, '');
  return s.length > 34 ? s.slice(0, 33) + '…' : s;
}

/** "N sedicesimi" with the singular. */
export function sixteenths(n) {
  return `${n} ${Math.abs(n) === 1 ? 'sedicesimo' : 'sedicesimi'}`;
}

/** Next velocity of the x → o → g → x cycle, and its Italian label. */
export function nextVel(v) {
  if (v >= 0.9) return { vel: VEL.o, label: 'colpo normale' };
  if (v >= 0.6) return { vel: VEL.g, label: 'colpo leggero' };
  return { vel: VEL.x, label: 'colpo accentato' };
}

// ------------------------------------------------------------------ TELA: layout, camera, level of detail, hit test

/**
 * Rows and columns of the TELA for a model and a canvas size. Rows = tracks grouped by bus with a gap between buses,
 * centred vertically when they need less than the height. `order` = telaOrder(model). `right`: px kept free on the
 * right (the dock in #pannello while something is selected).
 */
export function telaLayout(model, W, H, order = telaOrder(model), { right = 0, recording = false, voiceDrafts = [], topInset = 0 } = {}) {
  const top = EDGE.top + 30 + topInset;                    // band for bar numbers and loop brackets
  // Recording replaces its draft in place. The controls share the existing footer.
  const slots = voiceDrafts.map(d => d.slot).sort((a, b) => a - b);
  const liveIndex = recording ? slots.indexOf(recording.slot) : -1;
  const voices = order.filter(ti => isVoice(model.tracks[ti]));
  const groups = [1,2].map(slot=>({slot, indices:voices.filter(ti=>voiceSlot(model.tracks[ti])===slot)}))
    .filter(group=>group.indices.length);
  // In landscape the knobs share the Play row (see manopole.css).
  const shortFooter = W >= 540 && H <= 450;
  const bottom = H - EDGE.bottom - 10 - (voices.length && W <= 1050 ? (shortFooter ? 18 : 54) : 0);
  const lanes = groups.length + slots.length + (recording && liveIndex < 0 ? 1 : 0);
  const laneH = lanes ? Math.min(104, Math.max(0, bottom - top) * (voices.length === order.length ? 0.8 : 0.47) / lanes) : 0;
  const laneTop = bottom - laneH * lanes;
  order = order.filter(ti => !isVoice(model.tracks[ti]));
  // Reserve a separate strip between the longest row label and the first note.
  // Short voice lanes have no room above the take picker for their Solo
  // handle. Reserve it beside the controls, keeping the time axis aligned.
  const sideGrip = voices.length > 0 && laneH < 80;
  const inlineTake = sideGrip && laneH < 54 && W >= 480;
  const gridL = sideGrip ? (inlineTake ? 212 : 144) : clamp(W * 0.1, 102, 124);
  const gridR = Math.max(gridL + 40, W - 40 - right);
  const gridW = gridR - gridL;
  const GAP = 0.9;                              // gap between buses, in rows
  let nBus = 0;
  let prev = null;
  for (const ti of order) { const b = model.tracks[ti].bus; if (b !== prev) { nBus++; prev = b; } }
  const units = order.length + GAP * Math.max(0, nBus - 1);
  const avail = Math.max(20, laneTop - top - (sideGrip ? 30 : lanes ? 16 : 0));
  // In the overview every line must stay above the transport. Very dense
  // projects can still be selected by name in Righe.
  const rowH = units > 0 ? clamp(avail / units, lanes || topInset ? 0 : 4, 26) : 26;
  const used = rowH * units;
  const gridT = top + Math.max(0, (avail - used) / 2);
  const rows = [];
  const buses = [];
  let y = gridT;
  prev = undefined;
  for (const ti of order) {
    const t = model.tracks[ti];
    const first = t.bus !== prev;
    if (first && prev !== undefined) y += GAP * rowH;
    if (first) buses.push({ bus: t.bus, y: y + rowH / 2, rows: [] });
    const row = { ti, id: t.id, bus: t.bus, y: y + rowH / 2, h: rowH, first };
    rows.push(row);
    buses[buses.length - 1].rows.push(rows.length - 1);
    y += rowH;
    prev = t.bus;
  }
  const bars = Math.max(1, Math.ceil(Number(model.bars) || 1));
  // Keep the live lane out of hit testing until it becomes a track.
  // The second take may be recorded first. Keep its Y position across save and reload.
  const draftAbove = groups[0]?.slot===2 && slots[0]===1;
  groups.forEach(({slot,indices}, i) => {
    const top=laneTop+(i+(draftAbove ? 1 : 0))*laneH;
    // A single lane for each role. Thin individual waveforms retain exact
    // IDs, so positioning one performance never moves a different file.
    const members=indices.map((ti,k)=>({
      ti, id:model.tracks[ti].id, slot, y:top+(k+.5)*laneH/indices.length, h:laneH/indices.length,
    }));
    const first=members[0];
    rows.push({ti:first.ti,id:first.id,bus:model.tracks[first.ti].bus,slot,members,
      y:top+laneH*.5,h:laneH,voice:true});
  });
  const drafts = slots.map((slot, i) => ({
    slot, x: gridL, y: laneTop + ((draftAbove ? 0 : groups.length) + i + 0.5) * laneH, h: laneH,
  }));
  const live = recording ? drafts[liveIndex] ?? { slot:recording.slot,y: bottom - laneH / 2, h: laneH } : null;
  const rowOfTi = new Int32Array(model.tracks.length).fill(-1);
  rows.forEach((r, i) => {
    if (r.members) for (const member of r.members) rowOfTi[member.ti]=i;
    else rowOfTi[r.ti]=i;
  });
  return { W, H, sideGrip, inlineTake, laneTop, gridL, gridR, gridW, gridT, gridB: gridT + used, top, bottom, rowH, rows, drafts, live, buses, rowOfTi, total: bars * SPB, bars };
}

export function fitCam(total) {
  return { s0: 0, span: total };
}

/** Keep the camera inside the piece and between the whole piece and MAX_PPS. */
export function clampCam(cam, total, gridW) {
  const minSpan = Math.min(total, Math.max(1, gridW / MAX_PPS));
  const span = clamp(cam.span, minSpan, total);
  const s0 = clamp(cam.s0, 0, Math.max(0, total - span));
  return { s0, span };
}

export const ppsOf = (L, cam) => L.gridW / cam.span;
export const stepToX = (L, cam, s) => L.gridL + (s - cam.s0) * L.gridW / cam.span;
export const xToStep = (L, cam, x) => cam.s0 + (x - L.gridL) * cam.span / L.gridW;

/** Zoom by `factor` (>1 = closer) keeping the sixteenth under anchorX in place. */
export function zoomCam(cam, factor, anchorX, L) {
  const a = xToStep(L, cam, anchorX);
  const span = cam.span / factor;
  const s0 = a - (anchorX - L.gridL) * span / L.gridW;
  return clampCam({ s0, span }, L.total, L.gridW);
}

export function panCam(cam, dxPx, L) {
  return clampCam({ s0: cam.s0 + dxPx * cam.span / L.gridW, span: cam.span }, L.total, L.gridW);
}

/** Camera showing bars [from, to) with a little air on both sides. */
export function camForBars(from, to, L) {
  const a = from * SPB;
  const b = Math.max(a + 1, to * SPB);
  const pad = (b - a) * 0.04;
  return clampCam({ s0: a - pad, span: b - a + 2 * pad }, L.total, L.gridW);
}

/** Level of detail for a width of one sixteenth in px. */
export function chooseLod(pps) {
  if (pps >= LOD_STEP_PX) return 'step';
  if (pps * 4 >= LOD_BEAT_PX) return 'beat';
  return 'bar';
}

/**
 * The layers to draw: one, or two cross-fading near a threshold so the zoom into the sixteenths is smooth.
 * [{cs: cell size in sixteenths, a: alpha}], finest last.
 */
export function lodLayers(pps) {
  const out = [];
  const fStep = smooth((pps - (LOD_STEP_PX - 1.2)) / 2.4);      // 5.8 → 8.2 px
  const fBeat = smooth((pps * 4 - (LOD_BEAT_PX - 0.7)) / 1.4);  // beat 3.8 → 5.2 px
  if (fStep >= 1) return [{ cs: 1, a: 1 }];
  const coarse = fBeat >= 1 ? [{ cs: 4, a: 1 }] : fBeat <= 0 ? [{ cs: 16, a: 1 }] : [{ cs: 16, a: 1 - fBeat }, { cs: 4, a: fBeat }];
  for (const l of coarse) out.push({ cs: l.cs, a: l.a * (1 - fStep) });
  if (fStep > 0) out.push({ cs: 1, a: fStep });
  // A layer under 5 % is invisible but costs a full pass: drop it and give its share to the others.
  const kept = out.filter((l) => l.a >= 0.05);
  const sum = kept.reduce((a, l) => a + l.a, 0);
  return kept.map((l) => ({ cs: l.cs, a: l.a / sum }));
}

/** Glyph size for a row height and a cell width. */
export function glyphSize(rowH, cellW) {
  return clamp(Math.min(rowH * 1.15, cellW * 1.5), 5, 20);
}

/** The row under y (binary search on the row centres), or -1. */
export function rowAt(L, y) {
  const rows = L.rows;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = rows[mid];
    if (y < r.y - r.h / 2) hi = mid - 1;
    else if (y >= r.y + r.h / 2) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Drafts use the same timeline as notes but never enter a track selection. */
export function voiceDraftAt(L, cam, x, y) {
  if (L.live || x < L.gridL || x > L.gridR) return null;
  const row = L.drafts.find(r => y >= r.y - r.h / 2 && y < r.y + r.h / 2);
  if (!row) return null;
  const bar = clamp(Math.floor(xToStep(L, cam, x) / SPB + 1e-9), 0, L.bars - 1);
  return { slot: row.slot, bar };
}

/** What is under (x, y): {row, ti, id, abs, bar, step, stepF} or null. */
export function hitTestTela(L, cam, x, y) {
  if (x < L.gridL - 2 || x > L.gridR + 2) return null;
  const row = rowAt(L, y);
  if (row < 0) return null;
  const stepF = xToStep(L, cam, x);
  const abs = clamp(Math.floor(stepF), 0, L.total - 1);
  const lane = L.rows[row];
  const r = lane.members?.find(m => y < m.y + m.h/2) || lane;
  return { row, ti: r.ti, id: r.id, abs, bar: Math.floor(abs / SPB), step: abs % SPB, stepF };
}

/** Grab an actual onset, never an empty step or a stem's sampled envelope.
 * A coarse dot may stand for several attacks. Pick the one nearest the press,
 * keeping the original fractional time even for thirds rounded in e.step. */
export function grabOnset(L, cam, model, h, cs, x, y) {
  const track = h && model.tracks[h.ti];
  if (track?.kind !== 'sound') return null;
  const start = Math.floor(h.abs / cs) * cs;
  const shift = cs === 1 ? songGrid(model).tracks[h.ti].offsets?.[start] || 0 : 0;
  const center = stepToX(L, cam, start + cs / 2 + shift);
  const radius = Math.max(5, glyphSize(L.rowH, ppsOf(L, cam) * cs) * .5);
  if (Math.hypot(center - x, L.rows[h.row].y - y) > radius) return null;
  let best = null, distance = Infinity;
  for (const e of track.events || []) {
    const cell = Math.round(stepOf(e, model));
    if (!(e.vel > 0) || cell < start || cell >= start + cs || cell >= L.total) continue;
    const from = Number.isFinite(e.t) && model.stepS > 0 ? e.t / model.stepS : stepOf(e, model);
    const d = Math.abs(from + .5 - h.stepF);
    if (d < distance) {
      best = { from, vel: e.vel };
      distance = d;
    }
  }
  return best;
}

/** Like hitTestTela, but a point outside the grid snaps to the nearest row and column (for drags). */
export function hitTestTelaClamped(L, cam, x, y) {
  if (!L.rows.length) return null;
  const cx = clamp(x, L.gridL, L.gridR - 0.001);
  let row = rowAt(L, y);
  if (row < 0) {
    let bd = Infinity;
    L.rows.forEach((r, i) => { const d = Math.abs(r.y - y); if (d < bd) { bd = d; row = i; } });
  }
  return hitTestTela(L, cam, cx, L.rows[row].y);
}

/**
 * Selection of a drag between two hit tests: the tracks between the rows and the bars between the columns, scope
 * 'zona', with every hit inside listed (contract §10.4).
 */
export function dragSelection(L, a, b, grid, model) {
  const r0 = Math.min(a.row, b.row);
  const r1 = Math.max(a.row, b.row);
  const tracks = L.rows.slice(r0, r1 + 1).flatMap(r => r.members?.map(m=>m.id) || [r.id]);
  const bars = [Math.min(a.bar, b.bar), Math.max(a.bar, b.bar) + 1];
  return selZone(grid, model, tracks, bars);
}

/** The row whose gutter (the margin left of the first bar) is under (x, y), or -1. */
export function gutterRowAt(L, x, y) {
  if (x < 4 || x >= L.gridL - 2) return -1;
  return rowAt(L, y);
}

/** The bar under x when (x, y) is in the band above the grid (bar numbers, loop brackets), else -1. */
export function bandBarAt(L, cam, x, y) {
  if (y < L.gridT - 30 || y >= L.gridT - 1 || x < L.gridL || x > L.gridR) return -1;
  return clamp(Math.floor(xToStep(L, cam, x) / SPB), 0, L.bars - 1);
}

// ------------------------------------------------------------------ selection (contract §10.4)

export const PANEL_INSET = 300 + 28;   // #pannello (the dock) and its margin, on the right while something is selected

// A gutter solo keeps the whole timeline. A normal selection only takes
// space when its editor is actually present (headless views have no panel).
export function dockInset(st, panel) {
  if (st.quickSolo || st.voiceRec || !st.selection?.scope) return 0;
  if (st.selection.tracks?.length && st.selection.tracks.every(id => {
    const t = st.model?.byId?.get(id);
    return t && isVoice(t);
  })) return 0;
  if (panel && !panel.classList?.contains('con-dock')) return 0;
  return PANEL_INSET;
}

export function emptySelection() {
  return { tracks: [], bars: null, cell: null, hits: null, scope: null };
}

export function hasSelection(sel) {
  return !!sel && (!!sel.scope || (Array.isArray(sel.tracks) && sel.tracks.length > 0) || !!sel.bars || !!sel.cell
    || (Array.isArray(sel.hits) && sel.hits.length > 0));
}

const hitKey = (h) => `${h.track}|${Math.round(h.bar * SPB + h.step)}`;

/** One or more hits: scope 'colpo' (one) or 'colpi' (several). Duplicates dropped; cell = the last one. */
export function selHits(hits) {
  const seen = new Set();
  const list = [];
  for (const h of hits || []) {
    const k = hitKey(h);
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({ track: h.track, bar: h.bar, step: h.step });
  }
  if (!list.length) return emptySelection();
  const tracks = [...new Set(list.map((h) => h.track))];
  return { tracks, bars: null, cell: { ...list[list.length - 1] }, hits: list, scope: list.length === 1 ? 'colpo' : 'colpi' };
}

/** Shift+click: add the hits to the selected hits, or take them out when they were all selected already. */
export function selToggleHits(sel, hits) {
  const base = sel && (sel.scope === 'colpo' || sel.scope === 'colpi') && Array.isArray(sel.hits) ? sel.hits : [];
  const have = new Set(base.map(hitKey));
  if (hits.length && hits.every((h) => have.has(hitKey(h)))) {
    const drop = new Set(hits.map(hitKey));
    return selHits(base.filter((h) => !drop.has(hitKey(h))));
  }
  return selHits([...base, ...hits]);
}

/** Whole lines: scope 'riga', hits null. */
export function selRows(ids) {
  const tracks = [...new Set(ids || [])];
  return tracks.length ? { tracks, bars: null, cell: null, hits: null, scope: 'riga' } : emptySelection();
}

/** Shift on a line: add it to the selected lines, or take it out. */
export function selToggleRow(sel, id) {
  const base = sel && sel.scope === 'riga' && Array.isArray(sel.tracks) ? sel.tracks : [];
  return selRows(base.includes(id) ? base.filter((t) => t !== id) : [...base, id]);
}

/** Every hit of the sound tracks `ids` in bars [from, to), by track then time. */
export function hitsInZone(grid, model, ids, bars) {
  const out = [];
  if (!grid || !model) return out;
  const s0 = Math.max(0, bars[0] * SPB);
  const s1 = Math.min(grid.n, bars[1] * SPB);
  const want = new Set(ids);
  model.tracks.forEach((t, ti) => {
    if (!want.has(t.id) || t.kind !== 'sound') return;
    const v = grid.tracks[ti].vel;
    for (let i = s0; i < s1; i++) if (v[i] > 0) out.push({ track: t.id, bar: Math.floor(i / SPB), step: i % SPB });
  });
  return out;
}

/** A zone of bars × tracks: scope 'zona', hits = every hit inside. */
export function selZone(grid, model, ids, bars) {
  return { tracks: [...ids], bars: [bars[0], bars[1]], cell: null, hits: hitsInZone(grid, model, ids, bars), scope: 'zona' };
}

/** The hits of one drawn cell (cs sixteenths, index c) of track ti. */
export function hitsInCell(grid, model, ti, c, cs) {
  const out = [];
  const t = model.tracks[ti];
  if (!t || t.kind !== 'sound') return out;
  const v = grid.tracks[ti].vel;
  for (let i = c * cs; i < Math.min(grid.n, (c + 1) * cs); i++) if (v[i] > 0) out.push({ track: t.id, bar: Math.floor(i / SPB), step: i % SPB });
  return out;
}

const SEL_CELLS = new WeakMap();

/** track id → Set of the cells (cs sixteenths each) holding selected hits; null when the selection has no hits. */
export function selCells(sel, cs = 1) {
  if (!sel || !Array.isArray(sel.hits) || !sel.hits.length) return null;
  let c = SEL_CELLS.get(sel);
  if (!c) { c = {}; SEL_CELLS.set(sel, c); }
  if (c[cs]) return c[cs];
  const m = new Map();
  for (const h of sel.hits) {
    const i = Math.floor(Math.round(h.bar * SPB + h.step) / cs);
    let set = m.get(h.track);
    if (!set) { set = new Set(); m.set(h.track, set); }
    set.add(i);
  }
  c[cs] = m;
  return m;
}

/** Bars to zoom to for a selection (F): the zone, the span of the hits, or where the selected lines play. */
export function selBarsSpan(sel, model) {
  if (!sel) return null;
  if (Array.isArray(sel.bars) && sel.bars[1] > sel.bars[0]) return [sel.bars[0], sel.bars[1]];
  if (Array.isArray(sel.hits) && sel.hits.length) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const h of sel.hits) { lo = Math.min(lo, h.bar); hi = Math.max(hi, h.bar); }
    return [lo, hi + 1];
  }
  if (Array.isArray(sel.tracks) && sel.tracks.length && model) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const id of sel.tracks) {
      const t = model.byId?.get?.(id);
      const a = t && t.active;
      if (!a) continue;
      for (let b = 0; b < a.length; b++) if (a[b]) { lo = Math.min(lo, b); hi = Math.max(hi, b); }
    }
    if (hi >= lo) return [lo, hi + 1];
  }
  return null;
}

/** Contiguous runs of selected rows: [[firstRow, lastRow], …]. Empty `ids` = all rows. */
export function rowRuns(L, ids) {
  const all = !ids || !ids.length;
  const set = new Set(ids || []);
  const runs = [];
  let start = -1;
  L.rows.forEach((r, i) => {
    const on = all || set.has(r.id);
    if (on && start < 0) start = i;
    if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; }
  });
  if (start >= 0) runs.push([start, L.rows.length - 1]);
  return runs;
}

// ------------------------------------------------------------------ RUOTA: window, rings, angles

export const RUOTA_LENS = [1, 2, 4];

export function snapLen(n) {
  const v = Math.floor(Number(n) || 0);
  return v >= 4 ? 4 : v >= 2 ? 2 : 1;
}

export function clampWindow(win, bars) {
  const len = snapLen(win.len);
  const from = clamp(Math.floor(Number(win.from) || 0), 0, Math.max(0, bars - len));
  return { from, len };
}

/** The next length of the cycle 1 → 2 → 4 (dir > 0) or 4 → 2 → 1 (dir < 0). */
export function stepLen(len, dir) {
  const i = RUOTA_LENS.indexOf(snapLen(len));
  return RUOTA_LENS[clamp(i + (dir > 0 ? 1 : -1), 0, RUOTA_LENS.length - 1)];
}

/**
 * The loop window of the RUOTA: state.loop if set; else the selected bars; else the `len` bars around the playhead;
 * with no playhead, the busiest block of `len` bars (sound-track hits).
 */
export function chooseWindow(model, { loop = null, selBars = null, playBar = null, len = 4 } = {}, grid = songGrid(model)) {
  const bars = grid ? grid.bars : Math.max(1, Math.ceil(model?.bars || 1));
  const ok = (r) => Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0];
  if (ok(loop)) return clampWindow({ from: loop[0], len: snapLen(loop[1] - loop[0]) }, bars);
  if (ok(selBars)) return clampWindow({ from: selBars[0], len: snapLen(selBars[1] - selBars[0]) }, bars);
  const L = snapLen(len);
  if (Number.isFinite(playBar) && playBar >= 0) return clampWindow({ from: Math.floor(playBar / L) * L, len: L }, bars);
  let best = 0;
  let bestScore = -1;
  for (let from = 0; from < bars; from += L) {
    let s = 0;
    for (let b = from; b < Math.min(bars, from + L); b++) s += grid ? grid.barHits[b] : 0;
    if (s > bestScore) { bestScore = s; best = from; }
  }
  return clampWindow({ from: best, len: L }, bars);
}

/** Activity can change every beat. Ring membership depends only on the arrangement. */
export function ringGroups(model) {
  const all = ringOrder(model);
  const families = ['RITMO', 'BASSI', 'MELODIE', 'VOCI', 'ALTRO', 'EFFETTI']
    .map(name => ({ name, rings: [] }));
  for (const ti of all) families[busRank(model.tracks[ti].bus)].rings.push(ti);
  return [{ name: 'TUTTE', rings: all }, ...families.filter(group => group.rings.length)];
}

/**
 * Circle geometry: centre, outer ring R (the whole piece), track ring radii from the centre out. The circle fills the
 * height between the edges (room for the section names outside R) and the width left of `right`.
 */
export function ruotaGeom(W, H, nRings, right = 0) {
  const top = EDGE.top;
  const bottom = H - EDGE.bottom;
  const room = Math.max(160, W - right);           // the dock keeps `right` px on the right while something is selected
  const cx = room / 2;
  const cy = (top + bottom) / 2;
  const R = Math.max(60, Math.min((bottom - top) / 2 - 36, room / 2 - 60));
  // Reserve more radial room for the tracks when all instruments are shown.
  // Leave the transport rim separate from the last track, even on a phone.
  const dense = nRings > 16;
  const r0 = R * (dense ? 0.22 : nRings > 9 ? 0.27 : 0.32);
  const r1 = dense ? Math.min(R * 0.84, R - 22) : R * 0.8;
  let gap;
  let radii;
  if (nRings <= 1) {
    gap = R * 0.16;
    radii = nRings === 1 ? [R * 0.5] : [];
  } else {
    gap = Math.min((r1 - r0) / (nRings - 1), R * 0.12);
    const span = gap * (nRings - 1);
    const start = r0 + Math.max(0, (r1 - r0 - span) / 2);
    radii = Array.from({ length: nRings }, (_, k) => start + k * gap);
  }
  const rInner = radii.length ? radii[0] : R * 0.3;
  const rMarks = (radii.length ? radii[radii.length - 1] : R * 0.6) + Math.max(10, gap * 0.85);
  return { cx, cy, R, r0, r1, gap, radii, rInner, rMarks };
}

/** Angle of sixteenth i of N when the disc is turned by `phase` sixteenths (12 o'clock = phase; clockwise = later). */
export function stepAngle(i, N, phase = 0) {
  return -Math.PI / 2 + TAU * (i - phase) / N;
}

/** Inverse of stepAngle: the (fractional) sixteenth at angle theta, in [0, N). */
export function angleToStep(theta, N, phase = 0) {
  return mod((theta + Math.PI / 2) / TAU * N + phase, N);
}

/** The sixteenth whose dot is nearest to angle theta. */
export function nearestStep(theta, N, phase = 0) {
  return mod(Math.round(angleToStep(theta, N, phase)), N);
}

/** Outer ring: angle of a (fractional) bar, bar 0 at 12 o'clock, clockwise. */
export function barAngle(bar, bars) {
  return -Math.PI / 2 + TAU * bar / bars;
}

export function angleToBar(theta, bars) {
  return clamp(Math.floor(mod((theta + Math.PI / 2) / TAU, 1) * bars), 0, bars - 1);
}

/** Smallest signed difference a1 − a0, in (−π, π]. */
export function angleDelta(a1, a0) {
  let d = mod(a1 - a0, TAU);
  if (d > Math.PI) d -= TAU;
  return d;
}

/** Sixteenths of shift for an angular drag, normalised into (−N/2, N/2]. */
export function shiftSteps(dTheta, N) {
  let s = Math.round(dTheta / TAU * N);
  s = mod(s, N);
  if (s > N / 2) s -= N;
  return s;
}

/** What is under (x, y) on the RUOTA: {kind: 'ring', k} | {kind: 'outer'} | {kind: 'centre'} | null. */
export function ruotaHit(geom, x, y) {
  const dx = x - geom.cx;
  const dy = y - geom.cy;
  const r = Math.hypot(dx, dy);
  const theta = Math.atan2(dy, dx);
  const tolOuter = Math.max(12, geom.R * 0.05);
  if (Math.abs(r - geom.R) <= tolOuter) return { kind: 'outer', r, theta };
  const half = Math.max(6, geom.gap / 2);
  if (geom.radii.length) {
    const k = nearestRing(geom, r);
    if (Math.abs(r - geom.radii[k]) <= half) return { kind: 'ring', k, r, theta };
  }
  if (r < geom.rInner - half) return { kind: 'centre', r, theta };
  return null;
}

/** Uniform spacing makes every radius reachable without testing overlapping targets in order. */
export function nearestRing(geom, r) {
  return clamp(Math.round((r - geom.radii[0]) / geom.gap), 0, geom.radii.length - 1);
}

/** Glyph size on a ring of radius r with N dots. */
export function ringGlyphSize(geom, r, N) {
  const arc = TAU * r / N;
  return clamp(Math.min(geom.gap * 1.05, arc * 1.35), 4, 18);
}

// ------------------------------------------------------------------ ⌘K words both views understand

/** "hook1" → the section; "battuta 17" / "battute 16-20" → bars. Returns {from, to} or null. */
export function parseWhere(model, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return null;
  for (const s of model?.sections || []) if (String(s.name).toLowerCase() === q) return { from: s.from, to: s.to };
  for (const s of model?.sections || []) if (s.title?.toLowerCase() === q) return { from: s.from, to: s.to };
  const m = q.match(/^(?:battut[ae]|bar|bars)\s+(\d+)(?:\s*[-–]\s*(\d+))?$/);
  if (m) {
    const a = Number(m[1]);
    const b = m[2] != null ? Number(m[2]) : a + 1;
    if (b > a) return { from: a, to: b };
  }
  return null;
}

// ------------------------------------------------------------------ drawing helpers (take G; run only in a frame)

/** A faint centred line of text: the empty states. */
export function drawEmpty(G, text, color = TOKENS.grigio2, alpha = 0.6, y = null) {
  G.text(G.w / 2, y ?? G.h / 2, text, { size: 11, spacing: 2.4, align: 'center', color, alpha });
}

// Only label the borrowed phrase when hovering the target that produced it.
export function placementLabel(model, trackId, bar, trial) {
  const sec = sectionAt(model,bar);
  const section = String(sec?.title || sec?.name || 'Battuta ' + bar).toUpperCase();
  if (trial?.target !== trackId || bar < trial.from || bar >= trial.to) return section;
  const origin = trial.source === trackId ? trial.score : 'frase da ' + trial.source;
  return origin ? section + ' · ' + origin : section;
}

export function drawName(G, x, y, name, sub = '', color = TOKENS.crema) {
  const size = 10;
  const sp = 1.6;
  const fit = (s, width, spacing) => {
    const full = G.measure(s, size, 'mono', spacing);
    return full > width ? s.slice(0, Math.max(1, Math.floor(s.length * width / full)-1)) + '…' : s;
  };
  sub = fit(sub, Math.max(72,G.w-118), .4);
  const wS = sub ? G.measure(sub, size, 'mono', 0.4) : 0;
  const N = fit(String(name || '').toUpperCase(), Math.max(40, G.w-48-wS), sp);
  const wN = G.measure(N, size, 'mono', sp);
  const w = wN + (sub ? 12 + wS : 0);
  let lx = x + 16;
  if (lx + w > G.w - 16) lx = Math.max(8, x - 16 - w);
  const ly = y - 16 < EDGE.top + 6 ? y + 20 : y - 16;
  G.rect(lx-6,ly-10,w+12,20,TOKENS.nero,.94);
  G.text(lx, ly, N, { size, spacing: sp, color });
  if (sub) G.text(lx + wN + 12, ly, sub, { size, spacing: 0.4, color: TOKENS.grigio2 });
}
