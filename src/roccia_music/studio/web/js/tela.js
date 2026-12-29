import { t as ui } from './lingua.js';
// Roccia MCP: TELA PIENA (piece C, contract §7.1 and §10). The whole piece as a field of lit points: one row per
// track, grouped by bus, time to the right; huge outline section words behind; the track id only under the pointer.
// Click a point to select and audition, drag it for timing. Vertical gestures
// select whole lines. Horizontal travel in empty space moves the playhead.
// Everything is drawn through G (glyph.js); G.ctx only for the clip of the section words.

import { store as globalStore, onProjectChange, TOKENS as T, hitColor } from './store.js';
import { pointInfo, cueRows, instrument, beatLabel } from './tela-note.js';
import { edit } from './model.js';
import { destination, moveLabel, previewMove } from './sposta-colpo.js';
import { voiceLabel, voiceTakes } from './linee-voce.js';
import { createVoiceLanes, voiceHit, previewClip, changeClip } from './tela-voce.js';
import * as V from './vista-geo.js';
import { openActions } from './azioni.js';
import { requests } from './azioni-mcp.js';
import {rowLabel,studioRows} from './row-refs.js';
import {editableChoices} from './azioni-edit.js';
import { createOverview, namedSections, wantsOverview } from './tela-mappa.js';

// Shown only in the "?" overlay (contract §10.1).
const HINTS = ui(
  '⇧T scegli tracce e battute · MAPPA ⇧G vai a · ⇧← → sezione · CLIC ascolta e seleziona · ⇧A azioni · ⇧CLIC aggiungi alla selezione · M spegni · CLIC sul cerchio riaccendi · CANC elimina · PUNTO ↔ sposta, tieni premuto o ⇧ per regolare in ms · TAB tieni · ESC scarta · NUMERO ↕ isola · CLIC DESTRO sul numero copia la riga per l’AI · VOCE ↔ sposta · bordi ↔ taglia · trascina sul cestino per rimuovere · ⇧ precisione in ms · VUOTO ↔ vai al tempo · ⌥CLIC forza · + − 0 F zoom',
  '⇧T choose tracks and bars · ⇧G jump to bar or section · ⇧← → section · CLICK preview and select · ⇧A actions · ⇧CLICK add to selection · M mute · CLICK ring to unmute · DEL delete · POINT ↔ move, hold or use ⇧ for ms precision · TAB keep · ESC discard · NUMBER ↕ solo · RIGHT-CLICK a row number to copy a reference for AI · VOICE ↔ move · EDGES ↔ trim · DRAG to trash to remove · ⇧ ms precision · DRAG empty space ↔ seek · ⌥CLICK force · + − 0 F zoom'
);
const TRAIL = [1, 0.85, 0.6, 0.38, 0.2];   // alpha by age in sixteenths: 0 = crema (sounding now), 1–4 = arancio
const DRAG_PX = 4;
const KEY_ZOOM = 1.8;
const SEL_SIZE = 1.15;                      // selected hits: crema and slightly bigger

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const S = {
  G: null,
  store: globalStore,
  model: null,
  grid: null,
  order: null,
  L: null,
  Lkey: '',
  voiceRowsKey: null, regions: [],
  cam: null,          // what is drawn: {s0 (first sixteenth), span (sixteenths across the grid)}
  target: null,       // where the camera is going (zoom and pan ease toward it)
  inset: 0,           // px kept free on the right for the dock, easing toward 0 or V.PANEL_INSET
  pendingBars: null,  // opts.bars at mount
  mouse: null,        // {x, y}
  hit: null,          // hit test under the mouse
  down: null,         // pointer pressed: {x, y, hit, gutter, band, shift, alt}
  drag: null,         // drag selection: {a, b, sel, rows}
  move: null,         // one onset, first a visual gesture, then an audio trial
  canvas: null,
  caption: null,
  paused: new Map(),
  lastUser: -1e9,     // last zoom/pan by hand (the camera does not follow the playhead for a moment)
  mq: null,
  unsub: [],
};

function reduced() {
  return !!(S.mq && S.mq.matches);
}

function services() {
  return S.store.services || {};
}

function selection() {
  return S.store.state.selection || V.emptySelection();
}

function select(sel) {
  services().actions?.select?.(sel);
}

function clearBin() {
  S.bin?.classList.remove('over');
  S.bin=null;
  if (S.canvas?.style) S.canvas.style.cursor='';
}

function overBin(v,e) {
  const button=services().voiceBins?.get(v.slot);
  const rect=button?.getBoundingClientRect();
  const x=e.raw?.clientX, y=e.raw?.clientY;
  const inside=v.mode==='move' && rect && x>=rect.left && x<=rect.right && y>=rect.top && y<=rect.bottom;
  if (S.bin!==button) clearBin();
  S.bin=button;
  button?.classList.toggle('over',!!inside);
  return !!inside;
}

function finishClip(v,d,e,sel) {
  const trash=overBin(v,e);
  clearBin();
  if (S.store.state.voiceRec || S.model.byId.get(v.id)!==v.track) return;
  if (!trash && (e.x<S.L.gridL-3 || e.x>S.L.gridR+3 || e.y<0 || e.y>S.L.H)) return;
  if (!trash && v.mode==='move' && v.from===0 && v.to>=S.model.bars) {
    const hit=V.hitTestTelaClamped(S.L,S.cam,e.x,e.y);
    if (hit) seekStep(hit.abs);
    return;
  }
  const part=v.track.parts[v.index];
  if (trash && v.track.parts.length===1 && v.from===part.from && v.until>=part.to-1e-9) {
    const index=voiceTakes(S.model.arr,v.id).findIndex(t=>t.stem===v.track.ref);
    if (index>=0) services().actions.deleteVoiceTake(v.id,index);
    return;
  }
  const next=previewClip(v,S.model,e.x-d.x,d.shift || e.shift);
  if (!trash && next.from===v.from && next.to===v.to) return;
  const label=trash ? ui('Rimuovi clip', 'Remove clip') : v.mode==='move' ? ui('Sposta voce', 'Move voice') : ui('Ritaglia voce', 'Trim voice');
  if (apply(label+' · '+v.id,arr=>changeClip(arr,v,trash ? null : next))) select(sel);
}

// ------------------------------------------------------------------ model, layout, camera

function publishVoiceRows(L) {
  const rows = L ? L.drafts.filter(row => row !== L.live) : [];
  if (L) {
    const voices = L.rows.filter(row => row.voice);
    voices.forEach(({ id, slot, members, y, h }) => {
      const trackIds=members.map(m=>m.id);
      const trackId=trackIds.find(id=>S.store.state.voiceRec?.trackId===id)
        || trackIds.find(id=>selection().tracks?.includes(id)) || id;
      const labelH = h >= 80 ? 22 : 0;
      rows.push({ trackId, trackIds, slot, labelH, sideGrip:L.sideGrip, inlineTake:L.inlineTake, laneTop:L.laneTop, y: y + labelH / 2, h: h - labelH, x: L.gridL });
    });
  }
  const key = JSON.stringify(rows);
  if (S.voiceRowsKey === key) return;
  S.voiceRowsKey = key;
  S.store.emit('voiceRows', rows);
}

// Keep the full time axis on a phone. Match the bottom sheet in tela9.css.
function bottomDock() {
  return S.G.w <= 680 && (S.G.h > 450 || S.G.w < 540) && !!S.panel?.classList?.contains('con-dock');
}

function ensure(m) {
  if (m !== S.model) {
    S.caption = null;
    S.voiceRowsKey = null;
    S.model = m;
    S.grid = V.songGrid(m);
    S.mapEligible = wantsOverview(m) && (S.grid.totalHits > 0 || S.grid.stems > 0);
    S.paused=new Map();
    for (const {id,cell,part} of m.arr?.meta?.roccia_pauses || []) {
      if (!S.paused.has(id)) S.paused.set(id,new Map());
      const off = S.paused.get(id);
      // A microtimed hit keeps its position even when drawn as an empty ring.
      for (const [bar,step,vel] of part?.hits || []) {
        const strength = vel * (part.vel ?? 1) * 10 ** ((part.gain_db ?? 0) / 20);
        if (!off.has(cell) || strength > off.get(cell).strength) {
          off.set(cell, { strength, offset:bar*V.SPB+step-cell });
        }
      }
    }
    S.order = V.telaOrder(m);
    S.Lkey = '';
  }
  if (S.voiceSelection!==S.store.state.selection) {
    S.voiceSelection=S.store.state.selection;
    if (S.L?.rows.some(row=>row.members?.length>1) && S.Lkey) publishVoiceRows(S.L);
  }
  const G = S.G;
  const inset = Math.round(S.inset);
  const { voiceRec: recording, voiceDrafts = [] } = S.store.state;
  const sheet = bottomDock() && !S.panel.classList.contains('con-voce') ? Math.min(224,Math.floor(G.h * .36)) : 0;
  // A short viewport uses a single-line transport. The sheet may make
  // the *canvas* short while the actual transport still has two lines.
  const tallFooter = sheet && G.w >= 540 && G.h - sheet <= 450 && S.order.some(ti => V.isVoice(m.tracks[ti]));
  const height = G.h - sheet - (tallFooter ? 36 : 0);
  const st = S.store.state;
  S.mapVisible = !!(S.guide && S.mapEligible && st.project && height >= 300 && !recording &&
    !services().api?.demo && st.version !== 'live' && !services().actions?.placingSound?.());
  const topInset = S.mapVisible ? 38 : 0;
  const key = `${G.w}x${height}x${inset}x${topInset}x${recording ? recording.slot ?? 'rec' : '-'}:${recording?.trackId ?? ''}:${voiceDrafts.map(d => d.slot).join(',')}`;
  if (key !== S.Lkey || !S.L) {
    const prevTotal = S.L ? S.L.total : null;
    // Alternative takes replace the waveform in place, never adding a third lane.
    S.L = V.telaLayout(m, G.w, height, S.order, { right: inset, topInset, recording: recording?.trackId ? null : recording, voiceDrafts });
    publishVoiceRows(S.L);
    S.Lkey = key;
    if (!S.cam || prevTotal !== S.L.total) {
      S.cam = V.fitCam(S.L.total);
      S.target = { ...S.cam };
    } else {
      S.cam = V.clampCam(S.cam, S.L.total, S.L.gridW);
      S.target = V.clampCam(S.target, S.L.total, S.L.gridW);
    }
    if (S.pendingBars) {
      S.target = V.camForBars(S.pendingBars[0], S.pendingBars[1], S.L);
      S.pendingBars = null;
    }
  }
}

