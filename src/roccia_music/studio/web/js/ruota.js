// Roccia Studio: RUOTA (piece C, contract §7.1). The loop window as a turning disc: one ring per track (kick at the
// centre), one ray per sixteenth; the playhead is fixed at 12 o'clock and the disc turns under it. The outer ring is
// the whole piece. Drag across track rings for Solo, along the rim to seek.
// Everything is drawn through G (glyph.js); G.ctx only for the crema arc of the window on the outer ring.

import { store as globalStore, onProjectChange, TOKENS as T, hitColor } from './store.js';
import { cueRows, nextAttack, pointInfo } from './tela-note.js';
import { edit } from './model.js';
import * as V from './vista-geo.js';

// Shown only in the "?" overlay (contract §10.1).
const HINTS = 'CLIC anello solo o mix · TRASCINA tra anelli per isolarli · BORDO scorri il brano · Pg↑ Pg↓ famiglie · ↑ ↓ INVIO solo · ⇧CLIC seleziona · ⌥CLIC colpo · ⌥GIRA groove · [ ] sposta · ⇧1 ⇧2 ⇧4 battute';
const SEL_SIZE = 1.15;   // selected hits: crema and slightly bigger
const TRAIL = [1, 0.85, 0.6, 0.38, 0.2];
const TAU = Math.PI * 2;

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const S = {
  G: null,
  store: globalStore,
  model: null,
  grid: null,
  win: null,            // {from, len}: the bars on the disc
  pendingBars: null,    // opts.bars at mount
  len: 4,               // preferred length when the window is chosen again
  pinUntil: 0,          // after a move by hand the window does not chase the playhead for a moment
  groups: [],
  group: 0,
  get picks() { return this.groups[this.group]; },
  scrub: null,          // active drag or short tap preview still sounding
  geom: null,
  phase: 0,             // playhead position inside the window, in sixteenths
  discPhase: 0,         // how far the disc is turned (0 with reduced motion)
  inWin: false,
  mouse: null,
  over: null,           // what the mouse is over: ruotaHit result + {i, ti} or {bar}
  down: null,
  drag: null,           // ring being turned: {k, steps}
  keyRing: null,
  wheelAcc: 0,
  wheelT: 0,
  mq: null,
  unsub: [],
};

function reduced() {
  return !!(S.mq && S.mq.matches);
}

function services() {
  return S.store.services || {};
}

function placement() {
  return services().actions?.placingSound?.();
}

function barS(m) {
  return m.barS || m.stepS * V.SPB;
}

// ------------------------------------------------------------------ window

function initialWindow(m, st, now) {
  const c = now ?? (S.store.clock ? S.store.clock() : null);
  const playBar = c != null && Number.isFinite(c) && (st.playing || c > 0.01) ? c / barS(m) : null;
  return V.chooseWindow(m, { loop: st.loop, selBars: st.selection?.bars, playBar, len: S.len }, S.grid);
}

function setWindow(from, len, { seek = false } = {}) {
  const m = S.model;
  if (!m) return;
  const old = S.win;
  const w = V.clampWindow({ from, len }, S.grid.bars);
  S.len = w.len;
  S.pinUntil = nowMs() + 700;
  if (old && old.from === w.from && old.len === w.len) return;
  S.win = w;
  if (placement()) return;
  const st = S.store.state;
  const audio = services().audio;
  if (Array.isArray(st.loop)) {
    const loop = [w.from, w.from + w.len];
    S.store.set({ loop });
    audio?.setLoop?.(loop);
  }
  if (seek && st.playing && audio) {
    const now = S.store.clock ? S.store.clock() : null;
    const N = w.len * V.SPB;
    const rel = now != null && Number.isFinite(now) && old ? V.mod(now / m.stepS - old.from * V.SPB, N) : 0;
    const t = (w.from * V.SPB + rel) * m.stepS;
    if (typeof audio.seek === 'function') audio.seek(t);
    else audio.seekBar?.(w.from);
  }
}

function setLen(len) {
  if (!S.win || !S.model) return;
  const L = V.snapLen(len);
  let from = S.win.from;
  const st = S.store.state;
  const now = S.store.clock ? S.store.clock() : null;
  if (st.playing && now != null && Number.isFinite(now)) {
    const nb = now / barS(S.model);
    if (nb >= S.win.from && nb < S.win.from + S.win.len) from = Math.floor(nb / L) * L;
  }
  setWindow(from, L);
}

function follow(st, now) {
  if (!st.playing || placement() || Array.isArray(st.loop) || S.down || S.scrub || now == null || !Number.isFinite(now) || nowMs() < S.pinUntil) return;
  const nb = now / barS(S.model);
  const w = S.win;
  if (nb < w.from || nb >= w.from + w.len) S.win = V.clampWindow({ from: Math.floor(nb / w.len) * w.len, len: w.len }, S.grid.bars);
}

// ------------------------------------------------------------------ model and rings

function ensure(m, st, now) {
  if (m !== S.model) {
    S.model = m;
    S.grid = V.songGrid(m);
    const previous = S.picks?.name;
    S.groups = V.ringGroups(m);
    S.group = Math.max(0, S.groups.findIndex(group => group.name === previous));
    S.keyRing = S.over = null;
    if (S.win) S.win = V.clampWindow(S.win, S.grid.bars);
  }
  if (!S.win) S.win = initialWindow(m, st, now);
}

function switchGroup(dir) {
  if (S.groups.length < 2 || S.down) return;
  S.group = V.mod(S.group + dir, S.groups.length);
  S.geom = V.ruotaGeom(S.G.w, S.G.h, S.picks.rings.length);
  S.keyRing = S.over = null;
  if (S.store.state.hover) S.store.set({ hover: null });
}

