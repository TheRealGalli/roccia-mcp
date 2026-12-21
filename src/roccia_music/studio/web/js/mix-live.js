// The mix has four editable ranges regardless of track count. Preview
// relative to each track's original settings and commit in one undo step.
import { mirrorRelief, bands, settings, changeEQ, changed, spectrumBands, bandStroke, relief, pickBand, paintRelief, deform, pickVertex, vertexOffset, vertexLimits } from './frequenze.js';
import { createVertices, vertexHz } from './vertici.js';
import { profile } from './macros.js';
import { createCrystal } from './cristallo.js';
import { writeAutomationConst } from './model.js';
import { trackValues, formChange, formStroke } from './scolpisci-geo.js';
import { TOKENS as T } from './store.js';
import { songGrid, refreshEnvelopes, sectionAt, clamp } from './vista-geo.js';
import { sourcesAt, rankSources, estimateLevels } from './contributi.js';
import { thresholds, reading } from './livelli.js';
import { nomeNota } from './nota.js';

const label = { size: 10, spacing: 1.8, color: T.grigio2 };
function activity(grid) {
  const result = new Float32Array(grid.n);
  let max = 1;
  for (const t of grid.tracks) {
    for (let j = 0; j < grid.n; j++) max = Math.max(max, result[j] += t.vel[j]);
  }
  return result.map(v => Math.sqrt(v / max));
}

function trackList(panel, model, tracks, open, highlight) {
  if (!panel || typeof document === 'undefined') return [];
  panel.classList.add('mix-elenco');
  panel.replaceChildren();
  const top = document.createElement('header');
  const heading = document.createElement('span');
  heading.textContent = 'STRUMENTI  ·  ' + tracks.length;
  const unit = document.createElement('strong');
  unit.textContent = 'LUFS-M';
  unit.title = 'Volume percepito negli ultimi 400 ms · Dopo il volume della traccia, prima del master';
  top.append(heading, unit);
  panel.append(top);
  return tracks.map(t => {
    const row = document.createElement('button');
    row.type = 'button';
    const id = document.createElement('span');
    id.textContent = t.id;
    const note = document.createElement('small');
    const dots = document.createElement('i');
    dots.setAttribute('aria-hidden', 'true');
    const lights = thresholds.map(() => dots.appendChild(document.createElement('b')));
    const value = document.createElement('em');
    value.textContent = '—';
    row.title = 'Modifica ' + t.id;
    row.append(id, note, dots, value);
    row.onclick = () => open(t.id);
    row.onpointerenter = row.onfocus = () => highlight(t.id);
    row.onpointerleave = row.onblur = () => highlight(null);
    panel.append(row);
    return { row, lights, lit:0, value, note, track:t, notes: new Map((t.events || []).map(e => [Math.round(e.t / model.stepS), nomeNota(e.note)])) };
  });
}

export function mixChange(t, db, pan) {
  const change = {};
  if (db) change.gain_db = +clamp(t.gain_db + db, Math.min(-60, t.gain_db), Math.max(12, t.gain_db)).toFixed(3);
  if (pan) change.pan = +clamp(t.pan + pan, -1, 1).toFixed(3);
  return change;
}