function setTarget(cam, byHand = true) {
  S.target = V.clampCam(cam, S.L.total, S.L.gridW);
  if (byHand) S.lastUser = nowMs();
}

/** The dock appears with a selection: ease the free space on the right toward it. */
function easeInset(dt, st) {
  if (bottomDock()) { S.inset = 0; return; }
  const want = V.dockInset(st, S.panel);
  if (reduced() || !(dt > 0)) S.inset = want;
  else {
    S.inset += (want - S.inset) * (1 - Math.exp(-dt * 14));
    if (Math.abs(want - S.inset) < 0.5) S.inset = want;
  }
}

function animate(dt, st, now) {
  const L = S.L;
  if (S.move || S.down?.onset || S.down?.voice) return;    // keep the reference fixed under the pointer
  // While playing and zoomed in, turn the page when the playhead leaves the view (not right after a hand zoom/pan).
  if (st.playing && !services().actions?.placingSound?.() && now != null && Number.isFinite(now) && S.target.span < L.total - 0.5 && nowMs() - S.lastUser > 2500) {
    const sf = now / S.model.stepS;
    const x = V.stepToX(L, S.target, sf);
    if (x > L.gridR - L.gridW * 0.04 || x < L.gridL) setTarget({ s0: sf - S.target.span * 0.06, span: S.target.span }, false);
  }
  const c = S.cam;
  const t = S.target;
  if (reduced() || !(dt > 0)) {
    S.cam = { ...t };
    return;
  }
  const k = 1 - Math.exp(-dt * 16);
  const ls = Math.log(c.span) + (Math.log(t.span) - Math.log(c.span)) * k;
  let s0 = c.s0 + (t.s0 - c.s0) * k;
  let span = Math.exp(ls);
  if (Math.abs(span - t.span) < t.span * 1e-3 && Math.abs(s0 - t.s0) < t.span * 1e-4) { span = t.span; s0 = t.s0; }
  S.cam = { s0, span };
}

/** Cell size (sixteenths) of the layer that dominates at this zoom: what a click picks. */
function drumGrid(m) {
  if (!m) return false;
  let drums = 0;
  for (const t of m.tracks) {
    if (V.isVoice(t)) continue;
    if (t.kind !== 'sound' || t.bus !== 'drums' || ++drums > 8) return false;
  }
  return drums > 0;
}

// One cell per sixteenth at every zoom, including hit tests and the trail.
// Preserve microtiming. Only the marker size changes with screen density.
const CELL = 1;

// ------------------------------------------------------------------ drawing

function rowState(st) {
  const mute = new Set(st.mute || []);
  const solo = new Set(st.solo || []);
  return (track) => {
    const muted = !!track.mute || mute.has(track.id);
    const out = solo.size > 0 && !solo.has(track.id);
    return { alpha: muted ? 0.3 : out ? 0.22 : 1, sounding: !muted && !out };
  };
}

function drawSections(m, L, cam) {
  const secs = m.sections || [];
  if (!secs.length) return;
  const G = S.G;
  const ctx = G.ctx;
  const midY = (L.gridT + L.gridB) / 2;
  const maxSize = V.clamp((L.gridB - L.gridT) * 0.62, 40, 300);
  ctx.save();
  ctx.beginPath();
  ctx.rect(L.gridL, 0, L.gridW, L.H);
  ctx.clip();
  for (const sec of secs) {
    const x0 = V.stepToX(L, cam, sec.from * V.SPB);
    const x1 = V.stepToX(L, cam, sec.to * V.SPB);
    if (x1 < L.gridL || x0 > L.gridR) continue;
    const name = String(sec.title || sec.name || '').toUpperCase();
    if (!name) continue;
    const pad = 6;
    const w100 = G.measure(name, 100, 'title');
    if (!(w100 > 0)) continue;
    const left = Math.max(x0, L.gridL) + pad;
    const right = Math.min(x1, L.gridR) - pad;
    const size = Math.min(maxSize, (100 * (right - left)) / w100);
    if (size < 14) continue;
    G.text(left, midY, name, { font: 'title', size, outline: 1,
      color: sec.color || T.testo, alpha: sec.color ? 0.15 : 0.11 });
  }
  ctx.restore();
}

function drawTopBand(m, L, cam, st) {
  const G = S.G;
  const yN = L.gridT - 20;
  const barW = V.ppsOf(L, cam) * V.SPB;
  const starts = new Set((m.sections || []).map((s) => s.from));
  const every = barW >= 34 ? 1 : barW >= 12 ? 4 : 0;
  const inView = (x) => x >= L.gridL - 1 && x <= L.gridR - 6;
  // Leave a gap between neighbouring labels even when a short break
  // occupies just a few pixels. Section starts have priority over ticks.
  const gap = String(L.bars).length * 6 + 5;
  if (every) {
    const b0 = Math.max(0, Math.floor(cam.s0 / V.SPB));
    const b1 = Math.min(L.bars, Math.ceil((cam.s0 + cam.span) / V.SPB));
    for (let b = b0; b <= b1; b++) {
      if (b % every || starts.has(b)) continue;
      if (barW < gap && (starts.has(b-1) || starts.has(b+1))) continue;
      const x = V.stepToX(L, cam, b * V.SPB);
      if (inView(x)) G.text(x + 2, yN, String(b), { size: 8.5, spacing: 0.5, color: T.grigio3 });
    }
  }
  let last = -Infinity;
  for (const s of m.sections || []) {
    const x = V.stepToX(L, cam, s.from * V.SPB);
    if (!inView(x) || x - last < gap) continue;
    G.text(x + 2, yN, String(s.from), { size: 9, spacing: 0.5, color: T.grigio2 });
    last = x;
  }
  const loop = st.loop;
  if (Array.isArray(loop) && loop[1] > loop[0]) {
    const xa = V.stepToX(L, cam, loop[0] * V.SPB);
    const xb = V.stepToX(L, cam, loop[1] * V.SPB);
    if (xa >= L.gridL - 4 && xa <= L.gridR + 4) G.glyph(xa + 4, yN + 11, '[', T.crema, 13, 0.9);
    if (xb >= L.gridL - 4 && xb <= L.gridR + 4) G.glyph(xb - 4, yN + 11, ']', T.crema, 13, 0.9);
  }
}

function drawBuses(L, dmap) {
  const G = S.G;
  let lastY = -Infinity;
  for (const b of L.buses) {
    const anyNew = !!dmap && b.rows.some((ri) => dmap.get(L.rows[ri].id)?.isNew);
    const name = String(b.bus || '').toUpperCase().slice(0, 7);
    const y = Math.max(lastY + 11, b.y);
    if (y > L.gridB + 5) continue;
    lastY = y;
    G.text(Math.min(V.EDGE.left, L.gridL - 94), y, name, { size: 9, spacing: 1.6, color: anyNew ? T.blu : T.grigio2, alpha: anyNew ? 1 : 0.75 });
  }
}