function groupButton() {
  const narrow = S.G.w < 600;
  const h = narrow ? 44 : 36;
  return { x: narrow ? 10 : V.EDGE.left, y: V.EDGE.top + 6, w: 104 + h * 2, h };
}

function overGroup(p) {
  if (S.groups.length < 2 || !p) return false;
  const b = groupButton();
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
}

function groupDirection(p) {
  const { x, w, h } = groupButton();
  return p.x <= x + h ? -1 : p.x >= x + w - h ? 1 : 0;
}

function drawGroup() {
  if (S.groups.length < 2) return;
  const { x, y, w, h } = groupButton();
  const G = S.G;
  const hot = !S.down && overGroup(S.mouse) ? groupDirection(S.mouse) : 0;
  G.rect(x, y, w, h, T.grigio4);
  G.text(x+w/2, y+h/2, `${S.picks.name} · ${S.picks.rings.length}`,
    { size:10, spacing:.5, align:'center', color:T.crema });
  for (const dir of [-1, 1]) {
    const left = dir < 0 ? x : x+w-h;
    if (hot === dir) G.rect(left,y,h,h,T.crema);
    G.text(left+h/2,y+h/2,dir < 0 ? '‹' : '›',{ size:21, align:'center', color:hot === dir ? T.nero : T.crema });
  }
}

function rowState(st) {
  const mute = new Set(st.mute || []);
  const solo = new Set(st.solo || []);
  return (track) => {
    const muted = !!track.mute || mute.has(track.id);
    const out = solo.size > 0 && !solo.has(track.id);
    return { alpha: muted ? 0.3 : out ? 0.22 : 1, sounding: !muted && !out };
  };
}

// ------------------------------------------------------------------ drawing

function drawWord(m, geom, bar) {
  const sec = V.sectionAt(m, bar);
  if (!sec) return;
  const G = S.G;
  const name = String(sec.title || sec.name || '').toUpperCase();
  const w100 = G.measure(name, 100, 'title');
  if (!(w100 > 0)) return;
  const size = Math.min(geom.R * 0.95, (100 * geom.R * 1.9) / w100);
  G.text(geom.cx, geom.cy, name, { font: 'title', size, outline: 1, color: sec.color || T.testo, alpha: sec.color ? 0.12 : 0.07, align: 'center' });
}

function drawDisc(ctx) {
  const { m, st, geom, picks, N, base, dmap, state } = ctx;
  const selIdx = V.selCells(st.selection, 1);
  const G = S.G;
  const cosA = new Float32Array(N);
  const sinA = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = V.stepAngle(i, N, S.discPhase);
    cosA[i] = Math.cos(a);
    sinA[i] = Math.sin(a);
  }
  const hk = S.over && S.over.kind === 'ring' ? S.over.k : -1;
  const { cx, cy } = geom;

  // Beat rays: faint '.' marks at the outer edge of the disc (bar starts a little brighter).
  const ms = 10;
  for (let i = 0; i < N; i += 4) {
    const x = cx + geom.rMarks * cosA[i];
    const y = cy + geom.rMarks * sinA[i];
    G.glyph(x, y - ms * 0.18, '.', i % V.SPB === 0 ? T.grigio2 : T.grigio3, ms, i % V.SPB === 0 ? 0.8 : 1);
  }

  picks.rings.forEach((ti, k) => {
    const r = geom.radii[k];
    const track = m.tracks[ti];
    const tg = S.grid.tracks[ti];
    const hov = k === hk || ti === S.keyRing || (S.drag && S.drag.k === k);
    const isolated = st.quickSolo && st.selection?.tracks?.includes(track.id);
    const rs = state(track);
    const ra = rs.alpha * (hov ? 1 : 0.9);
    G.ring(cx, cy, r, isolated ? T.arancio : hov ? T.crema : T.grigio4,
      isolated ? .84 : hov ? .52 : .9, isolated || hov ? 1.6 : 1);
    const size = V.ringGlyphSize(geom, r, N);
    const shift = S.drag && S.drag.k === k ? S.drag.steps : 0;
    const dg = dmap ? dmap.get(track.id) : null;
    const allBlue = !!dg?.isNew;
    const selSet = selIdx ? selIdx.get(track.id) : null;
    for (let i = 0; i < N; i++) {
      const src = base + V.mod(i - shift, N);
      const v = tg.vel[src];
      const x = cx + r * cosA[i];
      const y = cy + r * sinA[i];
      if (v > 0) {
        if (selSet && selSet.has(src)) {
          G.hit(x, y, v, T.crema, size * SEL_SIZE, Math.max(0.5, ra));
          continue;
        }
        const blue = allBlue || (dg && dg.added[src]);
        G.hit(x, y, v, blue ? T.blu : hitColor(v), size, ra * tg.alpha);
      } else if (dg && dg.removed[src] > 0) {
        G.glyph(x, y, '·', T.blu, size, 0.35 * ra);
      } else if (i % 4 === 0 && geom.gap >= 4) {
        G.glyph(x, y - size * 0.16, '.', T.grigio3, size * 0.85, 0.8 * ra);
      }
    }
  });

  // The playhead: hits passing 12 o'clock light crema, the last four sixteenths trail arancio.
  if (S.inWin) {
    const cur = Math.floor(S.phase + 1e-6);
    const trail = st.playing && !reduced() ? 4 : 0;
    picks.rings.forEach((ti, k) => {
      const track = m.tracks[ti];
      if (!state(track).sounding) return;
      const tg = S.grid.tracks[ti];
      const r = geom.radii[k];
      const size = V.ringGlyphSize(geom, r, N);
      const shift = S.drag && S.drag.k === k ? S.drag.steps : 0;
      for (let a = trail; a >= 0; a--) {
        const i = V.mod(cur - a, N);
        const v = tg.vel[base + V.mod(i - shift, N)];
        if (!(v > 0)) continue;
        G.hit(cx + r * cosA[i], cy + r * sinA[i], v, a ? T.arancio : T.crema, a ? size : size * 1.15, TRAIL[a]);
      }
    });
  }

  // The marker: fixed at 12 o'clock while the disc turns; with reduced motion the disc stands and the marker moves.
  const am = V.stepAngle(S.phase, N, S.discPhase);
  const ca = Math.cos(am);
  const sa = Math.sin(am);
  const rIn = Math.max(8, geom.rInner - geom.gap * 0.7);
  G.line(cx + rIn * ca, cy + rIn * sa, cx + (geom.rMarks - 6) * ca, cy + (geom.rMarks - 6) * sa, T.crema, 0.12, 1);
  G.glyph(cx + (geom.rMarks + 12) * ca, cy + (geom.rMarks + 12) * sa, '•', T.crema, 11, 0.9);
}