export function createMixLive({ G, panel, store, canvas, opts }, targets = null) {
  const precision = !!opts?.spectral;
  let initial;
  const scope = targets && new Set(targets);
  let model, grid, rows, density, lastStep = -1, pos, hover, crystal, records, drag, pointer;
  let vertices, neutralMesh, queued = false;
  let rowId, mesh, start, edits, pinned = -1, focus = -1, volume, lastOrder, at, still, shownTime = 0;
  const levels = [0,0,0,0], fine = new Float32Array(20), detailLevels = new Float32Array(20);
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const broad = () => edits?.some((v,i) => changed(v,start[i]));
  const pending = () => db || pan || vertices?.dirty.size || broad();
  // Keep the three independent parts of a trial separate. A fader gesture
  // must keep the same EQ reference in setLive, and a wide stroke need not
  // rebuild the instrument-specific bells attached to the crest.
  let lastBands, lastPoints, lastDb, lastPan;
  function prepare() {
    if (!precision) {
      if (lastPoints && vertices.now.every((p,i)=>p.x===lastPoints[i].x && p.y===lastPoints[i].y)) return true;
      for (const r of records) {
        const {eq,state}=vertices.patch(r,base=>base);
        r.vertexState=state;
        let x=0,y=0;
        for (const j of vertices.dirty) {
          const band=Math.floor(j/6);
          const influence=.18+.82*Math.sqrt(r.balance?.[band] ?? .25);
          x+=influence*(vertices.now[j].x-initial[j].x);
          y+=influence*(vertices.now[j].y-initial[j].y);
        }
        // Local bells carry most of the move. Keep broad changes small
        // and ease the master level back as more peaks are lifted.
        const patch=formChange(r.base,r.family,{x:clamp(.72*x+.16*y,-1,1),y:clamp(y,-1,1)*.24});
        if (y>0) patch.gain_db=+Math.max(Math.min(-60,r.base.gain_db),r.base.gain_db-Math.min(3,.8*y)).toFixed(2);
        r.patch={...patch,eq};
      }
      lastPoints=vertices.now.slice();
      return true;
    }
    const eq = !!(vertices.dirty.size || broad());
    const wide = eq && (!lastBands || edits.some((v,i) => changed(v,lastBands[i])));
    const points = eq && (!lastPoints || vertices.now.some((p,i) =>
      p.x !== lastPoints[i].x || p.y !== lastPoints[i].y));
    const faderChanged = db !== lastDb || pan !== lastPan;
    for (const r of records) {
      if (points) {
        // patch validates saved metadata and separates the untouched EQ
        // from the vertex filters. Keep that base for later wide strokes.
        r.vertexState = vertices.patch(r, base => { r.eqBase = base; return []; }).state;
      }
      if (wide) r.wideEQ = changeEQ(r.eqBase,start,edits);
      if (wide || points) {
        r.eq = r.vertexState ? r.wideEQ.concat(r.vertexState.filters) : r.wideEQ;
      }
      if (faderChanged) r.fader = mixChange(r.base,db,pan);
      const next = eq ? r.eq : undefined;
      if (r.patch && r.patch.eq === next && r.patch.gain_db === r.fader.gain_db &&
          r.patch.pan === r.fader.pan) continue;
      r.patch = eq ? { ...r.fader, eq:next } : r.fader;
    }
    if (points) lastPoints = vertices.now.slice();
    if (wide) lastBands = edits.slice();
    lastDb = db;
    lastPan = pan;
    return eq;
  }
  let db = 0, pan = 0, controls, redraw = 0, wasPlaying;
  const { audio, actions } = store.services;
  let meter, lastValues, mode, lastEstimate;
  function detach() {
    meter?.close();
    meter = lastValues = mode = lastEstimate = undefined;
  }
  function updateMeters(st, now) {
    if (!rows.length) return;
    if (mode !== st.mode) {
      detach();
      mode = st.mode;
      const unit = panel.querySelector('header strong');
      unit.textContent = mode === 'render' ? 'LUFS-M · STIMA' : 'LUFS-M';
      unit.title = mode === 'render'
        ? 'Ultimi 400 ms · stima dai campioni e dalle note prima degli effetti. In Anteprima trovi la misura per traccia.'
        : 'Ultimi 400 ms · livello misurato dopo il volume della traccia, prima del master';
    }
    if (st.playing && mode === 'anteprima') {
      meter ??= audio?.meterTracks?.(records.map(r => r.id));
    } else if (meter) {
      meter.close();
      meter = null;
    }
    let values = meter?.values ?? null;
    if (mode === 'render' && st.playing) {
      const step = Math.floor(now*10);
      if (lastEstimate === step) return;
      lastEstimate = step;
      values = estimateLevels(records,st,now,ref=>audio?.sampleCached?.(ref,st.project?.p));
    } else lastEstimate = undefined;
    if (lastValues === values) return;
    lastValues = values;
    rows.forEach((line,i) => {
      const level = values?.[i];
      const text = reading(level);
      if (line.value.textContent !== text) line.value.textContent = text;
      // Meter thresholds are ascending. Only touch the lights that changed.
      let lit = 0;
      while (level != null && lit < thresholds.length && level >= thresholds[lit]) lit++;
      for (let j=line.lit; j<lit; j++) line.lights[j].classList.add('on');
      for (let j=lit; j<line.lit; j++) line.lights[j].classList.remove('on');
      line.lit = lit;
    });
  }
  store.set({ hints: !precision ? 'Trascina la forma · Tab tieni · Esc scarta' : 'Trascina un punto per il dettaglio o la fascia per l’insieme · Tab tieni · Esc scarta' });
  function open(id) {
    if (pending()) return actions.toast?.('Tieni o scarta prima la prova sul mix.');
    actions.select({ tracks: [id], scope: 'riga' });
    actions.openView('scolpisci', { track: id });
  }

  function preview() {
    queued = false;
    const active = !!pending();
    if (controls && controls.hidden === active) controls.hidden = !active;
    if (!active) {
      for (const r of records || []) if (r.live) {
        audio?.setLive?.(r.id, null);
        r.live = null;
      }
      return;
    }
    prepare();
    for (const r of records) if (r.live !== r.patch) {
      audio?.setLive?.(r.id, r.patch, true);
      r.live = r.patch;
    }
  }

  function reset() {
    drag = null;
    if (pending() || queued) { db = pan = 0; edits = start.slice(); vertices.reset(); preview(); }
    redraw = 0;
  }
  function keep() {
    if (store.state.model !== model || !pending()) return reset();
    const metadata = Object.assign(Object.create(null),model.arr.meta?.roccia_vertices);
    const eq = prepare(); // Tab can arrive before the next animation frame.
    const snapshot = new Map();
    for (const r of records) {
      if (eq) {
        if (r.vertexState) metadata[r.id] = r.vertexState;
        else delete metadata[r.id];
      }
      snapshot.set(r.id,r.patch);
    }
    if (actions.apply(precision ? 'Frequenze e bilanciamento' : 'Forma del mix', arr => {
      if (Object.keys(metadata).length) arr.meta = { ...arr.meta, roccia_vertices:metadata };
      else if (arr.meta?.roccia_vertices) delete arr.meta.roccia_vertices;
      if (!precision) {
        for (const t of arr.tracks) {
          const patch=snapshot.get(t.id);
          if (!patch) continue;
          for (const key of ['gain_db','pan','eq']) if (key in patch) t[key]=patch[key];
          for (const key of ['lp','reverb']) if (key in patch) writeAutomationConst(arr,t,key,patch[key]);
        }
        return arr;
      }
      return { ...arr, tracks: arr.tracks.map(t =>
        snapshot.has(t.id) ? { ...t, ...snapshot.get(t.id) } : t) };
    }) !== null) {
      reset();
      actions.toast?.('Mix tenuto · ⌘Z per annullare', 'ok');
    }
  }
  if (panel && typeof document !== 'undefined') {
    controls = document.createElement('div');
    controls.className = 'mix-prova';
    controls.hidden = true;
    for (const [label, fn] of [['Tieni · Tab', keep], ['Scarta · Esc', reset]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      controls.append(b);
    }
    canvas?.parentNode?.appendChild(controls);
  }

  let cachedDensity, heights;
  function timeline(x, w, y, bar) {
    pos = { x, w, y };
    const bars = density.length / 16;
    const n = Math.ceil(w / 4);
    if (cachedDensity !== density || heights.length !== n) {
      cachedDensity = density;
      heights = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        let a = 0;
        for (let j = Math.floor(i * density.length / n); j < (i + 1) * density.length / n; j++) a = Math.max(a, density[j] || 0);
        heights[i] = Math.round(2 + a * 28);
      }
    }
    for (let i = 0; i < n; i++) {
      const h = heights[i];
      G.rect(x + i * w / n, y - h, 2, 2 * h, i * bars / n <= bar ? T.crema : T.grigio2, 0.8);
    }
    const sec = sectionAt(model, bar);
    for (const s of model.sections || []) {
      const width = w * (s.to - s.from) / bars;
      const start = x + w * s.from / bars;
      G.line(start, y - 32, start, y + 32, T.grigio3);
      const name = s.name.toUpperCase();
      if (name.length * 8 + 4 < width) G.text(start + 2, y + 45, name, { ...label, color: sec === s ? T.crema : T.grigio2 });
    }
    G.rect(x + w * clamp(bar / bars, 0, 1) - 1, y - 34, 2, 68, T.arancio);
    if (hover != null) {
      const px = x + w * hover / bars;
      G.rect(px, y - 34, 1, 68, T.crema);
      G.text(px, y - 47, 'BATTUTA ' + hover, { ...label, align: hover < bars / 2 ? 'left' : 'right', color: T.crema });
    }
  }

  function frame(now) {
    const st = store.state;
    if (!st.model) { reset(); detach(); return G.clear(); }
    const time = performance.now();
    if (redraw > time && st.playing === wasPlaying && model === st.model) return;
    wasPlaying = st.playing;
    redraw = time + (st.playing || drag ? 32 : 240);
    G.clear();
    if (model !== st.model) {
      reset();
      detach();
      crystal?.close();
      model = st.model;
      grid = songGrid(model);
      rowId = mesh = still = at = null;
      lastOrder = 'all'; // trackList already mounts in arrangement order.
      panel?.style?.removeProperty?.('--zona');
      pinned = focus = -1;
      const tracks = model.tracks.filter(t => t.ref && (!scope || scope.has(t.id)));
      rows = trackList(panel, model, tracks, open, id => { rowId = id; redraw = 0; });
      start = settings(tracks);
      edits = start.slice();
      records = tracks.map((track,index) => ({
        index, id: track.id, track, family:profile(track,store.services.api?.soundInfo?.(track.ref)), base: trackValues(model.arr, track.id), grid: grid.tracks[track.index],
      }));
      lastBands = lastPoints = lastDb = lastPan = undefined;
      vertices = createVertices(records,model.arr);
      initial=vertices.now.slice();
      crystal = createCrystal(store, records, () => { redraw = 0; });
      density = activity(grid);
      lastStep = -1;
    }
    // Read layout before writing meter and note updates for this frame.
    const aside = typeof document === 'undefined' ? null : document.getElementById('claude');
    const x = aside?.offsetWidth && G.w > 960 ? aside.getBoundingClientRect().right + 38 : G.w < 700 ? 16 : 46;
    const w = Math.max(94, (panel?.offsetWidth ? panel.getBoundingClientRect().left - (G.w < 700 ? 8 : 40) : G.w - 32) - x);
    if (queued) preview();
    updateMeters(st,now || 0);
    if (refreshEnvelopes(grid, store.services.audio, time)) density = activity(grid);
    const bar = Math.max(0, (now || 0) / model.barS);
    shownTime = bar * model.barS;
    const step = Math.floor(bar * 16);
    const activeStep = st.playing ? step : -2;
    if (pinned < 0 && lastStep !== activeStep) {
      lastStep = activeStep;
      rows.forEach(({ row, note, notes }, i) => {
        const t = records[i].track;
        const audible = !t.mute && !st.mute.includes(t.id) && (!st.solo.length || st.solo.includes(t.id));
        const v = audible && st.playing ? grid.tracks[t.index].vel[step] || 0 : 0;
        if (row.classList.contains('suona') !== !!v) row.classList.toggle('suona', !!v);
        const text = v ? notes.get(step) || '' : '';
        if (note.textContent !== text) note.textContent = text;
      });
    }
    const sec = sectionAt(model, bar);
    const title = (sec?.name || 'MIX').toUpperCase();
    const size = Math.min(64, G.h * 0.075, w / Math.max(3, title.length * .65));
    const full = !scope || records.length === model.tracks.length;
    const target = full ? 'MIX' : records.length === 1 ? records[0].id.toUpperCase() : records.length + ' TRACCE';
    const y = G.h - 155;
    const hint = y - 59;
    const top = 117 + size;
    const labels = hint - 47;
    const L = { x0:x, x1:x+w, cx:x+w/2, cy:(top+labels-18)/2,
      hh:Math.max(20,(labels-top-18)*.42), labels };
    crystal.refresh(time);
    const fft = st.playing ? audio?.spectrum?.(full ? null : targets) : null;
    const power = [0,0,0,0];
    const visible = !st.playing || pinned >= 0
      ? [records.filter(r=>r.powers).length, JSON.stringify(st.mute), JSON.stringify(st.solo)].join('/') : '';
    if (!st.playing && (still?.time !== shownTime || still.key !== visible)) {
      still = { ...sourcesAt(records, st, shownTime, false), time:shownTime, key:visible };
    }
    const here = !st.playing && Math.max(...still.total) > 1e-8;
    const highlighted = rowId && records.find(r=>r.id===rowId);
    if (here) {
      for (let i=0;i<4;i++) power[i] = still.total[i];
    } else if (!fft) {
      for (const r of records) {
        if (!r.balance || r.track.mute || st.mute.includes(r.id) || (st.solo.length && !st.solo.includes(r.id))) continue;
        const level = st.playing ? audio?.activity?.(r.id) ?? r.grid?.vel[step] ?? 0 : 1;
        const weight = level**2 * 10**(r.track.gain_db/10);
        for (let i=0;i<4;i++) power[i] += r.balance[i]*weight;
      }
    }
    const max = Math.max(here ? 1e-8 : .001,...power);
    const input = fft ? spectrumBands(fft,fine) : power.map(v => Math.sqrt(v/max)*.8);
    for (let i=0;i<4;i++) {
      levels[i] += (input[i]-levels[i]) * (!st.playing ? 1 : input[i]>levels[i] ? .65 : .16);
    }
    for (let j=0;j<20;j++) {
      if (!fft) detailLevels[j] = 0;
      else if (reduce) detailLevels[j]=fine[j];
      else detailLevels[j] += (fine[j]-detailLevels[j])*.4;
    }
    neutralMesh = relief(L, levels, edits, pan, db, fft ? detailLevels : null, !!fft);
    // Keep the grabbed crest under the pointer while the rest follows the FFT.
    if (drag?.vertex >= 0) neutralMesh.cols[drag.vertex] = drag.column;
    const edited = new Set();
    mesh = !precision ? mirrorRelief(neutralMesh,vertices.now) : deform(neutralMesh, vertices.now.map(({x,y},j) => {
      if (x || y) edited.add(j);
      return vertexOffset(neutralMesh,j,{x,y});
    }));
    const active = !precision ? -1 : drag ? drag.vertex : pickVertex(mesh,pointer);
    focus = !precision ? -1 : drag ? drag.hit : active>=0 ? Math.floor(active/6) : pickBand(mesh,pointer);
    const zone = focus >= 0 && focus < 4 ? focus : pinned;
    paintRelief(G,mesh,levels,edits,zone,highlighted?.balance,{active,edited,origin:drag?.origin,fft,precision});
    if (drag?.grab) {
      const col=mesh.cols[drag.grab.j];
      for (const i of [0,4]) G.ring(col[i].x,col[i].y,6,T.arancio,1,1.3);
    }
    const origin = fft ? 'LIVE' : st.playing ? 'STIMA LIVE' : here ? 'STIMA IN PAUSA' : 'PROFILO';
    G.text(x,86,target + (w>360 ? (precision ? '  ·  EQ  ·  ' : '  ·  FORMA  ·  ')+origin : ''),{ ...label, color:st.playing?T.crema:T.testo2 });
    G.text(x,104+size/2,title,{font:'title',size,color:T.testo});
    const point = vertices.now[active];
    const detail = active>=0 ? bands[zone].label.toUpperCase()+'  ·  '+vertexHz(active,point.x)+' Hz  ·  '+
      (point.y>0?'+':'')+Math.round(point.y*100)+' %' : zone>=0 ? bands[zone].label.toUpperCase() + '  ·  ' + edits[zone].hz + ' Hz  ·  ' +
      (edits[zone].db>0?'+':'')+ edits[zone].db.toFixed(1)+' dB' : '';
    const ctl = db || pan ? (db>0?'+':'')+db.toFixed(1)+' dB   ·   PAN '+Math.round(pan*100) : '↕ VOLUME   ↔ PAN';
    volume = {x:x+w-155,y:141,w:155,h:24};
    if (w>420) {
      G.text(x+w,86,highlighted ? highlighted.id.toUpperCase() : detail || '4 ZONE  ·  '+records.length+(records.length===1?' STRUMENTO':' STRUMENTI'),
        {...label,align:'right',color:zone>=0 ? bands[zone].color : T.crema});
      if (!precision) volume=null;
      else G.text(x+w,153,ctl,{...label,align:'right',color:overVolume(pointer)||drag?.hit===4?T.crema:T.testo2});
    } else volume=null;
    if (precision && w<=420 && (drag?.hit===4 || detail)) {
      G.text(L.cx,hint,drag?.hit===4 ? ctl : detail,{...label,size:10,align:'center',color:T.testo2});
    }
    // Freeze the notes and the relative weights at contact. Never sort under
    // a moving finger just because the next beat has arrived.
    const orderKey = pinned < 0 ? 'all' : pinned + '/' + visible;
    if (panel && rows.length && lastOrder !== orderKey) {
      const resetScroll = lastOrder?.split('/')[0] !== orderKey.split('/')[0];
      lastOrder = orderKey;
      const header = panel.querySelector('header span');
      if (pinned < 0) {
        header.textContent = 'STRUMENTI  ·  '+records.length;
        header.title = '';
        panel.style.removeProperty('--zona');
        for (const {row} of rows) {
          row.classList.remove('faccia');
          row.title = 'Modifica ' + row.firstChild.textContent;
          panel.append(row);
        }
      } else {
        const sample = !at.playing && still?.time === at.time && still.key === visible
          ? still : sourcesAt(records, st, at.time, at.playing);
        const { rows:ranked, estimated } = rankSources(sample, pinned);
        const b = at.time / model.barS;
        const beat = Math.floor(b)+'.'+(1+Math.floor(b*4)%4);
        const zone = bands[pinned];
        panel.style.setProperty('--zona',zone.color);
        header.textContent = zone.label.toUpperCase()+' · '+(estimated ? 'STIMA '+beat : 'NEI CAMPIONI');
        header.title = estimated ? 'Peso stimato prima degli effetti alla battuta '+beat+' · Esc per tornare alla lista live'
          : 'Quota della zona in ogni campione · Esc per tornare alla lista live';
        for (const { record, share, note } of ranked) {
          const line = rows[record.index];
          line.row.classList.toggle('faccia',share >= (estimated ? .05 : .28));
          line.row.classList.remove('suona');
          line.note.textContent = nomeNota(note);
          line.row.title = 'Modifica '+record.id+' · '+Math.round(share*100)+'% '+zone.label;
          panel.append(line.row);
        }
        lastStep = -1;
      }
      if (resetScroll) panel.scrollTop = 0;
    }
    timeline(x,w,y,bar);
  }
  function overVolume(p) {
    return p && volume && p.x>=volume.x && p.x<=volume.x+volume.w && p.y>=volume.y && p.y<=volume.y+volume.h;
  }

  function pointerEvent(e) {
    if (!pos || store.state.model !== model) return;
    redraw = 0;
    const id = e.raw?.pointerId;
    if (drag && id !== drag.id) return;
    const { x, w, y } = pos;
    pointer = e.type === 'leave' ? null : { x:e.x,y:e.y };
    hover = !drag && pointer && e.x >= x && e.x <= x+w && e.y>=y-36 && e.y<=y+56
      ? Math.min(grid.bars-1,Math.floor((e.x-x)*grid.bars/w)) : null;
    const touch = e.raw?.pointerType==='touch';
    const moving = drag && e.type==='move';
    const vertex = !precision ? -1 : moving ? drag.vertex : pickVertex(mesh,pointer,touch?19:12);
    const inForm=pointer && e.x>=x && e.x<=x+w && e.y>=mesh.L.cy-mesh.L.hh-38 && e.y<=y-49;
    const hit = moving ? drag.hit : !precision ? (inForm ? 5 : -1)
      : overVolume(pointer) ? 4 : vertex>=0 ? Math.floor(vertex/6) : pickBand(mesh,pointer,touch?22:10);
    if (drag && (e.raw?.type === 'pointercancel' || e.type === 'cancel')) {
      if (drag.vertex>=0) vertices.set(drag.vertex,drag.point);
      if (drag.grab) vertices.set(drag.grab.j,drag.grab.base);
      db=drag.db; pan=drag.pan; edits=drag.edits; drag=null; preview();
    } else if (e.type==='down' && !e.button && !drag) {
      if (hover!=null) {
        pinned = -1;
        return audio?.seekBar?.(hover);
      }
      if (hit>=0) {
        drag={id,hit,time:shownTime,playing:store.state.playing,x:e.x,y:e.y,db,pan,edits:edits.slice(),fine:e.shift,
          vertex:hit===4 ? -1 : vertex};
        if (!precision) {
          let j=1;
          for (let k=2;k<24;k++) if (Math.abs(mesh.cols[k][0].x-e.x)<Math.abs(mesh.cols[j][0].x-e.x)) j=k;
          drag.grab={j,base:vertices.now[j],side:e.y<=mesh.L.cy ? 1 : -1};
        }
        if (drag.vertex>=0) {
          drag.point=vertices.now[vertex];
          drag.column=neutralMesh.cols[vertex];
          drag.origin=mesh.cols[vertex][0];
          drag.limits=vertexLimits(neutralMesh,vertex);
        }
      }
    } else if (drag && e.type==='move') {
      const dx=e.x-drag.x, dy=drag.y-e.y;
      if (Math.hypot(dx,dy)>(drag.vertex>=0?3:5)) drag.moved=true;
      if (drag.moved && !precision) {
        const {j,base,side}=drag.grab;
        const next=formStroke(base,dx*2,dy*side*1.55,w);
        if (vertices.set(j,next)) queued=true;
      } else if (drag.moved && drag.vertex>=0) {
        const axis = (base,delta,negative,positive,minRange) => {
          if (Math.abs(delta)<=2) return base;
          const left=Math.max(minRange,-negative), right=Math.max(minRange,positive);
          const pixels=base*(base<0?left:right)+delta*(drag.fine ? .25 : 1);
          const value=pixels/(pixels<0?left:right);
          return Math.abs(pixels)<1.6 ? 0 : +clamp(value,-1,1).toFixed(3);
        };
        const {minDx,maxDx,minDy,maxDy}=drag.limits;
        const x=axis(drag.point.x,dx,minDx,maxDx,9);
        const y=axis(drag.point.y,dy,minDy,maxDy,18);
        if (vertices.set(drag.vertex,{x,y})) queued=true;
      } else if (drag.moved && drag.hit===4) {
        const previousDB=db, previousPan=pan;
        db=+clamp(drag.db+Math.sign(dy)*Math.max(0,Math.abs(dy)-5)/9,-36,12).toFixed(1);
        pan=+clamp(drag.pan+Math.sign(dx)*Math.max(0,Math.abs(dx)-8)/Math.max(120,w*.38),-1,1).toFixed(2);
        if (previousDB!==db || previousPan!==pan) queued=true;
      } else if (drag.moved) {
        const i=drag.hit;
        const value=bandStroke(drag.edits[i],i,dx,dy,w,drag.fine);
        const previous=edits[i];
        edits[i]=value;
        if (changed(previous,value)) queued=true;
      }
    } else if (drag && e.type==='up') {
      const d=drag;
      if (queued) preview();
      drag=null;
      if (!d.moved && d.hit<4) {
        pinned=pinned===d.hit?-1:d.hit;
        at = { time:d.time, playing:d.playing };
        lastOrder = null;
      }
      if (d.hit<4 && !edits[d.hit].db && !start[d.hit].db) edits[d.hit]=start[d.hit];
    }
    const cursor = drag?'grabbing':hover!=null?'pointer':hit>=0?'grab':'';
    if (canvas?.style && canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }
  function key(e) {
    if (!pending() && !drag && !queued) {
      if (e.key !== 'Escape' || pinned<0) return false;
      pinned=-1; redraw=0; return true;
    }
    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z')) reset();
    else if (e.key === 'Tab' && !e.shiftKey && !e.repeat) keep();
    else return false;
    return true;
  }
  return { frame, get strips() { return records?.map(({id,family,track})=>({id,family,track})) || []; }, get pending() { return !!pending(); }, pointer: pointerEvent, key, resize() { redraw = 0; }, unmount() {
    reset();
    detach();
    crystal?.close();
    audio?.releaseSpectrum?.();
    controls?.remove();
    panel?.style?.removeProperty?.('--zona');
    panel?.classList.remove('mix-elenco');
    panel?.replaceChildren();
  } };
}