// The entire label and handle strip is clickable. Never extend the handles into
// the note grid, even when the selection frame starts at the first bar.
function drawRowHandles({ L, sel, dmap, st }) {
  const G = S.G;
  const hover = S.mouse && !S.drag && !st.voiceRec ? V.gutterRowAt(L, S.mouse.x, S.mouse.y) : -1;
  const selected = st.pinnedRows && !S.drag?.rows ? new Set(st.pinnedRows)
    : sel?.scope === 'riga' ? new Set(sel.tracks) : null;
  const right = L.gridL - 12;
  if (L.rows.length && S.drag?.rows) {
    const title = selected.size + (selected.size === 1 ? ui(' RIGA', ' ROW') : ui(' RIGHE', ' ROWS'));
    G.text(right, L.gridT - 20, title, { align: 'right', size: 9, spacing: 1.2, color: T.arancio });
  }
  for (const [i, row] of L.rows.entries()) {
    if (row.voice && st.voiceRec) continue;
    const labelAbove = row.voice && !L.sideGrip;
    const y = labelAbove ? row.y - row.h / 2 + 12 : row.y;
    if (labelAbove) G.text(10,y,voiceLabel(row.slot),{size:11,color:row.slot===2?'#63e786':'#ff626b'});
    const chosen = selected?.has(row.id) || row.members?.some(m=>selected?.has(m.id));
    const hot = hover === i || (S.down?.gutter === i && !S.drag);
    const color = chosen ? T.arancio : hot ? T.crema : dmap?.get(row.id)?.isNew ? T.blu : T.hitO;
    // Reuse the old 30px handle. At high track counts label every nth
    // line, and always reveal the precise number on hover.
    const stride = Math.ceil(11 / Math.max(1,row.h));
    if (!hot && stride>1 && hover>=0 && Math.abs(y-L.rows[hover].y)<11) continue;
    const show = hot || i%stride===0;
    if (hot || chosen) {
      const band = hot ? 17 : Math.min(row.h,18);
      G.rect(right-27,y-band/2,31,band,color,hot ? .18 : .10);
    }
    if (show) {
      if (hot && stride>1) G.rect(right-26,y-7,29,14,T.nero);
      G.text(right,y,rowLabel(i+1),{align:'right',size:10,spacing:.55,
        color:hot||chosen ? color : row.voice ? row.slot===2?'#63e786':'#ff626b' : T.testo2,
        alpha:hot||chosen ? 1 : .86});
    } else {
      G.rect(right-7,y-.5,7,1,color);
    }
  }
}

// The largest aggregate has sixteen steps. Check that window rather than
// scanning every silenced event on the track for each frame or pointer move.
function hasPause(off, start, cs) {
  if (off) for (let k=start; k<start+cs; k++) if (off.has(k)) return true;
  return false;
}

function drawLayer(cs, ctx) {
  const { L, cam, grid, dmap, state, p, sel } = ctx;
  const G = S.G;
  const cw = p * cs;
  const size = V.glyphSize(L.rowH, cw);
  // Keep a sparse onset legible even when a sixteenth takes less than a
  // pixel. Timing and hit tests still use the original ungrouped cells.
  const hitSize = p >= 3 ? size : S.mapVisible && L.rowH >= 6 ? Math.max(1.25,p) : p;
  const c0 = Math.max(0, Math.floor(cam.s0 / cs));
  const c1 = Math.min(Math.ceil(L.total / cs), Math.ceil((cam.s0 + cam.span) / cs) + 1);
  const compact = drumGrid(S.model) && cs === 1;
  const emptyA = compact ? 1 : cs === 1 ? V.smooth((p - 8) / 6) * 0.9 : 0;
  const dotDy = -size * 0.18;                                      // '.' sits on the baseline: lift it to the row
  const selIdx = V.selCells(sel, cs);
  for (const row of L.rows) {
    if (row.voice) continue;
    const track = S.model.tracks[row.ti];
    const ra = state(track).alpha;
    if (ra <= 0.01) continue;
    const tg = grid.tracks[row.ti];
    const agg = V.aggregate(tg, cs);
    const dg = dmap ? dmap.get(row.id) : null;
    const dag = dg ? V.diffAgg(dg, cs) : null;
    const allBlue = !!dg?.isNew;
    const selSet = selIdx ? selIdx.get(row.id) : null;
    const paused=S.paused.get(row.id);
    const y = row.y;
    for (let c = c0; c < c1; c++) {
      const v = agg.vel[c];
      const offset = cs === 1 ? (v ? tg.offsets?.[c] : paused?.get(c)?.offset) : 0;
      const x = L.gridL + ((c + 0.5) * cs + (offset || 0) - cam.s0) * p;
      if (x < L.gridL - 2 || x > L.gridR + 2) continue;
      if (hasPause(paused,c*cs,cs)) {
        G.ring(x,y,Math.max(3,Math.min(8,size*.36)),T.crema,(v ? .45 : .76)*ra);
        if (!v) continue;
      }
      if (v > 0) {
        if (selSet && selSet.has(c)) {
          G.hit(x, y, v, T.crema, size * SEL_SIZE, Math.max(0.5, ra));
          continue;
        }
        const blue = allBlue || (dag && dag.added[c]);
        const a = ra * tg.alpha * V.countAlpha(agg.cnt[c], cs);
        const ink = blue ? T.blu : hitColor(v);
        G.hit(x,y,v,ink,hitSize,a);
      } else if (dag && dag.removed[c] > 0) {
        G.glyph(x, y, '·', T.blu, size, 0.35 * ra);
      } else if (compact && track.kind === 'sound') {
        G.glyph(x, y, '·', c % 4 ? T.grigio3 : T.grigio2, c % 4 ? 12 : 16, ra);
      } else if (emptyA > 0 && c % 4 === 0) {
        G.glyph(x, y + dotDy, '.', T.grigio3, size * 0.9, ra * emptyA);
      }
    }
  }
}

function drawPlayhead(now, ctx, cs) {
  const { L, cam, grid, state, p, st } = ctx;
  if (now == null || !Number.isFinite(now) || now < 0) return;
  const G = S.G;
  const sf = now / S.model.stepS;
  const cur = Math.floor(sf + 1e-6);
  if (cur >= L.total) return;
  // Keep the transport distinct from note glyphs.
  const xph = V.stepToX(L, cam, sf);
  if (xph >= L.gridL && xph <= L.gridR) {
    const x=Math.round(xph)+.5;
    G.line(x,L.gridT-5,x,L.gridB,T.crema,st.playing ? .48 : .35);
    G.line(x-3,L.gridT-8,x,L.gridT-5,T.crema,.9);
    G.line(x+3,L.gridT-8,x,L.gridT-5,T.crema,.9);
  }
  // The hits sounding now in crema, the last four sixteenths in a fading arancio trail.
  const trail = st.playing && !reduced() ? 4 : 0;
  const size = V.glyphSize(L.rowH, p * cs);
  for (const row of L.rows) {
    if (row.voice) continue;
    const track = S.model.tracks[row.ti];
    if (!state(track).sounding) continue;
    const tg = grid.tracks[row.ti];
    const agg = V.aggregate(tg, cs);
    for (let k = trail; k >= 0; k--) {
      const si = cur - k;
      if (si < 0 || !(tg.vel[si] > 0)) continue;
      const c = Math.floor(si / cs);
      const x = L.gridL + ((c + 0.5) * cs + (cs === 1 ? tg.offsets?.[c] || 0 : 0) - cam.s0) * p;
      if (x < L.gridL - 2 || x > L.gridR + 2) continue;
      const v = cs === 1 ? tg.vel[si] : agg.vel[c];
      G.hit(x, row.y, v, k ? T.arancio : T.crema, k ? size : size * 1.12, TRAIL[k]);
    }
  }
}

function frameLines(x0, x1, y0, y1, alpha) {
  const G = S.G;
  const c = T.crema;
  const a = Math.round(x0) + 0.5;
  const b = Math.round(x1) - 0.5;
  const t = Math.round(y0) + 0.5;
  const d = Math.round(y1) - 0.5;
  G.line(a, t, b, t, c, alpha * 0.28);
  G.line(a, d, b, d, c, alpha * 0.28);
  G.line(a, t, a, d, c, alpha * 0.28);
  G.line(b, t, b, d, c, alpha * 0.28);
  const k = Math.min(7, (b - a) / 3, (d - t) / 3);
  G.line(a, t, a + k, t, c, alpha); G.line(a, t, a, t + k, c, alpha);
  G.line(b, t, b - k, t, c, alpha); G.line(b, t, b, t + k, c, alpha);
  G.line(a, d, a + k, d, c, alpha); G.line(a, d, a, d - k, c, alpha);
  G.line(b, d, b - k, d, c, alpha); G.line(b, d, b, d - k, c, alpha);
}

/** Frame a zone. Whole rows use the margin handles and selected hits use drawLayer. */
function drawSelection(st, L, cam) {
  const sel = S.drag ? S.drag.sel : st.selection;
  if (!sel) return;
  const G = S.G;
  const hasT = Array.isArray(sel.tracks) && sel.tracks.length > 0;
  const hasB = Array.isArray(sel.bars) && sel.bars[1] > sel.bars[0];
  if (sel.scope === 'riga') return;
  if (sel.scope === 'colpo' || sel.scope === 'colpi') return;
  if (!hasT && !hasB) return;
  if (sel.scope === 'zona' && sel.cell && !sel.hits?.length) {
    const { track, bar, step } = sel.cell;
    const row = L.rows.find(r => r.id === track);
    const x = V.stepToX(L, cam, bar * V.SPB + step + 0.5);
    if (row && x >= L.gridL && x <= L.gridR) G.line(x, row.y - 7, x, row.y + 7, T.crema, 2, 1);
    return;
  }
  // 'zona', or an older selection without a scope: the frame.
  let x0 = hasB ? V.stepToX(L, cam, sel.bars[0] * V.SPB) : L.gridL - 6;
  let x1 = hasB ? V.stepToX(L, cam, sel.bars[1] * V.SPB) : L.gridR + 6;
  x0 = Math.max(x0, L.gridL - 6);
  x1 = Math.min(x1, L.gridR + 6);
  if (x1 <= x0 + 1) return;
  for (const [ra, rb] of V.rowRuns(L, hasT ? sel.tracks : null)) {
    const y0 = L.rows[ra].y - L.rows[ra].h / 2 - 2;
    const y1 = L.rows[rb].y + L.rows[rb].h / 2 + 2;
    frameLines(x0 - 2, x1 + 2, y0, y1, S.drag ? 0.8 : 0.6);
  }
}