function drawOuter(ctx) {
  const { m, geom, now } = ctx;
  const G = S.G;
  const bars = S.grid.bars;
  const act = V.barActivity(S.grid);
  const { cx, cy, R } = geom;
  const w = S.win;
  const hb = S.over && S.over.kind === 'outer' ? S.over.bar : -1;
  const size = V.clamp((TAU * R) / bars * 0.9, 5, 14);
  for (let b = 0; b < bars; b++) {
    const a = V.barAngle(b + 0.5, bars);
    const x = cx + R * Math.cos(a);
    const y = cy + R * Math.sin(a);
    const inW = b >= w.from && b < w.from + w.len;
    const v = act[b] >= 0.66 ? 1 : act[b] >= 0.33 ? 0.7 : act[b] > 0 ? 0.4 : 0;
    if (v > 0) G.hit(x, y, v, inW || b === hb ? T.crema : hitColor(v), size, inW ? 1 : b === hb ? 0.9 : 0.7);
    else G.glyph(x, y - size * 0.16, '.', b === hb ? T.crema : T.grigio3, size * 0.9, 1);
  }
  // The window: a crema arc just inside the outer ring.
  const ctx2 = G.ctx;
  const a0 = V.barAngle(w.from, bars);
  const a1 = V.barAngle(w.from + w.len, bars);
  ctx2.save();
  ctx2.globalAlpha = 0.6;
  ctx2.strokeStyle = T.crema;
  ctx2.lineWidth = 1.5;
  ctx2.beginPath();
  ctx2.arc(cx, cy, R - 11, a0 + 0.004, a1 - 0.004);
  ctx2.stroke();
  ctx2.restore();
  // Sections: a tick at each start and the name in tiny mono outside the ring.
  const cur = V.sectionAt(m, ctx.bar);
  for (const s of m.sections || []) {
    const a = V.barAngle(s.from, bars);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    G.line(cx + (R + 7) * ca, cy + (R + 7) * sa, cx + (R + 13) * ca, cy + (R + 13) * sa, T.grigio2, 0.7, 1);
    const am = V.barAngle((s.from + s.to) / 2, bars);
    const tx = cx + (R + 24) * Math.cos(am);
    const ty = cy + (R + 24) * Math.sin(am);
    const align = Math.cos(am) > 0.35 ? 'left' : Math.cos(am) < -0.35 ? 'right' : 'center';
    G.text(tx, ty, String(s.title || s.name).toUpperCase(), { size: 8.5, spacing: 1.4, align, color: s === cur ? T.crema : T.grigio2, alpha: s === cur ? 0.9 : 0.75 });
  }
  // Where the music is now in the whole piece.
  if (now != null && Number.isFinite(now) && now >= 0) {
    const a = V.barAngle(now / barS(m), bars);
    G.glyph(cx + (R + 1) * Math.cos(a), cy + (R + 1) * Math.sin(a), '·', T.crema, 12, 0.95);
  }
}

// Only the slice of the source phrase inside the current window belongs
// on the disc. Use the same angle and sixteenth boundaries as its notes.
function drawPlacement({ geom, m, N, picks }, placing) {
  const h = S.over?.kind === 'ring' ? S.over : null;
  const trial = placing.proposal;
  const source = trial ? picks.rings.findIndex(ti => m.tracks[ti].id === trial.source) : -1;
  if (source >= 0 && trial.notes && !placing.comparing) {
    const r = geom.radii[source];
    const size = V.ringGlyphSize(geom, r, N);
    for (const note of trial.notes) {
      const step = (note.bar - S.win.from) * V.SPB + note.step;
      if (step < 0 || step >= N) continue;
      const a = V.stepAngle(step, N, S.discPhase);
      S.G.hit(geom.cx + r * Math.cos(a), geom.cy + r * Math.sin(a), note.vel, T.blu, size);
    }
  }
  const k = h ? h.k : source;
  if (k < 0) return;
  const bar = h ? S.win.from + Math.floor(h.i / V.SPB) : trial.from;
  const sec = h ? V.sectionAt(m, bar) : trial;
  const start = Math.max(0, ((sec?.from ?? bar) - S.win.from) * V.SPB);
  const end = Math.min(N, ((sec?.to ?? bar + 1) - S.win.from) * V.SPB);
  if (end <= start) return;
  const g = S.G.ctx;
  g.save();
  g.lineWidth = Math.max(3, Math.min(12, geom.gap * .7));
  g.strokeStyle = T.blu;
  g.globalAlpha = .38;
  g.beginPath();
  g.arc(geom.cx, geom.cy, geom.radii[k], V.stepAngle(start - .5, N, S.discPhase), V.stepAngle(end - .5, N, S.discPhase));
  g.stroke();
  g.restore();
}