// Keep the tooltip inside the canvas and away from the dot and the dock.
function drawLabel(L, x, y, title, detail, pinned) {
  const G = S.G;
  const max = Math.max(50, L.gridR - 28);
  function fit(text, size) {
    if (G.measure(text, size) <= max) return text;
    return text.slice(0, Math.max(1, Math.floor(max / G.measure('M',size)) - 1)) + '…';
  }
  title = fit(title, 14);
  detail = fit(detail || '', 10);
  const w = Math.max(G.measure(title,14), G.measure(detail,10)) + 18;
  const h = detail ? 42 : 26;
  const left = V.clamp(x - w/2, 4, L.gridR - w);
  const top = y < V.EDGE.top + h + 14 ? y + 14 : y - 14 - h;
  G.rect(left, top, w, h, pinned ? T.crema : T.nero, pinned ? 1 : .96);
  if (!pinned) G.rect(left,top,2,h,T.crema);
  G.text(left + 9, top + 13, title, { size:14, color: pinned ? T.nero : T.crema });
  if (detail) G.text(left + 9, top + 31, detail, { size:10, color: pinned ? T.grigio3 : T.testo2 });
}

// The caption follows the selected point while the grid makes room for
// the dock. A stem may gain its written pitch on the very next frame.
function drawCaption({ L, cam, st }) {
  const c = S.caption;
  if (!c || st.selection !== c.selection || nowMs() >= c.until) return false;
  const x = V.stepToX(L, cam, c.step);
  const row = L.rows[c.h.row];
  if (!row || row.id !== c.h.id || x < L.gridL || x > L.gridR) return false;
  const track = S.model.tracks[c.h.ti];
  const info = c.cs ? pointInfo(S.store, track, c.step - c.cs/2, c.cs) : null;
  drawLabel(L, x, row.y, info?.name ?? instrument(track), c.label || info?.detail, true);
  return true;
}

// A sound placed from the library inherits a whole phrase. Show the area
// that supplies its notes rather than implying it adds one arbitrary pitch.
function drawPlacement({ L, cam }, placement) {
  const G = S.G;
  if (placement.range) {
    const {bars,id}=placement.range;
    const y=L.gridT-30;
    G.rect(L.gridL,L.gridT,L.gridW,L.gridB-L.gridT,T.nero,.52);
    G.rect(L.gridL,y,L.gridW,28,T.arancio,.08);
    const step=Math.max(1,Math.ceil(5*L.bars/L.gridW));
    for (let b=0;b<L.bars;b+=step) {
      const x=V.stepToX(L,cam,b*V.SPB);
      G.line(x,y+(b%4 ? 21 : 16),x,y+27,T.arancio,.64);
    }
    G.line(L.gridL,y+27,L.gridR,y+27,T.arancio,.7);
    const row=L.rows.find(r=>r.id===id);
    if (row) G.line(L.gridL,row.y,L.gridR,row.y,T.arancio,.45);
    if (bars) {
      const x=V.stepToX(L,cam,bars[0]*V.SPB);
      const end=V.stepToX(L,cam,bars[1]*V.SPB);
      G.rect(x,y,end-x,28,T.arancio,.42);
      G.rect(x,y+25,end-x,3,T.arancio,1);
      const text=bars[1]===bars[0]+1 ? String(bars[0]) : bars[0]+'–'+(bars[1]-1);
      const w=G.measure(text,11,'mono')+14;
      const left=V.clamp((x+end-w)/2,L.gridL,L.gridR-w);
      G.rect(left,y,w,22,T.arancio,1);
      G.text(left+w/2,y+11,text,{align:'center',size:11,color:T.nero});
      if (row) G.rect(x,row.y-row.h/2,end-x,row.h,T.arancio,.4);
    }
    return;
  }
  const h = S.mouse && S.hit;
  const trial = placement.proposal;
  // Leave the audible version visible even while exploring another row.
  const source = trial && L.rows.find(r => r.id === trial.source);
  if (source && trial.notes && !placement.comparing) {
    const size = V.clamp(V.ppsOf(L, cam) * 1.5, 6, Math.min(16, source.h));
    for (const note of trial.notes) {
      const x = V.stepToX(L, cam, note.bar * V.SPB + note.step + .5);
      if (x >= L.gridL && x <= L.gridR) G.hit(x, source.y, note.vel, T.blu, size);
    }
  }
  const row = h ? L.rows[h.row] : source;
  if (!row) return;
  const section = h ? V.sectionAt(S.model, h.bar) : trial;
  const from = (section?.from ?? h.bar) * V.SPB;
  const to = (section?.to ?? h.bar + 1) * V.SPB;
  const left = Math.max(L.gridL, V.stepToX(L, cam, from));
  const right = Math.min(L.gridR, V.stepToX(L, cam, to));
  if (right <= left) return;
  const height = Math.min(row.h, 32);
  const y = row.y - height / 2;
  G.rect(left, y, right - left, height, T.blu, .2);
  frameLines(left, right, y, y + height, .9);
  if (h) V.drawName(G, S.mouse.x, S.mouse.y, row.id, V.placementLabel(S.model,row.id,h.bar,trial), T.blu);
}

function drawHover(ctx) {
  const { L, cam, grid, p } = ctx;
  const G = S.G;
  if (!S.mouse) return;
  if (S.drag) {
    if (S.drag.voice) {
      const { track, preview, mode, trash } = S.drag.voice;
      if (trash) return;
      const seconds = (mode==='right' ? preview.to : preview.from) * S.model.barS;
      V.drawName(G,S.mouse.x,S.mouse.y,track.id,seconds.toFixed(3) + ' s', T.arancio);
    } else if (S.drag.seek!=null) {
      const x=V.stepToX(L,ctx.cam,S.drag.seek);
      G.line(x,L.gridT,x,L.gridB,T.crema,.8);
      V.drawName(G,x,S.mouse.y,beatLabel(S.drag.seek));
    }
    return;
  }
  const h = S.hit;
  if (!h) {
    const gr = V.gutterRowAt(L, S.mouse.x, S.mouse.y);
    if (gr >= 0 && !ctx.st.voiceRec) {
      const name = '#'+rowLabel(gr+1)+' '+(L.rows[gr].members || [L.rows[gr]]).map(t=>t.id).join(' + ');
      const sub = (ctx.st.pinnedRows ? 'SOLO · CLIC AGGIUNGI O TOGLI' : 'SOLO · TRASCINA ↕')+'   CLIC DESTRO · COPIA PER L’AI';
      const x = L.gridL;
      const y = L.gridT - 20;
      const size = 10;
      const max = Math.max(1, Math.floor((L.gridW - 16) / 7));
      const text = name.length + sub.length + 3 <= max ? name + '   ' + sub : name.slice(0, max);
      G.rect(x, y - 8, Math.min(L.gridW, G.measure(text, size) + 12), 16, T.nero);
      G.text(x + 4, y, text, { size, color: T.crema });
    }
    return;
  }
  const track = S.model.tracks[h.ti];
  const row = L.rows[h.row];
  if (row.voice && voiceHit(S.regions,S.mouse.x,S.mouse.y)) return;
  const cs = CELL;
  const start = Math.floor(h.abs / cs) * cs;
  const tg = grid.tracks[h.ti];
  const v = V.aggregate(tg,cs).vel[start/cs];
  const off = S.paused.get(h.id);
  const paused = hasPause(off,start,cs);
  const offset = cs === 1 ? (v ? tg.offsets?.[start] : off?.get(start)?.offset) : 0;
  const x = V.stepToX(L,cam,start + cs/2 + (offset || 0));
  if (paused && !v) {
    drawLabel(L,x,row.y,instrument(track),'Spento · clic per riaccendere',false);
    return;
  }
  if (cs === 1 && track.kind === 'sound' && v > 0) {
    G.hit(x, row.y, v, T.crema, V.glyphSize(L.rowH,p) * 1.1, 0.55);
  }
  if (!row.voice && (track.kind === 'stem' ? track.active?.[h.bar] : v)) {
    const info = pointInfo(S.store, track, start, cs);
    const detail = paused ? info.detail + ui(' · + per vedere i colpi spenti', ' · + to see muted hits') : info.detail;
    drawLabel(L, x, row.y, info.name, detail, false);
    return;
  }
  drawLabel(L, S.mouse.x, row.y, instrument(track), beatLabel(h.abs), false);
}