function drawCentre(ctx) {
  const { m, geom, picks } = ctx;
  const G = S.G;
  const { cx, cy } = geom;
  const scrub = S.down?.kind === 'scrub' ? S.down : null;
  const compact = geom.rInner < 84;
  const label = scrub ? (compact ? '' : 'BATTUTA ') + Math.floor(scrub.step / V.SPB) + '.' + (1 + Math.floor(scrub.step % V.SPB / 4))
    : compact ? S.win.from + '–' + (S.win.from + S.win.len) : V.windowLabel(m, S.win, ctx.bar);
  G.text(cx, cy - 5, label, { size: 10, spacing: compact ? .5 : 2, align: 'center', color: T.testo2, alpha: 0.9 });
  if (scrub) {
    G.text(cx, cy + 13, 'BRANO', { size: 9, spacing: 1.4, align: 'center', color: T.crema });
    return;
  }
  if (S.down?.ids) {
    const ids = S.down.ids;
    const count = ids.length === 1 ? 'SOLO' : (compact ? 'SOLO ' : 'SOLO · ') + ids.length;
    G.text(cx, cy + 13, count, { size: compact ? 9 : 11, spacing: compact ? 0 : 1, align: 'center', color: T.arancio });
    if (S.mouse) drawTrackName(ids.length === 1 ? ids[0] : ids[0] + ' ↔ ' + ids.at(-1), 'SOLO', T.arancio);
    return;
  }
  const ti = S.keyRing ?? (S.over?.kind === 'ring' ? S.over.ti : null);
  const id = m.tracks[ti]?.id;
  const isolated = ctx.st.quickSolo && ctx.st.selection?.tracks?.length === 1 && ctx.st.selection.tracks[0] === id;
  if (id && !placement()) {
    const hint = S.keyRing != null ? 'INVIO' : 'CLIC';
    const action = isolated ? 'MIX' : 'SOLO';
    G.text(cx, cy + 13, compact ? action : hint + ' · ' + action, { size: 10, spacing: 1.2, align: 'center', color: isolated ? T.arancio : T.crema });
    if (S.keyRing != null) G.text(cx, compact ? cy - geom.R - 35 : cy - 25, id.toUpperCase().slice(0, 16), { size: 10, align: 'center', color: T.crema });
  } else V.RUOTA_LENS.forEach((n, j) => {
    const on = n === S.win.len;
    G.text(cx + (j - 1) * 16, cy + 13, String(n), { size: 9, align: 'center', color: on ? T.crema : T.grigio3, alpha: on ? 0.95 : 1 });
  });
  if (picks.rings.length && !compact && !placement()) {
    G.text(cx, cy + 33, id ? 'TRASCINA · PIÙ ANELLI' : 'BORDO · SCORRI',
      { size: 9, spacing: .7, color: T.grigio2, align: 'center' });
  }
  if (!picks.rings.length) {
    G.text(cx, cy + 34, 'NIENTE IN QUESTE BATTUTE · [ ] sposta', { size: 9, spacing: 1.6, align: 'center', color: T.grigio2, alpha: 0.7 });
  }
}

// A resting pointer should not repeatedly scan a whole row. Cache only the
// last cue and recompute it on a click in case a sample has just loaded.
let cue;
function restHint(ctx, track, abs) {
  if (ctx.st.playing) return 'TRA LE NOTE';
  const loop = ctx.st.loop;
  if (cue?.track !== track || cue.abs !== abs || cue.win !== S.win || cue.loop !== loop) {
    cue = { track, abs, win:S.win, loop, at:nextAttack(S.store, S.grid, [track.id], S.win, S.over.i) };
  }
  if (cue.at == null) return loop ? 'VUOTO NEL LOOP' : 'NESSUN ATTACCO';
  const i = Math.round(cue.at) - ctx.base;
  if (i>=0 && i<ctx.N) {
    const a = V.stepAngle(i,ctx.N,S.discPhase);
    const r = ctx.geom.radii[S.over.k];
    S.G.ring(ctx.geom.cx + r * Math.cos(a), ctx.geom.cy + r * Math.sin(a),
      V.clamp(ctx.geom.gap * .48, 4, 9), T.arancio, 1, 1.6);
  }
  const beat = Math.floor(cue.at / 4);
  return 'SOLO DA ' + Math.floor(beat/4) + '.' + (1+beat%4);
}

// A fingertip would cover the name on the narrow, closely spaced rings.
function drawTrackName(name, detail, color) {
  const { x, y } = S.mouse;
  if (S.G.w < 600 && S.geom.gap < 10) {
    V.drawName(S.G, 0, Math.max(V.EDGE.top + 80, S.geom.cy - S.geom.R - 36), name, detail, color);
  } else V.drawName(S.G, x, y, name, detail, color);
}

function drawOver(ctx) {
  const { m } = ctx;
  if (!S.mouse || !S.over) return;
  const G = S.G;
  if (S.over.kind === 'ring') {
    const track = m.tracks[S.over.ti];
    if (!track) return;
    const bar = S.win.from + Math.floor(S.over.i / V.SPB);
    const placing = placement();
    let sub;
    if (placing) sub = V.placementLabel(m,track.id,bar,placing.proposal);
    else if (S.drag?.steps) sub = `spostato di ${V.sixteenths(S.drag.steps)}`;
    else {
      const abs = S.win.from * V.SPB + S.over.i;
      const note = pointInfo(S.store, track, abs, 1);
      const empty = !S.grid.tracks[S.over.ti].vel[abs] && !note.event;
      sub = empty ? restHint(ctx, track, abs) : note.title;
      const r = ctx.geom.radii[S.over.k];
      const a = V.stepAngle(S.over.i, ctx.N, S.discPhase);
      G.ring(ctx.geom.cx + r * Math.cos(a), ctx.geom.cy + r * Math.sin(a),
        V.clamp(ctx.geom.gap * .4, 3, 8), T.crema, .95, 1);
    }
    drawTrackName(track.id, sub, placing ? T.blu : T.crema);
  } else if (S.over.kind === 'outer') {
    const sec = V.sectionAt(m, S.over.bar);
    V.drawName(G, S.mouse.x, S.mouse.y, sec ? `BATTUTA ${S.over.bar} · ${sec.title || sec.name}` : `BATTUTA ${S.over.bar}`);
  }
}

// ------------------------------------------------------------------ interaction

function updateOver() {
  if (!S.mouse || !S.geom || !S.win || overGroup(S.mouse)) {
    S.over = null;
    if (S.store.state.hover) S.store.set({ hover: null });
    return;
  }
  const h = V.ruotaHit(S.geom, S.mouse.x, S.mouse.y);
  const N = S.win.len * V.SPB;
  if (h && h.kind === 'ring' && h.k < S.picks.rings.length) {
    S.over = { ...h, ti: S.picks.rings[h.k], i: V.nearestStep(h.theta, N, S.discPhase) };
  } else if (h && h.kind === 'outer') {
    S.over = { ...h, bar: V.angleToBar(h.theta, S.grid.bars) };
  } else {
    S.over = h;
  }
  const cur = S.store.state.hover;
  if (S.over && S.over.kind === 'ring') {
    const id = S.model.tracks[S.over.ti].id;
    const abs = S.win.from * V.SPB + S.over.i;
    const bar = Math.floor(abs / V.SPB);
    const step = abs % V.SPB;
    if (!cur || cur.track !== id || cur.bar !== bar || cur.step !== step) S.store.set({ hover: { track: id, bar, step } });
  } else if (cur) {
    S.store.set({ hover: null });
  }
}

function apply(label, fn) {
  const A = services().actions;
  if (!A || typeof A.apply !== 'function') return;
  A.apply(label, fn);
}

function clickDot(d) {
  const m = S.model;
  const track = m.tracks[d.ti];
  const abs = d.from * V.SPB + d.i;
  const bar = Math.floor(abs / V.SPB);
  const step = abs % V.SPB;
  const audio = services().audio;
  const select = (sel) => services().actions?.select?.(sel);
  if (track.kind !== 'sound') {                     // a rendered part: the window's bars of that track, a zone
    select(V.selZone(S.grid, m, [track.id], [d.from, d.from + d.len]));
    return;
  }
  const v = S.grid.tracks[d.ti].vel[abs];
  if (v > 0) {
    if (d.alt) {
      if (!edit || typeof edit.setHitVel !== 'function') return;
      const nx = V.nextVel(v);
      apply(`${track.id}: ${nx.label}`, (arr) => edit.setHitVel(arr, track.id, bar, step, nx.vel));
      audio?.playHit?.(track.id, nx.vel);
      return;
    }
    const hit = { track: track.id, bar, step };
    select(V.selToggleHits(S.store.state.selection, [hit]));
    return;
  }
  if (!d.alt || !edit || typeof edit.toggleHit !== 'function') return;
  if (V.busRank(track.bus) !== 0) {
    select({ scope:'zona', tracks:[track.id], bars:[bar,bar+1], cell:{track:track.id,bar,step}, hits:null });
    services().actions?.toast?.('Tab · scegli un timbro e usa Porta in Ruota');
    return;
  }
  apply(`${track.id}: aggiunto un colpo`, (arr) => edit.toggleHit(arr, track.id, bar, step));
  audio?.playHit?.(track.id, 1);
}

function commitShift(d, steps) {
  const track = S.model.tracks[d.ti];
  if (!steps || track.kind !== 'sound' || !edit || typeof edit.shiftHits !== 'function') return;
  const from = d.from;
  const to = d.from + d.len;
  apply(`${track.id}: spostato di ${V.sixteenths(steps)}`, (arr) => edit.shiftHits(arr, track.id, from, to, steps));
}

// A scrub borrows the transport only when it was paused. Its audio object and
// timers belong to this gesture, never to the next view or the next project.
function endScrub(stop = true) {
  const d = S.scrub;
  if (!d) return;
  clearTimeout(d.timer);
  S.scrub = null;
  if (S.down === d) S.down = null;
  if (stop && d.borrowed) d.audio.stop?.();
}

function releasePreview(d) {
  // Even a quick tap gets a short audible sample after decoding.
  if (!d.borrowed) return endScrub(false);
  d.timer = setTimeout(() => {
    if (S.scrub !== d) return;
    endScrub();
    d.audio.seek?.(d.lastStep * S.model.stepS);
  }, Math.max(0, d.started + 330 - nowMs(), d.sent + 130 - nowMs()));
}