// Preserve the original point on the grid until confirmation. For fine
// adjustments the target may sit inside the ring; the caption gives exact ms.
function drawMove({ L, cam, p }) {
  const { hit, from, to, fine, trial, vel } = S.move;
  const row = L.rows[hit.row];
  if (!row || row.id !== hit.id) return;
  const cs = CELL;
  const origin = cs === 1 ? from + .5 : (Math.floor(Math.round(from) / cs) + .5) * cs;
  const x = V.stepToX(L, cam, origin);
  const end = V.clamp(V.stepToX(L, cam, origin + to - from), L.gridL, L.gridR);
  const size = V.glyphSize(row.h, p * cs);
  S.G.ring(x, row.y, Math.max(5, size / 2), T.crema, .9);
  S.G.line(x, row.y, end, row.y, T.arancio, .8);
  S.G.hit(end, row.y, vel, T.arancio, Math.max(13, size), 1);
  drawLabel(L, end, row.y, moveLabel(S.model, hit, from, to),
    trial ? 'IN PROVA · TAB TIENI · ESC SCARTA' : fine ? 'REGOLAZIONE FINE' : '⇧ PER REGOLARE IN MILLISCONDI', true);
}

function finishMove(keep = false) {
  const move = S.move;
  if (!move) return;
  S.move = S.down = null;
  move.controls?.remove();
  if (S.canvas?.style) S.canvas.style.cursor = '';
  move.trial?.finish(keep);
}

function auditionMove() {
  const m = S.move;
  m.trial = previewMove(S.store, m.hit, m.from, m.to);
  if (!m.trial) return finishMove();
  if (!S.canvas?.parentNode || typeof document === 'undefined') return;
  const controls = m.controls = document.createElement('div');
  controls.className = 'mix-prova prova-colpo';
  for (const [label, key] of [[ui('Tieni · Tab', 'Keep · Tab'), 'Tab'], [ui('Scarta · Esc', 'Discard · Esc'), 'Escape']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-keyshortcuts', key);
    b.onclick = () => finishMove(key === 'Tab');
    controls.append(b);
  }
  S.canvas.parentNode.appendChild(controls);
}

// ------------------------------------------------------------------ interaction

function setHover(h) {
  const cur = S.store.state.hover;
  if (!h) {
    if (cur) S.store.set({ hover: null });
    return;
  }
  if (cur && cur.track === h.id && cur.bar === h.bar && cur.step === h.step) return;
  S.store.set({ hover: { track: h.id, bar: h.bar, step: h.step } });
}

function apply(label, fn) {
  const A = services().actions;
  if (!A || typeof A.apply !== 'function') return false;
  return A.apply(label, fn) !== null;
}

function seekStep(step) {
  if (S.store.state.voiceRec) return;
  const sel=selection();
  if (sel.scope==='zona' || sel.bars && !sel.scope) select(V.emptySelection());
  services().audio?.seekBar?.(step/V.SPB);
}

function caption(h, step, label, cs = null) {
  S.caption = { h, step, label, cs, selection: selection(), until: nowMs() + 1800 };
}

function cycleVel(h, note) {
  if (!edit || typeof edit.setHitVel !== 'function') return;
  const v = S.grid.tracks[h.ti].vel[h.abs];
  if (!(v > 0)) return;
  const nx = V.nextVel(v);
  apply(`${h.id}: ${nx.label}`, (arr) => edit.setHitVel(arr, h.id, h.bar, h.step, nx.vel));
  services().audio?.playHit?.(h.id, nx.vel, note);
}

function isolateRows(sel) {
  if (!cueRows(S.store, S.grid, sel)) return;
  const quick=services().actions?.quickSolo;
  if (quick) quick(sel, true);
  else select(sel);
}

function click(d) {
  const L = S.L;
  const sel = selection();
  if (d.band >= 0) {                                   // the band of bar numbers: jump there
    seekStep(d.band*V.SPB);
    return;
  }
  if (d.gutter >= 0) {                                 // the margin of a row: the whole line
    const row=L.rows[d.gutter];
    const ids=row.members?.map(m=>m.id) || [row.id];
    const keep=S.store.state.pinnedRows || (d.shift && sel.scope==='riga' ? sel.tracks : []);
    const remove=ids.every(id=>keep.includes(id));
    isolateRows(V.selRows(remove ? keep.filter(id=>!ids.includes(id)) : [...keep,...ids]));
    return;
  }
  const h = d.hit;
  if (!h) {
    if (V.hasSelection(sel)) select(V.emptySelection());
    return;
  }
  const track = S.model.tracks[h.ti];
  const cs = CELL;
  const cell = Math.floor(h.abs / cs);
  const center = (cell + 0.5) * cs;
  if (L.rows[h.row].voice) {
    select(d.shift ? V.selToggleRow(sel, h.id) : V.selRows([h.id]));
    return;
  }
  if (track.kind === 'stem') {
    if (!d.shift && !d.alt && track.active && !track.active[h.bar]) {
      seekStep(h.abs);
      return;
    }
    select(d.shift ? V.selToggleRow(sel,h.id) : V.selRows([h.id]));
    caption(h, center, null, cs);
    return;
  }
  const hits = V.hitsInCell(S.grid, S.model, h.ti, cell, cs);
  const paused=S.paused.get(h.id);
  // A filled dot selects only audible hits, even if it also covers rests.
  // Restoring is an edit and belongs exclusively to an empty ring.
  if (!hits.length && !d.shift && !d.alt && hasPause(paused,cell*cs,cs)) {
    const cells=[];
    for (let k=cell*cs;k<(cell+1)*cs;k++) if (paused.has(k)) cells.push(k);
    apply(h.id+': riaccendi',arr=>edit.pauseHits(arr,h.id,cells,true));
    select(V.emptySelection());
    return;
  }
  if (!hits.length) {
    if (!d.alt && !d.shift) seekStep(h.abs);
    return;
  }
  const { event, note } = pointInfo(S.store, track, cell * cs, cs);
  if (cs === 1 && d.alt) { cycleVel(h, note); return; }
  select(d.shift ? V.selToggleHits(sel, hits) : V.selHits(hits));
  if (d.shift || !event) return;
  caption(h, center, null, cs);
  if (!S.store.state.playing) services().audio?.playHit?.(h.id, event.vel, note);
}

function anchorX() {
  const L = S.L;
  if (S.mouse && S.mouse.x >= L.gridL && S.mouse.x <= L.gridR) return S.mouse.x;
  const now = S.store.clock ? S.store.clock() : null;
  if (now != null && Number.isFinite(now)) {
    const x = V.stepToX(L, S.target, now / S.model.stepS);
    if (x >= L.gridL && x <= L.gridR) return x;
  }
  return L.gridL + L.gridW / 2;
}

function zoomToBars(from, to) {
  setTarget(V.camForBars(from, to, S.L));
}

function onWheel(e) {
  const L = S.L;
  const wx = Number(e.deltaX ?? e.dx ?? 0) || 0;
  const wy = Number(e.deltaY ?? e.dy ?? 0) || 0;
  const ctrl = !!(e.ctrl || e.ctrlKey);
  if (!ctrl && (e.shift || Math.abs(wx) > Math.abs(wy))) {
    const d = Math.abs(wx) > Math.abs(wy) ? wx : wy;
    setTarget(V.panCam(S.target, d, L));
    return;
  }
  if (!wy) return;
  const f = V.clamp(Math.exp(-wy * (ctrl ? 0.012 : 0.0022)), 0.5, 2);
  const x = e.x >= L.gridL && e.x <= L.gridR ? e.x : L.gridL + L.gridW / 2;
  setTarget(V.zoomCam(S.target, f, x, L));
}

// One bounded bitmap for dense note grids. Voice lanes remain interactive:
// only during recording can the other voice be part of the background.
let backing = null;
function paintBacking(ctx, envelopesChanged) {
  const {st,L,cam,sel,dmap,grid} = ctx;
  const {canvas,ctx:g} = S.G;
  const recording = !!st.voiceRec;
  const dense = grid.totalHits >= 512 || grid.n * L.rows.length >= 4096;
  const cacheable = (recording || dense) && canvas?.width && canvas.height && g?.drawImage &&
    canvas.width * canvas.height <= 6500000 && typeof document !== 'undefined';
  const key = cacheable && [S.model,L,cam.s0,cam.span,st.mute,st.solo,st.loop,st.diff,recording,
    recording || sel?.hits?.length ? sel : null,st.project?.p,canvas.width,canvas.height,
    document.fonts?.status,document.fonts?.ready];
  if (!cacheable) backing = null;
  if (backing && !backing.dirty && !envelopesChanged && key.every((v,i)=>backing.key[i]===v)) {
    g.save();
    g.setTransform(1,0,0,1,0,0);
    g.drawImage(backing.image,0,0);
    g.restore();
    return recording;
  }
  const m = S.model, G = S.G;
  drawSections(m, L, cam);
  drawTopBand(m, L, cam, st);
  if (drumGrid(m)) {
    for (const row of L.rows) if (!row.voice) G.text(Math.min(V.EDGE.left, L.gridL - 94), row.y, row.id.toUpperCase().slice(0, 8),
      { size: 10, spacing: 1, color: dmap?.get(row.id)?.isNew ? T.blu : T.testo2 });
  } else drawBuses(L, dmap);
  drawLayer(CELL, ctx);
  if (!cacheable) return false;
  // Capture on the first settled frame, never at every step of a zoom,
  // pan or dock animation. Reuse the same allocation after the transition.
  if (!recording && (cam.s0 !== S.target.s0 || cam.span !== S.target.span || !Number.isInteger(S.inset))) {
    if (backing) backing.dirty = true;
    return false;
  }
  if (recording) S.drawVoices(G, ctx, m, services(), null, null, 'backing');
  const image = backing?.image || document.createElement('canvas');
  if (image.width !== canvas.width) image.width = canvas.width;
  if (image.height !== canvas.height) image.height = canvas.height;
  const copy = image.getContext('2d',{alpha:false});
  if (copy?.drawImage) {
    copy.drawImage(canvas,0,0);
    backing = { image,key };
  } else backing = null;
  return recording;
}

// ------------------------------------------------------------------ the view

// Pick by name even when many sixteenths land in the same screen pixel.
// The dialog is a draft. Only the submit button updates the actual selection.
function openSelection() {
  const { model, project, voiceRec, view } = S.store.state;
  if (!model?.tracks.length || voiceRec || view !== 'tela' || S.move || S.down ||
      services().actions?.placingSound?.() || document.querySelector('dialog[open]')) return;
  const sel = selection();
  const dialog = document.createElement('dialog');
  dialog.className = 't9-picker';
  dialog.setAttribute('aria-labelledby','t9-title');
  dialog.innerHTML = `
    <form>
      <header><h2 id="t9-title">${ui('Tracce e battute', 'Tracks and bars')}</h2>
        <button type="button" class="t9-close" aria-label="${ui('Chiudi', 'Close')}">×</button></header>
      <div class="t9-search">
        <input type="search" placeholder="${ui('Cerca traccia o gruppo', 'Find track or group')}" aria-label="${ui('Cerca traccia o gruppo', 'Find track or group')}">
        <button type="button" class="t9-all">${ui('Tutte', 'All')}</button>
        <button type="button" class="t9-clear">${ui('Nessuna', 'None')}</button>
      </div>
      <div class="t9-list" role="group" aria-label="${ui('Tracce', 'Tracks')}"></div>
      <div class="t9-time">
        <label class="t9-toggle"><input type="checkbox">${ui('Solo alcune battute', 'Limit to bars')}</label>
        <select aria-label="${ui('Seleziona una sezione', 'Choose a section')}" hidden><option value="">${ui('Sezione…', 'Section…')}</option></select>
      </div>
      <div class="t9-range">
        <label>${ui('Inizio', 'Start')} <input type="number" step="1" min="0" required></label>
        <label>${ui('Fine esclusa', 'End (exclusive)')} <input type="number" step="1" min="1" required></label>
      </div>
      <p class="t9-detail" role="status"></p>
      <footer><button type="button" class="t9-cancel">${ui('Annulla', 'Cancel')}</button>
        <button type="submit">${ui('Seleziona', 'Select')}</button></footer>
    </form>`;
  const find = name => dialog.querySelector(name);
  const list = find('.t9-list');
  const search = find('input[type=search]');
  const subset = find('.t9-toggle input');
  const range = find('.t9-range');
  const [from,to] = range.querySelectorAll('input');
  const span = sel.bars || (sel.hits?.length ? V.selBarsSpan(sel,model) : null);
  const bars = Math.max(1, Math.ceil(model.bars));
  subset.checked = !!span;
  from.max = bars - 1;
  to.max = bars;
  from.value = span ? Math.floor(span[0]) : 0;
  to.value = span ? Math.ceil(span[1]) : bars;
  const section = find('select');
  const sections = namedSections(model);
  section.hidden = !sections.length;
  sections.forEach((s,i) => {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = s.title || s.name;
    section.append(option);
  });
  const rows = studioRows(model).flatMap(row => row.tracks.map(({id,bus}) => {
    const item = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !!sel.tracks?.includes(id);
    const number = document.createElement('small');
    number.textContent = rowLabel(row.number);
    const name = document.createElement('span');
    name.textContent = id;
    const group = document.createElement('small');
    group.textContent = bus || '';
    item.append(box,number,name,group);
    list.append(item);
    return {item,box,id,searchText:[number.textContent,id,bus].join(' ').toLowerCase()};
  }));
  const none = document.createElement('p');
  none.textContent = ui('Nessuna traccia trovata.', 'No tracks found.');
  list.append(none);
  const chosen = () => rows.filter(row => row.box.checked).map(row => row.id);
  function refresh() {
    const q = search.value.trim().toLowerCase();
    for (const {item,searchText} of rows) item.hidden = !searchText.includes(q);
    none.hidden = rows.some(row => !row.item.hidden);
    find('.t9-all').disabled = find('.t9-clear').disabled = !none.hidden;
    const index = subset.checked ? sections.findIndex(s=>s.from === from.valueAsNumber && s.to === to.valueAsNumber) : -1;
    section.value = index < 0 ? '' : String(index);
    range.hidden = from.disabled = to.disabled = !subset.checked;
    const n = chosen().length;
    const len = to.valueAsNumber - from.valueAsNumber;
    const invalid = subset.checked && (!from.validity.valid || !to.validity.valid || !(len > 0));
    const duration = subset.checked ? len + (len === 1 ? ui(' battuta', ' bar') : ui(' battute', ' bars')) : ui('tutto il brano', 'whole song');
    const outside = rows.filter(row => row.box.checked && row.item.hidden).length;
    const details = outside ? ' · ' + outside + ui(' fuori filtro', ' hidden by filter') : sel.hits?.length ? ui(' · tutti i colpi', ' · all hits') : '';
    find('.t9-detail').textContent = invalid ? ui('Indica inizio e fine in ordine, da 0 a ', 'Enter start and end in order, from 0 to ') + bars + '.'
      : !n ? ui('Scegli una o più tracce.', 'Choose one or more tracks.') : n + (n === 1 ? ui(' traccia', ' track') : ui(' tracce', ' tracks')) + ' · ' + duration + details;
    find('button[type=submit]').disabled = !n || invalid;
  }
  for (const [control,value] of [['.t9-all',true],['.t9-clear',false]]) {
    find(control).onclick = () => {
      for (const row of rows) if (!row.item.hidden) row.box.checked = value;
      refresh();
    };
  }
  const off = S.store.on('change', keys => {
    if (keys.some(k => ['project','model','view','voiceRec','selection'].includes(k))) close();
  });
  function close() {
    off();
    if (dialog.open) dialog.close();
    dialog.remove();
    S.closePicker = null;
  }
  S.closePicker = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.onclose = () => { if (dialog.isConnected) close(); };
  find('.t9-cancel').onclick = find('.t9-close').onclick = close;
  section.oninput = () => {
    const chosenSection = sections[section.value];
    if (!chosenSection) return;
    subset.checked = true;
    from.value = chosenSection.from;
    to.value = chosenSection.to;
  };
  find('form').oninput = refresh;
  find('form').onsubmit = e => {
    e.preventDefault();
    if (find('button[type=submit]').disabled || model !== S.store.state.model || project !== S.store.state.project) return;
    const ids = chosen();
    const next = subset.checked
      ? V.selZone(V.songGrid(model),model,ids,[from.valueAsNumber,to.valueAsNumber])
      : V.selRows(ids);
    close();
    select(next);
  };
  refresh();
  document.body.append(dialog);
  dialog.showModal();
  (rows.length > 8 ? search : rows[0].box).focus();
}

const GUIDE_KEY = 'roccia.tela.guida';
function mountGuide() {
  S.guide?.remove();
  S.guide = null;
  if (!S.canvas?.parentNode || typeof document === 'undefined' || !document.body?.append) return;
  const guide = document.createElement('div');
  guide.className = 't9-guide';
  guide.setAttribute('role','group');
  guide.setAttribute('aria-label',ui('Tracce e battute', 'Tracks and bars'));
  guide.hidden = true;
  guide.onkeydown = e => {
    if (e.key === 'Tab' || e.key === ' ' && e.target.tagName === 'BUTTON') e.stopPropagation();
  };
  guide.innerHTML = `
    <div class="t9-help">
      <span></span><button type="button" aria-label="${ui('Nascondi suggerimento', 'Dismiss tip')}">×</button>
    </div>
    <div class="t9-empty">
      <strong>${ui('Da dove vuoi iniziare?', 'Where do you want to start?')}</strong>
      <div><button type="button" class="t9-idea punto-rec">${ui('Idea a voce', 'Voice idea')}</button>
        <button type="button" class="t9-library">${ui('Libreria suoni', 'Sound library')}</button>
        <button type="button" class="t9-voice">${ui('+ Voce', '+ Voice')}</button></div>
    </div>`;
  const overview = createOverview(guide,S.store,setTarget);
  const tip = guide.querySelector('.t9-help');
  const empty = guide.querySelector('.t9-empty');
  const voice = guide.querySelector('.t9-voice');
  let done = false;
  try { done = localStorage.getItem(GUIDE_KEY) === '1'; } catch {}
  function dismiss() {
    tip.hidden = done = true;
    try { localStorage.setItem(GUIDE_KEY,'1'); } catch {}
  }
  tip.querySelector('button').onclick = dismiss;
  guide.querySelector('.t9-library').onclick = () => services().actions?.openView('costellazione');
  voice.onclick = () => services().actions?.addVoice();
  const idea = guide.querySelector('.t9-idea');
  idea.onclick = () => services().actions?.recordIdea();
  let hasRows = false;
  let prevTip = '';
  S.guide = {
    hide() { overview.hide(); guide.hidden = true; },
    remove() { overview.hide(); guide.remove(); },
    key: overview.key,
    draw(st,L,blank,placement,now) {
      const hide = !!(placement || st.voiceRec || S.drag || S.move || !st.model || !st.project);
      if (guide.hidden !== hide) guide.hidden = hide;
      if (!hide && S.mapVisible) overview.draw(L,S.grid,S.cam,S.target,now);
      else overview.hide();
      if (hide) return;
      if (hasRows !== !!L.rows.length) {
        hasRows = !!L.rows.length;
        if (hasRows) guide.setAttribute('aria-keyshortcuts','Shift+T');
        else guide.removeAttribute('aria-keyshortcuts');
      }
      const showEmpty = blank && !S.paused.size && st.version !== 'live' && !st.selection?.scope;
      if (empty.hidden !== !showEmpty) empty.hidden = !showEmpty;
      if (showEmpty) {
        const hideVoice = !!services().api?.demo || !services().actions?.addVoice;
        if (voice.hidden !== hideVoice) voice.hidden = hideVoice;
        const hideIdea = hideVoice || !services().actions?.recordIdea;
        if (idea.hidden !== hideIdea) idea.hidden = hideIdea;
      }
      if (!done && st.selection?.scope && !services().api?.demo) dismiss();
      const showTip = !done && !blank && !st.playing && !services().api?.demo &&
        !st.quickSolo && !L.drafts.length && st.version !== 'live' && L.gridT >= (S.mapVisible ? 191 : 153);
      if (tip.hidden !== !showTip) tip.hidden = !showTip;
      if (showTip) {
        const text = S.grid.totalHits ? ui('Tocca un punto per ascoltarlo e modificarlo.', 'Tap a point to hear and edit it.') : ui('Tocca un’onda per selezionare la traccia.', 'Tap a waveform to select the track.');
        if (text !== prevTip) tip.querySelector('span').textContent = prevTip = text;
      }
    },
    hasRows() { return !guide.hidden && hasRows; },
  };
  document.body.append(guide);
}

const tela = {
  id: 'tela',
  nome: 'TELA',
  tasto: '1',
  movingHit: () => !!S.move,
  openSelection,
  canFrameSelection(model,sel) {
    return !!(S.guide && !services().api?.demo && S.store.state.version !== 'live' &&
      wantsOverview(model) && V.selBarsSpan(sel,model));
  },
  frameSelection() {
    if (S.move || S.down || S.drag || !S.L || S.model !== S.store.state.model) return;
    const span = V.selBarsSpan(selection(), S.model);
    if (span) zoomToBars(span[0], span[1]);
    else setTarget(V.fitCam(S.L.total));
  },
  canAdjustIntensity: (model,sel) => editableChoices(model,sel).some(c => c.key === 'velocity'),
  copyRequests: requests,
  openActions: options => openActions(S.store,options),

  mount(ctx = {}) {
    finishMove();
    S.G = ctx.G || S.G;
    S.canvas = ctx.canvas || S.G?.canvas;
    S.store = ctx.store || globalStore;
    S.drawVoices = createVoiceLanes(() => { if (backing && S.store.state.voiceRec) backing.dirty = true; });
    S.voiceRowsKey = null;
    S.mouse = null;
    S.hit = null;
    S.down = null;
    S.drag = null;
    S.caption = null;
    S.Lkey = '';
    S.panel = ctx.panel || null;
    S.closePicker?.();
    mountGuide();
    S.inset = bottomDock() ? 0 : V.dockInset(S.store.state, S.panel);
    const bars = ctx.opts && ctx.opts.bars;
    S.pendingBars = Array.isArray(bars) && bars[1] > bars[0] ? bars.slice(0, 2) : null;
    try {
      S.mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch {
      S.mq = null;
    }
    for (const off of S.unsub) off();
    const resetGesture = () => { finishMove(); clearBin(); S.regions=[]; S.down = S.drag = null; S.guide?.hide(); };
    S.unsub = [
      onProjectChange(S.store, () => { resetGesture(); S.cam = null; S.L = null; }),
      S.store.on('model', resetGesture),
      S.store.on('voiceRec', resetGesture),
    ];
    S.store.set({ hints: HINTS });
  },

  unmount() {
    S.closePicker?.();
    S.guide?.remove();
    S.guide = null;
    backing = null;
    clearBin();
    finishMove();
    S.canvas = null;
    publishVoiceRows(null);
    if (S.G?.canvas?.style) S.G.canvas.style.cursor = '';
    for (const off of S.unsub) off();
    S.unsub = [];
    S.drawVoices = null;
    S.mouse = null;
    S.hit = null;
    S.down = null;
    S.drag = null;
    if (S.store.state.hover) S.store.set({ hover: null });
  },

  resize() {
    S.Lkey = '';
  },

  frame(now, dt) {
    const G = S.G;
    if (!G) return;
    const st = S.store.state;
    const m = st.model;
    G.clear();
    if (!m || !Array.isArray(m.tracks)) {
      backing = null;
      S.guide?.hide();
      publishVoiceRows(null);
      S.Lkey = '';
      V.drawEmpty(G, 'NESSUN BRANO APERTO · ⌘K', T.grigio2, 0.55);
      return;
    }
    const range=services().actions?.placingSound?.()?.range;
    if (range) S.inset=0;
    else easeInset(dt, st);
    ensure(m);
    const envelopesChanged = V.refreshEnvelopes(S.grid, services().audio, nowMs());
    if (range) S.cam=S.target=V.fitCam(S.L.total);
    else animate(dt, st, now);
    const L = S.L;
    const cam = S.cam;
    const grid = S.grid;
    const p = V.ppsOf(L, cam);
    if (S.mouse && !S.drag) S.hit = V.hitTestTela(L, cam, S.mouse.x, S.mouse.y);
    const dmap = st.diff ? V.diffGrid(st.diff, grid.n, m) : null;
    const sel = S.drag ? S.drag.sel : st.selection;
    S.regions=[];
    const ctx = { L, cam, grid, dmap, p, st, sel, shift:S.drag?.voice, state: rowState(st),
      regions:S.regions,mouse:st.voiceRec ? null : S.mouse };

    const splitVoices = paintBacking(ctx,envelopesChanged);
    const draftHover = S.mouse && !S.drag ? V.voiceDraftAt(L, cam, S.mouse.x, S.mouse.y) : null;
    S.drawVoices(G, ctx, m, services(), now, draftHover, splitVoices ? 'live' : 'all');
    drawPlayhead(now, ctx, CELL);
    const placement = services().actions?.placingSound?.();
    const blank = grid.totalHits === 0 && grid.stems === 0 && !L.live && !L.drafts.length;
    S.guide?.draw(st,L,blank,placement,now);
    drawRowHandles(ctx);
    if (placement) {
      finishMove();
      drawPlacement(ctx, placement);
    } else if (S.move) drawMove(ctx);
    else {
      drawSelection(st, L, cam);
      if (!drawCaption(ctx)) drawHover(ctx);
    }
    if (blank && !placement && (S.paused.size || st.version === 'live' || !S.guide)) {
      V.drawEmpty(G,S.paused.size?'CLIC SUL CERCHIO PER RIACCENDERE':
        st.version==='live'?ui('IN ATTESA DELLE PRIME NOTE DELL’AI', 'WAITING FOR THE FIRST NOTES FROM AI'):ui('SCEGLI UN SUONO DALLA LIBRERIA', 'CHOOSE A SOUND FROM THE LIBRARY'), T.blu, 0.9, Math.min(L.bottom,L.gridB + 38));
    }
  },

  pointer(e) {
    if (!e || (e.type !== 'contextmenu' && e.raw?.isPrimary === false)) return;
    const range=services().actions?.placingSound?.()?.range;
    if (e.raw?.type === 'pointercancel' || e.type === 'cancel') {
      clearBin();
      range?.mark(null);
      if (!S.move?.trial) finishMove();
      S.down = S.drag = S.mouse = S.hit = null;
      setHover(null);
      return;
    }
    if (!S.L || !S.model || S.model !== S.store.state.model) {
      if (e.type === 'leave') setHover(null);
      return;
    }
    const L = S.L;
    if (e.type==='contextmenu') {
      const index=V.gutterRowAt(L,e.x,e.y);
      if (index>=0 && !range) {
        S.down=null;
        services().actions?.copyStudioRows?.(index+1);
      }
      return;
    }
    if (range) {
      const bar=V.bandBarAt(L,S.cam,e.x,e.y);
      if (S.canvas?.style) S.canvas.style.cursor=bar>=0 || S.down?.range ? 'ew-resize' : 'default';
      if (e.type==='down' && !e.button && bar>=0) {
        S.down={range,anchor:bar};
        range.mark(bar,bar);
      } else if (S.down?.range===range && (e.type==='move' || e.type==='up')) {
        const last=V.clamp(Math.floor(V.xToStep(L,S.cam,e.x)/V.SPB),0,L.bars-1);
        range.mark(S.down.anchor,last);
        if (e.type==='up') {
          S.down=null;
          if (S.canvas?.style) S.canvas.style.cursor='';
          range.finish();
        }
      }
      return;
    }
    if (S.down?.range) S.down=null;
    const draft = V.voiceDraftAt(L, S.cam, e.x, e.y);
    const style = S.canvas?.style;
    // Keep pan and zoom available while choosing the source. A cancelled
    // placement can never turn into an ordinary click or a second note.
    const placing = services().actions?.placingSound?.();
    if (placing || (e.type === 'down' && !e.button)) finishMove();
    if (placing && e.type !== 'wheel' && e.type !== 'leave') {
      if (e.type === 'down' && e.button) return;
      S.mouse = { x: e.x, y: e.y };
      S.hit = V.hitTestTela(L, S.cam, e.x, e.y);
      setHover(S.hit);
      if (style) style.cursor = S.hit ? 'crosshair' : '';
      if (e.type === 'down') {
        S.drag = S.caption = null;
        S.down = S.hit && { placing: true, model: S.model };
      } else if (e.type === 'up') {
        const d = S.down;
        S.down = null;
        if (d?.placing && d.model === S.model && S.hit) services().actions.trySound(S.hit.id, S.hit.bar);
      }
      return;
    }
    if (!placing && S.down?.placing) S.down = null;
    if (S.move?.trial) return;
    const region = !S.store.state.voiceRec && voiceHit(S.regions,e.x,e.y);
    if (style) style.cursor = e.type === 'leave' ? '' : S.drag?.rows && e.type === 'move' ? 'ns-resize'
      : region ? region.mode==='move' ? 'grab' : 'ew-resize'
      : draft || V.gutterRowAt(L, e.x, e.y) >= 0 ? 'pointer' : '';
    switch (e.type) {
      case 'move': {
        if (S.caption && S.mouse && Math.hypot(e.x - S.mouse.x, e.y - S.mouse.y) > 0) S.caption = null;
        S.mouse = { x: e.x, y: e.y };
        const d = S.down;
        if (d?.voice && !S.drag && Math.hypot(e.x-d.x,e.y-d.y)>(d.shift ? 0 : DRAG_PX)) {
          S.drag={voice:d.voice,sel:V.selRows([d.voice.id])};
        }
        if (S.drag?.voice) {
          const v=S.drag.voice;
          v.preview=previewClip(v,S.model,e.x-d.x,d.shift || e.shift);
          v.trash=overBin(v,e);
          if (style) style.cursor=v.mode==='move' ? 'grabbing' : 'ew-resize';
          return;
        }
        if (d?.onset && !S.drag && !S.move && Math.abs(e.x - d.x) > DRAG_PX &&
            Math.abs(e.x - d.x) > 2 * Math.abs(e.y - d.y) && V.rowAt(L, e.y) === d.hit.row) {
          const held = (e.raw?.timeStamp ?? nowMs()) - d.time >= 350;
          S.move = { ...d.onset, hit: d.hit, fine: held || d.shift || !!e.shift, pps: V.ppsOf(L, S.cam) };
          setHover(null);
        }
        if (S.move) {
          const m = S.move;
          if (e.shift) m.fine = true;
          m.to = destination(m.from, e.x - d.x, m.pps, L.total, m.fine);
          if (style) style.cursor = 'ew-resize';
          return;
        }
        if (d && !S.drag && (d.gutter >= 0 ? Math.abs(e.y - d.y) > DRAG_PX : d.hit && Math.hypot(e.x - d.x, e.y - d.y) > DRAG_PX)) {
          const rows=d.gutter>=0 || Math.abs(e.y-d.y)>Math.abs(e.x-d.x);
          S.drag={rows,first:d.gutter>=0?d.gutter:d.hit.row,solo:d.gutter>=0,sel:selection()};
        }
        if (S.drag) {
          const b=V.hitTestTelaClamped(L,S.cam,e.x,e.y);
          if (!b) return;
          if (S.drag.rows) {
            const a=Math.min(S.drag.first,b.row), end=Math.max(S.drag.first,b.row);
            const keep=S.drag.solo && S.store.state.pinnedRows ||
              (d.shift && selection().scope==='riga' ? selection().tracks : []);
            S.drag.sel=V.selRows([...keep,...L.rows.slice(a,end+1).flatMap(row=>row.members?.map(m=>m.id) || [row.id])]);
          } else S.drag.seek=b.abs;
          return;
        }
        S.hit = V.hitTestTela(L, S.cam, e.x, e.y);
        setHover(S.hit);
        return;
      }
      case 'down': {
        if (e.button && e.button !== 0) return;
        if (e.ctrl && /Mac/.test(globalThis.navigator?.platform || '') && V.gutterRowAt(L,e.x,e.y)>=0) return;
        S.mouse = { x: e.x, y: e.y };
        S.caption = null;
        S.down = {
          draft, x: e.x, y: e.y, hit: V.hitTestTela(L, S.cam, e.x, e.y), gutter: V.gutterRowAt(L, e.x, e.y),
          band: V.bandBarAt(L, S.cam, e.x, e.y), shift: !!e.shift, alt: !!e.alt,
          time: e.raw?.timeStamp ?? nowMs(),
        };
        if (region?.track.parts?.[region.index]) {
          S.down.voice=region;
          if (style) style.cursor=region.mode==='move' ? 'grabbing' : 'ew-resize';
        }
        S.down.onset = V.grabOnset(L, S.cam, S.model, S.down.hit, CELL, e.x, e.y);
        return;
      }
      case 'up': {
        const d = S.down;
        S.down = null;
        if (S.move) {
          const m = S.move;
          m.to = destination(m.from, e.x - d.x, m.pps, L.total, m.fine);
          auditionMove();
          return;
        }
        if (S.drag) {
          const {sel,rows,solo,seek,voice}=S.drag;
          S.drag = null;
          if (voice) {
            finishClip(voice,d,e,sel);
          } else if (rows) {
            if (!solo) select(sel);
            else if (sel.tracks.length!==S.store.state.pinnedRows?.length) isolateRows(sel);
          }
          else if (seek!=null) seekStep(seek);
          return;
        }
        if (d?.draft) {
          if (draft?.slot === d.draft.slot) services().actions?.positionVoice?.(draft.slot, draft.bar);
          return;
        }
        if (d) click(d);
        return;
      }
      case 'wheel':
        if (!S.move) onWheel(e);
        return;
      case 'leave':
        S.mouse = null;
        S.hit = null;
        setHover(null);
        return;
      default:
    }
  },

  key(e) {
    if (!e || !S.L || !S.model) return false;
    const k = e.key;
    if ((S.down?.voice || S.drag?.voice) && k === 'Escape') {
      clearBin();
      S.down = S.drag = null;
      if (S.canvas?.style) S.canvas.style.cursor = '';
      return true;
    }
    if (S.move && (e.metaKey || e.ctrlKey) && k.toLowerCase() === 'z') { finishMove(); return true; }
    if (S.move && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (k === 'Escape') { finishMove(); return true; }
      if (k === 'Tab') {
        if (S.move.trial && !e.repeat) finishMove(true);
        return true;
      }
      if (['Delete', 'Backspace', '+', '=', '-', '_', '−', '0', 'f', 'F'].includes(k)) return true;
    }
    if (!S.move && !S.down && !S.drag && S.guide?.key(e)) return true;
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && k.toLowerCase() === 't') {
      if (!e.repeat && S.guide?.hasRows()) openSelection();
      return true;
    }
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && k.toLowerCase() === 'a') {
      if (!S.move && !S.down && !S.drag && !e.repeat) openActions(S.store);
      return true;
    }
    if (k === 'Delete' || k === 'Backspace') return false;     // app.js removes the selected hits (edit.removeHits)
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (k === 'Escape') {
      if (!V.hasSelection(selection())) return false;
      select(V.emptySelection());
      return true;
    }
    if (k === '+' || k === '=') {
      setTarget(V.zoomCam(S.target, KEY_ZOOM, anchorX(), S.L));
      return true;
    }
    if (k === '-' || k === '_' || k === '−') {
      setTarget(V.zoomCam(S.target, 1 / KEY_ZOOM, anchorX(), S.L));
      return true;
    }
    if (k === '0') {
      setTarget(V.fitCam(S.L.total));
      return true;
    }
    if (k === 'f' || k === 'F') {
      tela.frameSelection();
      return true;
    }
    return false;
  },

  query(text) {
    const m = S.store.state.model;
    if (!m || !S.L) return false;
    const where = V.parseWhere(m, text);
    if (!where) return false;
    zoomToBars(where.from, where.to);
    return true;
  },
};

export default tela;