function flushScrub(d) {
  clearTimeout(d.timer);
  d.timer = null;
  if (S.scrub !== d || d.pending || d.lastStep === d.step) return;
  const start = d.lastStep == null && d.borrowed;
  d.lastStep = d.step;
  d.sent = nowMs();
  const bar = Math.floor(d.step / V.SPB);
  setWindow(Math.floor(bar / d.len) * d.len, d.len);
  const t = d.step * S.model.stepS;
  if (start) {
    d.pending = true;
    Promise.resolve(d.audio.play(t)).then(() => {
      if (S.scrub !== d) return;
      d.pending = false;
      d.started = d.sent = nowMs();
      flushScrub(d);
      if (S.down !== d) releasePreview(d);
    }, () => {
      if (S.scrub === d) {
        endScrub();
        services().actions?.toast?.('Audio non disponibile', 'errore');
      }
    });
  } else if (d.audio.seek) d.audio.seek(t);
  else d.audio.seekBar?.(bar);
}

function scrubTo(d, e, final = false) {
  const dx = e.x - S.geom.cx, dy = e.y - S.geom.cy;
  if (Math.hypot(dx, dy) >= 8) d.step = V.angleToBar(Math.atan2(dy, dx), S.grid.bars) * V.SPB;
  if (d.pending) return;
  const wait = d.sent + 90 - nowMs();
  if (final || wait <= 0) flushScrub(d);
  else if (!d.timer) d.timer = setTimeout(() => { d.timer = null; flushScrub(d); }, wait);
}

function soloRing(ti, step) {
  const track = S.model.tracks[ti];
  const { actions } = services();
  if (!track || S.store.state.voiceRec) return;
  const previous=S.store.state.selection?.tracks || [];
  if (S.store.state.quickSolo && previous.length>1 && previous.includes(track.id)) {
    (actions?.quickSolo || actions?.select)?.(V.selRows(previous.filter(id=>id!==track.id)));
    return;
  }
  const sel = V.selRows([track.id]);
  if (cueRows(S.store, S.grid, sel, S.win, step)) (actions?.quickSolo || actions?.select)?.(sel);
}

// A radial drag selects a continuous range. Only a change of endpoint
// updates the live mix. Sending the same set twice would toggle Solo off.
function soloAcross(d, e) {
  const st = S.store.state;
  if (st.voiceRec) return;
  const { cx, cy, gap, radii } = S.geom;
  const r = Math.hypot(e.x - cx, e.y - cy);
  // Avoid toggling two mixes repeatedly at the exact boundary of two rings.
  if (d.end != null && Math.abs(r - radii[d.end]) < gap * .57) return;
  const k = V.nearestRing(S.geom, r);
  if (k === d.end) return;
  d.end = k;
  const tracks = S.picks.rings.slice(Math.min(k, d.k), Math.max(k, d.k) + 1);
  d.ids = tracks.map(i => S.model.tracks[i].id);
  S.over = null;
  if (st.hover) S.store.set({ hover: null });
  const prev = st.selection?.tracks;
  if (st.quickSolo && prev?.length === d.ids.length && d.ids.every(id => prev.includes(id))) return;
  const { actions } = services();
  (actions?.quickSolo || actions?.select)?.(V.selRows(d.ids));
}

function beginScrub(e) {
  const audio = services().audio;
  if (!audio || S.store.state.voiceRec) return;
  const { from, len } = S.win;
  if (S.store.state.passaggio) {
    services().ascolta?.stop();
    // Exiting an isolated passage restores the previous loop. Preserve the
    // window the user actually touched, including its length.
    setWindow(from, len);
  }
  S.over = null;
  if (S.store.state.hover) S.store.set({ hover: null });
  S.down = S.scrub = {
    kind: 'scrub', audio, len,
    borrowed: !S.store.state.playing && !!audio.play, sent: -Infinity,
  };
  scrubTo(S.down, e);
}

// ------------------------------------------------------------------ the view

const ruota = {
  id: 'ruota',
  nome: 'RUOTA',
  tasto: '2',

  mount(ctx = {}) {
    endScrub();
    S.G = ctx.G || S.G;
    S.store = ctx.store || globalStore;
    S.mouse = null;
    S.over = null;
    S.down = null;
    S.drag = null;
    S.win = null;
    S.model = null;
    S.groups = [];
    S.group = 0;
    S.keyRing = S.placementPhase = null;
    S.pendingBars = null;
    S.pinUntil = 0;
    const bars = ctx.opts && ctx.opts.bars;
    if (Array.isArray(bars) && bars[1] > bars[0]) S.pendingBars = bars.slice(0, 2);
    try {
      S.mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch {
      S.mq = null;
    }
    for (const off of S.unsub) off();
    S.unsub = [
      onProjectChange(S.store, () => { endScrub(); S.win = S.model = null; S.groups = []; S.group = 0; }),
      S.store.on('model', () => { endScrub(); S.down = S.drag = null; }),
      S.store.on('playing', playing => { if (!playing) endScrub(false); }),
      S.store.on('loop', (loop) => {
        if (Array.isArray(loop) && loop[1] > loop[0] && S.grid) {
          const w = V.clampWindow({ from: loop[0], len: V.snapLen(loop[1] - loop[0]) }, S.grid.bars);
          if (!S.win || w.from !== S.win.from || w.len !== S.win.len) { S.win = w; S.len = w.len; }
        }
      }),
      S.store.on('selection', (sel) => {
        const b = sel && sel.bars;
        if (Array.isArray(b) && b[1] > b[0] && S.grid && !Array.isArray(S.store.state.loop)) {
          const w = V.clampWindow({ from: b[0], len: V.snapLen(b[1] - b[0]) }, S.grid.bars);
          if (!S.win || w.from !== S.win.from || w.len !== S.win.len) { S.win = w; S.len = w.len; S.pinUntil = nowMs() + 700; }
        }
      }),
    ];
    S.store.set({ hints: HINTS });
  },

  unmount() {
    endScrub();
    if (S.G?.canvas?.style) S.G.canvas.style.cursor = '';
    for (const off of S.unsub) off();
    S.unsub = [];
    cue = null;
    S.mouse = null;
    S.over = null;
    S.down = null;
    S.drag = null;
    if (S.store.state.hover) S.store.set({ hover: null });
  },

  resize() {},

  frame(now, dt) {
    const G = S.G;
    if (!G) return;
    const st = S.store.state;
    const m = st.model;
    G.clear();
    if (!m || !Array.isArray(m.tracks)) {
      V.drawEmpty(G, 'NESSUN BRANO APERTO · ⌘K', T.grigio2, 0.55);
      return;
    }
    ensure(m, st, now);
    if (S.pendingBars) {
      setWindow(S.pendingBars[0], V.snapLen(S.pendingBars[1] - S.pendingBars[0]));
      S.pendingBars = null;
    }
    const envChanged = V.refreshEnvelopes(S.grid, services().audio, nowMs());
    if (envChanged) cue = null;
    follow(st, now);
    const picks = S.picks;
    const geom = V.ruotaGeom(G.w, G.h, picks.rings.length);
    S.geom = geom;
    const N = S.win.len * V.SPB;
    const base = S.win.from * V.SPB;
    const rel = now != null && Number.isFinite(now) ? now / m.stepS - base : -1;
    S.inWin = rel >= 0 && rel < N;
    S.phase = S.inWin ? rel : 0;
    const placing = placement();
    // A rotating target would change section between pressing and letting go.
    // Keep the notes still and let the playhead move during placement.
    if (!placing) S.placementPhase = null;
    else S.placementPhase ??= reduced() ? 0 : S.phase;
    S.discPhase = S.placementPhase ?? (reduced() ? 0 : S.phase);
    if (S.mouse && !S.down) updateOver();
    const dmap = st.diff ? V.diffGrid(st.diff, S.grid.n, m) : null;
    const bar = S.win.from + S.phase / V.SPB;
    const ctx = { m, st, geom, picks, N, base, dmap, now, bar, state: rowState(st) };

    drawWord(m, geom, bar);
    drawDisc(ctx);
    if (placing) drawPlacement(ctx, placing);
    drawOuter(ctx);
    drawCentre(ctx);
    drawOver(ctx);
    drawGroup();
    if (S.grid.totalHits === 0 && S.grid.stems === 0) {
      V.drawEmpty(G, 'LA TELA È VUOTA · TORNA IN TELA PER INIZIARE', T.blu, 0.9, geom.cy + geom.R * 0.5);
    }
  },

  pointer(e) {
    if (!e || e.raw?.isPrimary === false) return;
    if (e.raw?.type === 'pointercancel' || e.type === 'cancel') {
      endScrub();
      S.down = S.drag = S.over = S.mouse = null;
      if (S.store.state.hover) S.store.set({ hover: null });
      return;
    }
    if (!S.model || !S.geom || !S.win || S.model !== S.store.state.model) {
      if (e.type === 'leave' && S.store.state.hover) S.store.set({ hover: null });
      return;
    }
    const N = S.win.len * V.SPB;
    const placing = placement();
    const style = S.G.canvas?.style;
    S.keyRing = null;
    if (overGroup(e) && !S.down && (e.type === 'down' || e.type === 'move')) {
      S.mouse = { x: e.x, y: e.y };
      S.over = null;
      if (S.store.state.hover) S.store.set({ hover: null });
      const dir = groupDirection(e);
      if (style) style.cursor = dir ? 'pointer' : '';
      if (dir && e.type === 'down' && !e.button) switchGroup(dir);
      return;
    }
    if (style) style.cursor = e.type === 'leave' ? '' : S.scrub || (S.down?.ids && e.type === 'move') ? 'grabbing'
      : V.ruotaHit(S.geom, e.x, e.y)?.kind === 'ring' ? (placing ? 'crosshair' : 'pointer') : '';
    if (placing && ['move', 'down', 'up'].includes(e.type)) {
      if (e.type === 'down' && e.button) return;
      S.mouse = { x: e.x, y: e.y };
      updateOver();
      const h = S.over;
      if (e.type === 'down') {
        endScrub();
        S.drag = S.down = null;
        if (h?.kind === 'outer') setWindow(Math.floor(h.bar / S.win.len) * S.win.len, S.win.len);
        if (h?.kind === 'ring') S.down = { kind: 'place' };
      } else if (e.type === 'up') {
        const d = S.down;
        S.down = null;
        if (d?.kind === 'place' && h?.kind === 'ring') {
          services().actions.trySound(S.model.tracks[h.ti].id, S.win.from + Math.floor(h.i / V.SPB));
        }
      }
      return;
    }
    if (!placing && S.down?.kind === 'place') S.down = null;
    if (S.down?.kind === 'solo' && (e.type === 'move' || e.type === 'up')) {
      const d = S.down;
      S.mouse = { x: e.x, y: e.y };
      if (d.ids || Math.hypot(e.x - d.x, e.y - d.y) > Math.min(5, S.geom.gap * .6)) soloAcross(d, e);
      if (e.type === 'up') {
        S.down = null;
        if (!d.ids) soloRing(d.ti, d.i);
        updateOver();
      }
      return;
    }
    switch (e.type) {
      case 'move': {
        S.mouse = { x: e.x, y: e.y };
        const d = S.down;
        if (d?.kind === 'scrub') return scrubTo(d, e);
        if (d && d.kind === 'ring') {
          const a = Math.atan2(e.y - S.geom.cy, e.x - S.geom.cx);
          d.acc += V.angleDelta(a, d.a);
          d.a = a;
          const steps = V.shiftSteps(d.acc, d.N);
          if (!d.moved && (Math.abs(d.acc) * d.r > 6 || steps !== 0)) d.moved = true;
          if (d.alt && d.moved && S.model.tracks[d.ti].kind === 'sound') S.drag = { k: d.k, steps };
          return;
        }
        updateOver();
        return;
      }
      case 'down': {
        if (e.button && e.button !== 0) return;
        S.mouse = { x: e.x, y: e.y };
        const h = V.ruotaHit(S.geom, e.x, e.y);
        endScrub();
        S.down = S.drag = null;
        if (!e.alt && !e.shift) {
          const r = Math.hypot(e.x - S.geom.cx, e.y - S.geom.cy);
          if (h?.kind === 'ring') {
            updateOver();
            S.down = { kind: 'solo', ti: S.picks.rings[h.k], k: h.k, i: S.over.i, x: e.x, y: e.y };
          } else if (r <= S.geom.R + 32 && r >= S.geom.R * .89) beginScrub(e);
          else if (h?.kind === 'centre' && Math.abs(e.y - S.geom.cy - 13) <= 10 && Math.abs(e.x - S.geom.cx) <= 24) {
            setLen(V.RUOTA_LENS[V.clamp(Math.round((e.x - S.geom.cx) / 16) + 1, 0, 2)]);
          }
          return;
        }
        if (h?.kind === 'ring' && h.k < S.picks.rings.length) {
          S.down = {
            kind: 'ring', k: h.k, ti: S.picks.rings[h.k], r: h.r, a: h.theta, acc: 0, moved: false, N,
            i: V.nearestStep(h.theta, N, S.discPhase),   // the dot under the finger now, with the disc's turn
            from: S.win.from, len: S.win.len, alt: !!e.alt,
          };
          S.over = { ...h, ti: S.down.ti, i: S.down.i };   // the name (and the shift) follow the finger
        }
        return;
      }
      case 'up': {
        const d = S.down;
        S.down = null;
        if (!d) return;
        if (d.kind === 'scrub') {
          scrubTo(d, e, true);
          if (!d.pending) releasePreview(d);
          return;
        }
        if (d.kind === 'ring') {
          const steps = S.drag ? S.drag.steps : 0;
          S.drag = null;
          if (d.moved) commitShift(d, steps);
          else clickDot(d);
        }
        return;
      }
      case 'wheel': {
        if (S.down) return;
        const h = V.ruotaHit(S.geom, e.x, e.y);
        if (!h || h.kind !== 'centre') return;
        const t = nowMs();
        if (t - S.wheelT > 300) S.wheelAcc = 0;
        S.wheelT = t;
        S.wheelAcc += Number(e.deltaY ?? e.dy ?? 0) || 0;
        if (Math.abs(S.wheelAcc) >= 60) {
          setLen(V.stepLen(S.win.len, S.wheelAcc < 0 ? 1 : -1));
          S.wheelAcc = 0;
        }
        return;
      }
      case 'leave':
        S.mouse = null;
        S.over = null;
        if (S.store.state.hover) S.store.set({ hover: null });
        return;
      default:
    }
  },

  key(e) {
    if (!e || !S.model || !S.win) return false;
    const k = e.key;
    if (k === 'Delete' || k === 'Backspace') return false;     // app.js removes the selected hits (edit.removeHits)
    if (e.metaKey || e.ctrlKey) return false;
    if ((k === 'PageDown' || k === 'PageUp') && S.groups.length > 1) {
      switchGroup(k === 'PageDown' ? 1 : -1);
      return true;
    }
    if (!placement() && !S.down && !e.shiftKey && !e.altKey && S.picks.rings.length) {
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        const list = S.picks.rings;
        const i = list.indexOf(S.keyRing);
        S.keyRing = list[V.mod((i < 0 && k === 'ArrowDown' ? 0 : i) + (k === 'ArrowUp' ? 1 : -1), list.length)];
        S.mouse = S.over = null;
        if (S.store.state.hover) S.store.set({ hover: null });
        return true;
      }
      if (k === 'Enter' && S.keyRing != null) {
        if (!e.repeat) soloRing(S.keyRing);
        return true;
      }
    }
    if (k === 'Escape') {
      if (S.scrub) { endScrub(); return true; }
      if (S.down?.kind === 'solo') S.down = null;
      if (!V.hasSelection(S.store.state.selection)) return false;
      services().actions?.select?.(V.emptySelection());
      return true;
    }
    if (k === '[' || k === ']') {                 // also ⌥è / ⌥+ on an Italian Mac keyboard
      const dir = k === '[' ? -1 : 1;
      setWindow(S.win.from + dir * S.win.len, S.win.len, { seek: true });
      return true;
    }
    if (e.shiftKey && !e.altKey && /^Digit[124]$/.test(e.code || '')) {
      setLen(Number(e.code.slice(5)));
      return true;
    }
    return false;
  },

  query(text) {
    const m = S.store.state.model;
    if (!m || !S.win || !S.grid) return false;
    const where = V.parseWhere(m, text);
    if (!where) return false;
    setWindow(where.from, S.win.len, { seek: true });
    return true;
  },
};

export default ruota;
