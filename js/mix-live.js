import { t as ui } from './lingua.js';
// The mix has four editable ranges regardless of track count. Preview
// relative to each track's original settings and commit in one undo step.
import { threadMesh, mirrorRelief, bands, settings, changeEQ, changed, spectrumBands, bandStroke, relief, pickBand, paintRelief, deform, pickVertex, vertexOffset, vertexLimits } from './frequenze.js';
import { createVertices, vertexHz } from './vertici.js';
import { profile } from './macros.js';
import { createCrystal } from './cristallo.js';
import { gesture, response, saveSculpt, liveSteps, appliedReport } from './gesto.js';
import { groupTraits, adaptGesture, measuredTraits } from './adatta-gesto.js';
import { planSound, planStem, stemPlacements, songEndOf, trackAudible } from './audio.js';
import { focusMeasure, profileOf } from './profilo.js';
import { variation } from './variazione.js';
import { edit, writeAutomationConst } from './model.js';
import { trackValues, formChange, formStroke } from './scolpisci-geo.js';
import { TOKENS as T } from './store.js';
import { songGrid, refreshEnvelopes, sectionAt, clamp } from './vista-geo.js';
import { sourcesAt, rankSources, estimateLevels } from './contributi.js';
import { thresholds, reading } from './livelli.js';
import { nomeNota } from './nota.js';

const label = { size: 10, spacing: 1.8, color: T.grigio2 };
function activity(grid,scope) {
  const result = new Float32Array(grid.n);
  let max = 1;
  for (const t of grid.tracks) {
    if (scope && !scope.has(t.id)) continue;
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
  heading.textContent = ui('STRUMENTI  ·  ', 'INSTRUMENTS  ·  ') + tracks.length;
  const unit = document.createElement('strong');
  unit.textContent = 'LUFS-M';
  unit.title = ui('Volume percepito negli ultimi 400 ms · Dopo il volume della traccia, prima del master', 'Loudness over the last 400 ms · after track volume, before mastering');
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
    row.title = ui('Modifica ', 'Edit ') + t.id;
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

// Use the very same placements as the sampler and the same time window
// as sourcesAt. A looped stem may be far from the start of its file. A
// pitched note traverses the source at its own rate.
export function mixContext(records,state,time) {
  const {model,playing,mute,solo}=state;
  const span=Math.min(.18,model.stepS);
  const end=playing ? Math.max(.001,time) : time+span;
  const start=playing ? Math.max(0,end-span) : time;
  const rows=[];
  for (const {id,family,buffer,track} of records) {
    if (!buffer?.duration || !trackAudible(track,mute,solo)) continue;
    const duration=buffer.duration, endS=songEndOf(model);
    const hits=track.kind==='stem'
      ? planStem(stemPlacements(track.loops,model.barS,duration),duration,endS)
      : planSound(track.events,{bufDur:duration,root_midi:track.root_midi,endS});
    const ranges=[];
    for (const h of hits) {
      if (h.start>=end) break;
      if (!h.gain || h.start+h.dur<=start) continue;
      const offset=h.offset_s || 0;
      const from=(offset+h.rate*Math.max(0,start-h.start))/duration;
      const to=(offset+h.rate*Math.min(h.dur,end-h.start))/duration;
      if (to>from) ranges.push([from,Math.min(1,to)]);
    }
    const merged=[];
    for (const [a,b] of ranges.sort((x,y)=>x[0]-y[0])) {
      const last=merged.at(-1);
      if (last && last[1]>=a) last[1]=Math.max(last[1],b);
      else merged.push([a,b]);
    }
    if (merged.length) rows.push({id,family,buffer,merged});
  }
  for (const row of rows) {
    const {buffer,merged}=row;
    const rings=profileOf(buffer), bands=[0,0,0,0];
    let peak=0,power=0,side=0,length=0,sampled=false;
    for (const [from,to] of merged) {
      const zone={at:(from+to)/2,radius:(to-from)/2,from,to};
      const m=focusMeasure(buffer,rings,zone,rows.length);
      if (!m) continue;
      const energy=m.rms**2*(to-from);
      for (let b=0;b<4;b++) bands[b]+=m.bands[b]*energy;
      peak=Math.max(peak,m.peak);
      power+=energy;
      length+=to-from;
      side+=energy*m.width;
      sampled ||= m.sampled;
    }
    row.traits=power ? measuredTraits({peak,rms:Math.sqrt(power/length),width:side/power,
      bands:bands.map(x=>x/power),sampled,durationMs:Math.round(length*buffer.duration*1000)}) : null;
  }
  return groupTraits(rows);
}

export function createMixLive(ctx, targets = null) {
  const {G,panel,store,canvas,lane,chooser}=ctx;
  let timbre, headline='', contact=new Map();
  const chain=ctx.chain || canvas?.parentNode?.querySelector?.('.sc-chain');
  let initial;
  const scope = targets && new Set(targets);
  let model, grid, rows, density, lastStep = -1, pos, hover, crystal, records, drag, pointer;
  let vertices, neutralMesh, queued = false;
  let rowId, mesh, start, edits, pinned = -1, focus = -1, volume, lastOrder, at, still, shownTime = 0;
  const levels = [0,0,0,0], fine = new Float32Array(20), detailLevels = new Float32Array(20);
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const strokes = [];
  const broad = () => edits?.some((v,i) => changed(v,start[i]));
  const pending = () => db || pan || vertices?.dirty.size || broad();
  // Keep the three independent parts of a trial separate. A fader gesture
  // must keep the same EQ reference in setLive, and a wide stroke need not
  // rebuild the instrument-specific bells attached to the crest.
  let lastBands, lastPoints, lastDb, lastPan, lastPaint=0;
  // Every edited point keeps its own EQ. The strongest move drives the
  // shared character of the strip, with a different response per instrument.
  function motion() {
    let move=null;
    for (const j of vertices.dirty) {
      const x=clamp(vertices.now[j].x-initial[j].x,-1,1);
      const y=clamp(vertices.now[j].y-initial[j].y,-1,1);
      const amount=Math.min(1,Math.hypot(x*.88,y));
      if (!move || amount>=move.amount) move={j,x,y,amount,band:Math.floor(j/6),...contact.get(j)};
    }
    return move;
  }
  function prepare() {
    const eq = !!(vertices.dirty.size || broad());
    const wide = eq && (!lastBands || edits.some((v,i) => changed(v,lastBands[i])));
    const points = eq && (!lastPoints || vertices.now.some((p,i) =>
      p.x !== lastPoints[i].x || p.y !== lastPoints[i].y));
    const move=motion();
    const faderChanged = db !== lastDb || pan !== lastPan;
    if (points || !eq) {
      headline=move ? gesture({...move,scope:'mix'}).label.toUpperCase() : '';
      timbre.plan(ctx.forma?.explore?move:null,shownTime/model.barS);
    }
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
      if (points || !eq) {
        r.macro={};
        r.adaptive=null;
        if (move) {
          const scope=targets && lane!==0 ? records.length>1 ? 'group' : 'single' : 'mix';
          const {x,y,band}=move;
          const row=move.context?.get(r.id);
          const balance=move.context ? row?.traits.bands : r.balance;
          const weight=response(r.family,band,balance);
          const fx=gesture({...move,family:r.family,balance,scope,lane});
          // Vertex filters remain tied to their handles. Adapt dynamics and
          // ambience here, independently for each source at contact.
          const adapted=adaptGesture(fx,row?.traits,{band,overlap:row?.overlap[band],eq:false,
            rack:!r.locks.includes('inserts')});
          const macro=lane ? {} : formChange(r.base,r.family,{
            x:clamp((.88*x+.24*y)*weight,-1,1),y:y*weight*.53,
          });
          if (!lane && y>0) macro.gain_db=+Math.max(Math.min(-60,r.base.gain_db),
            r.base.gain_db-Math.min(4,2.4*y*weight)).toFixed(2);
          if (r.locks.includes('automation')) delete macro.reverb;
          if (r.locks.includes('automation') || r.locks.includes('eq')) delete macro.lp;
          if (adapted && macro.reverb>(r.base.reverb || 0)) {
            const dry=r.base.reverb || 0;
            macro.reverb=+(dry+(macro.reverb-dry)*adapted.wetScale).toFixed(3);
          }
          if (fx.steps.length) {
            const steps=liveSteps(model.arr,r.id,fx.steps);
            if (steps.length) {
              macro.sculpt=steps;
              if (adapted) r.adaptive=appliedReport(model.arr,r.id,steps,adapted.report);
            }
          }
          r.macro=macro;
        }
      }
      if (faderChanged || points || !eq) {
        r.fader={...r.macro,...mixChange({...r.base,...r.macro},db,pan)};
        if (r.locks.includes('gain')) delete r.fader.gain_db;
        if (r.locks.includes('pan')) delete r.fader.pan;
      }
      const next = eq && !r.locks.includes('eq') ? r.eq : undefined;
      if (!points && r.patch && r.patch.eq === next && r.patch.gain_db === r.fader.gain_db &&
          r.patch.pan === r.fader.pan && r.patch.sculpt === r.fader.sculpt &&
          r.patch.lp === r.fader.lp && r.patch.reverb === r.fader.reverb) continue;
      r.patch = next ? { ...r.fader, eq:next } : r.fader;
    }
    if (points) lastPoints = vertices.now.slice();
    if (wide) lastBands = edits.slice();
    lastDb = db;
    lastPan = pan;
    return eq;
  }
  let db = 0, pan = 0, controls, redraw = 0, wasPlaying;
  const { audio, actions } = store.services;
  let meter, lastValues, mode, lastEstimate, estimated, retryAt = 0;
  function detach() {
    meter?.close();
    meter = lastValues = mode = lastEstimate = estimated = undefined;
    retryAt = 0;
  }
  function updateMeters(st, now, time) {
    if (!rows.length) return;
    if (mode !== st.mode) {
      detach();
      mode = st.mode;
    }
    if (!st.playing) {
      meter?.close();
      meter = null;
      retryAt = 0;
    } else if (mode === 'anteprima') {
      if (meter?.stale) {
        meter.close();
        meter = null;
      }
      if (!meter && time >= retryAt) {
        meter = audio?.meterTracks?.(records.map(r => r.id));
        retryAt = time + 1500;
      }
    }
    let values = meter?.values ?? null;
    // Keep the mixer responsive even when the browser can't start the
    // observer. Never show reconstructed levels as post-fader measurements.
    const estimate = mode === 'render' || (st.playing && !values);
    if (estimated !== estimate) {
      estimated = estimate;
      const unit = panel.querySelector('header strong');
      unit.textContent = estimate ? ui('LUFS-M · STIMA', 'LUFS-M · EST.') : 'LUFS-M';
      unit.title = estimate
        ? ui('Ultimi 400 ms · stima dai campioni e dalle note prima degli effetti', 'Last 400 ms · estimated from samples and notes before effects')
        : ui('Ultimi 400 ms · livello misurato dopo il volume della traccia, prima del master', 'Last 400 ms · measured after track volume, before mastering');
    }
    if (estimate && st.playing) {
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
  store.set({ hints: ui('Trascina l’onda per scolpire il suono · Maiusc per movimenti fini · Tab tieni · Esc scarta', 'DRAG waveform to sculpt the sound · SHIFT fine control · TAB keep · ESC discard') });
  function open(id) {
    if (pending()) return actions.toast?.(ui('Tieni o scarta prima la prova sul mix.', 'Keep or discard the mix preview first.'));
    actions.select({ tracks: [id], scope: 'riga' });
    actions.openView('scolpisci', { track: id });
  }

  function preview() {
    queued = false;
    const active = !!pending();
    if (controls && controls.hidden === active) controls.hidden = !active;
    if (!active) {
      timbre?.clear();
      headline='';
      lastBands=lastPoints=lastDb=lastPan=undefined;
      for (const r of records || []) if (r.live) {
        audio?.setLive?.(r.id, null);
        r.live = r.adaptive = null;
      }
      return;
    }
    prepare();
    for (const r of records) if (r.live !== r.patch) {
      audio?.setLive?.(r.id, r.patch, true);
      r.live = r.patch;
    }
  }

  function restoreStroke(d) {
    const j=d.grab?.j ?? d.vertex;
    if (j>=0) {
      vertices.set(j,d.grab?.base ?? d.point);
      if (d.previous) contact.set(j,d.previous);
      else contact.delete(j);
    }
    db=d.db; pan=d.pan; edits=d.edits;
    drag=null;
    preview();
    redraw=0;
  }
  function undoTrial() {
    if (model!==store.state.model) return false;
    if (!drag && !strokes.length) {
      if (!pending()) return false;
      reset();
      return true;
    }
    restoreStroke(drag || strokes.pop());
    if (canvas?.style) canvas.style.cursor='';
    return true;
  }
  function reset() {
    strokes.length=0;
    contact.clear();
    drag = null;
    if (pending() || queued) { db = pan = 0; edits = start.slice(); vertices.reset(); preview(); }
    redraw = 0;
  }
  function keep() {
    if (store.state.model !== model || !pending()) return reset();
    const metadata = Object.assign(Object.create(null),model.arr.meta?.roccia_vertices);
    const eq = prepare(); // Tab can arrive before the next animation frame.
    if (timbre.loading) return actions.toast?.(ui('Sto caricando il timbro. Ascoltalo prima di tenere la modifica.', 'Loading tone. Listen before keeping the edit.'));
    const choices=timbre.choices;
    const snapshot = new Map();
    for (const r of records) {
      if (eq && r.patch.eq) {
        if (r.vertexState) metadata[r.id] = r.vertexState;
        else delete metadata[r.id];
      }
      if (Object.keys(r.patch).length) snapshot.set(r.id,r.patch);
    }
    if (!snapshot.size && !choices.length) {
      reset();
      return actions.toast?.(ui('Modifica bloccata · controlla le protezioni delle tracce.', 'Edit blocked · check track locks.'));
    }
    if (actions.apply(lane ? (lane===1?ui('Scolpisci la voce', 'Sculpt voice'):ui('Scolpisci le doppie', 'Sculpt doubles')) : ui('Scolpisci il suono', 'Sculpt sound'), arr => {
      if (choices.length) {
        arr=edit.setSounds(arr,choices);
        for (const c of choices) if (metadata[c.id]) metadata[c.id]={...metadata[c.id],ref:c.ref};
      }
      if (Object.keys(metadata).length) arr.meta = { ...arr.meta, roccia_vertices:metadata };
      else if (arr.meta?.roccia_vertices) delete arr.meta.roccia_vertices;
      for (const t of arr.tracks) {
        const patch=snapshot.get(t.id);
        if (!patch) continue;
        for (const key of ['gain_db','pan','eq']) if (key in patch) t[key]=patch[key];
        for (const key of ['lp','reverb']) if (key in patch) writeAutomationConst(arr,t,key,patch[key]);
        saveSculpt(arr,t.id,patch.sculpt);
      }
      return arr;
    }) !== null) {
      reset();
      actions.toast?.(ui('Mix tenuto · ⌘Z per annullare', 'Mix applied · ⌘Z to undo'), 'ok');
    }
  }
  if (panel && typeof document !== 'undefined') {
    controls = document.createElement('div');
    controls.className = 'mix-prova';
    controls.hidden = true;
    for (const [label, fn] of [[ui('Tieni · Tab', 'Keep · Tab'), keep], [ui('Scarta · Esc', 'Discard · Esc'), reset]]) {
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
      const name = (s.title || s.name).toUpperCase();
      if (name.length * 8 + 4 < width) G.text(start + 2, y + 45, name, { ...label, color: sec === s ? T.crema : T.grigio2 });
    }
    G.rect(x + w * clamp(bar / bars, 0, 1) - 1, y - 34, 2, 68, T.arancio);
    if (hover != null) {
      const px = x + w * hover / bars;
      G.rect(px, y - 34, 1, 68, T.crema);
      G.text(px, y - 47, ui('BATTUTA ', 'BAR ') + hover, { ...label, align: hover < bars / 2 ? 'left' : 'right', color: T.crema });
    }
  }

  function frame(now) {
    const st = store.state;
    if (!st.model) { reset(); detach(); return G.clear(); }
    const time = performance.now();
    if (redraw > time && st.playing === wasPlaying && model === st.model) return;
    lastPaint = time;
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
      rows = lane ? [] : trackList(panel, model, tracks, open, id => { rowId = id; redraw = 0; });
      start = settings(lane ? [] : tracks);
      edits = start.slice();
      records = tracks.map((track,index) => ({
        locks:model.arr.meta?.roccia_locks?.[track.id] || [],
        index, id: track.id, track, family:profile(track,store.services.api?.soundInfo?.(track.ref)), base: trackValues(model.arr, track.id), grid: grid.tracks[track.index],
      }));
      lastBands = lastPoints = lastDb = lastPan = undefined;
      contact.clear();
      const replaceable=records.filter(r=>!r.locks.includes('source') && !r.locks.includes('gain') &&
        !(r.track.kind==='stem' && (r.locks.includes('timing') || r.locks.includes('notes'))));
      timbre=variation(store,model,replaceable,()=>{redraw=0;});
      vertices = createVertices(records,model.arr);
      initial=vertices.now.slice();
      crystal = createCrystal(store, records, () => { redraw = 0; }, !!lane);
      density = activity(grid,scope);
      lastStep = -1;
    }
    // Read layout before writing meter and note updates for this frame.
    const aside = typeof document === 'undefined' ? null : document.getElementById('claude');
    const x = aside?.offsetWidth && G.w > 960 ? aside.getBoundingClientRect().right + 38 : G.w < 700 ? 16 : 46;
    const w = Math.max(94, (panel?.offsetWidth ? panel.getBoundingClientRect().left - (G.w < 700 ? 8 : 40) : G.w - 32) - x);
    if (queued) preview();
    updateMeters(st,now || 0,time);
    if (refreshEnvelopes(grid, store.services.audio, time)) density = activity(grid,scope);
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
    const title = (sec?.title || sec?.name || 'MIX').toUpperCase();
    const size = Math.min(64, G.h * 0.075, w / Math.max(3, title.length * .65));
    const full = !scope || records.length === model.tracks.length;
    const target = lane ? (lane===1?ui('PRINCIPALE', 'MAIN'):ui('DOPPIE', 'DOUBLES')) : lane===0 || full ? 'MIX' : records.length === 1 ? records[0].id.toUpperCase() : records.length + ui(' TRACCE', ' TRACKS');
    const y = G.h - 113;
    const hint = y - 56;
    const top = 117 + size;
    const labels = hint - 35;
    const L = { x0:x, x1:x+w, cx:x+w/2, cy:(top+labels-18)/2,
      hh:Math.max(20,(labels-top-18)*.42), labels };
    crystal.refresh(time);
    const fft = records.length && st.playing ? audio?.spectrum?.(full ? null : targets) : null;
    const power = [0,0,0,0];
    const visible = !st.playing || pinned >= 0
      ? [records.filter(r=>r.powers).length, JSON.stringify(st.mute), JSON.stringify(st.solo)].join('/') : '';
    if (!st.playing && (still?.time !== shownTime || still.key !== visible)) {
      still = { ...sourcesAt(records, st, shownTime, false), time:shownTime, key:visible };
    }
    const here = !st.playing && Math.max(...still.total) > 1e-8;
    const highlighted = rowId && records.find(r=>r.id===rowId);
    if (st.playing && !fft) {
      for (const r of records) {
        if (!r.balance || r.track.mute || st.mute.includes(r.id) || (st.solo.length && !st.solo.includes(r.id))) continue;
        const level = audio?.activity?.(r.id) ?? r.grid?.vel[step] ?? 0;
        const weight = level**2 * 10**(r.track.gain_db/10);
        for (let i=0;i<4;i++) power[i] += r.balance[i]*weight;
      }
    }
    const max = Math.max(.001,...power);
    const input = fft ? spectrumBands(fft,fine) : power.map(v => Math.sqrt(v/max)*.8);
    const flat = !st.playing || !input.some(v=>v>0);
    for (let i=0;i<4;i++) {
      levels[i] = flat ? 0 : levels[i]+(input[i]-levels[i])*(input[i]>levels[i] ? .65 : .16);
    }
    for (let j=0;j<20;j++) {
      if (flat || !fft) detailLevels[j] = 0;
      else if (reduce) detailLevels[j]=fine[j];
      else detailLevels[j] += (fine[j]-detailLevels[j])*.4;
    }
    neutralMesh = relief(L, levels, edits, pan, db, fft ? detailLevels : null, !!fft);
    // Keep the grabbed crest under the pointer while the rest follows the FFT.
    if (flat) neutralMesh=threadMesh(neutralMesh);
    if (drag?.vertex >= 0 && !flat) neutralMesh.cols[drag.vertex] = drag.column;
    const edited = new Set();
    const widths=Array.from({length:24},(_,j)=>vertices.now[j].width ?? .5);
    const horizontal=deform(neutralMesh,vertices.now.map(({x,y},j)=>{
      if (x || y) edited.add(j);
      return vertexOffset(neutralMesh,j,{x,y:0});
    }));
    mesh=mirrorRelief(horizontal,vertices.now,widths);
    if (flat) {
      const j=drag?.grab?.j ?? drag?.vertex;
      const base=drag?.grab?.base ?? drag?.point;
      const lift=base ? (vertices.now[j].y-base.y)*L.hh*.45 : 0;
      mesh=threadMesh(mesh,j,lift);
    }
    const active = drag ? drag.vertex : pickVertex(mesh,pointer);
    focus = drag ? drag.hit : active>=0 ? Math.floor(active/6) : pickBand(mesh,pointer);
    const zone = focus >= 0 && focus < 4 ? focus : pinned;
    if (records.length) paintRelief(G,mesh,levels,edits,zone,highlighted?.balance,{active,edited,origin:drag?.origin,fft,seconds:shownTime,doubles:lane===2,interactive:!!drag});
    if (drag?.grab) {
      const col=mesh.cols[drag.grab.j];
      for (const i of mesh.flat ? [0] : [0,4]) G.ring(col[i].x,col[i].y,6,T.arancio,1,1.3);
    }
    const origin = fft ? 'LIVE' : st.playing ? ui('STIMA LIVE', 'LIVE ESTIMATE') : here ? ui('STIMA IN PAUSA', 'PAUSED ESTIMATE') : ui('PROFILO', 'PROFILE');
    if (chooser) {
      chooser.style.left=Math.round(x+w*(w>620?.45:.5))+'px';
      chooser.style.top=w<330?'132px':'70px';
    }
    G.text(x,86,target + (w>(lane ? 610 : 450) ? '  ·  '+origin : ''),{ ...label, color:lane===2?'#72dfab':st.playing?T.crema:T.testo2 });
    G.text(x,104+size/2,title,{font:'title',size,color:T.testo});
    const point = vertices.now[active];
    const detail = active>=0 ? bands[zone].label.toUpperCase()+'  ·  '+vertexHz(active,point.x)+' Hz  ·  '+
      (point.y>0?'+':'')+Math.round(point.y*100)+' %' : zone>=0 ? bands[zone].label.toUpperCase() + '  ·  ' + edits[zone].hz + ' Hz  ·  ' +
      (edits[zone].db>0?'+':'')+ edits[zone].db.toFixed(1)+' dB' : '';
    const ctl = db || pan ? (db>0?'+':'')+db.toFixed(1)+' dB   ·   PAN '+Math.round(pan*100) : '↕ VOLUME   ↔ PAN';
    volume = {x:x+w-155,y:141,w:155,h:24};
    if (chain) {
      chain.style.right=Math.round(G.w-x-w)+'px';
      chain.style.top='72px';
    }
    if (!records.length) {
      G.text(L.cx,L.cy,lane ? ui('Registra ', 'Record ')+(lane===1?ui('la voce', 'voice'):ui('le doppie', 'doubles'))+ui(' in Tela', ' in Canvas') : ui('Nessuna base', 'No backing'),
        {...label,align:'center',color:T.crema,spacing:0});
      return;
    }
    if (w>(chooser?610:420)) {
      G.text(x+w-(chain?82:0),86,highlighted ? highlighted.id.toUpperCase() : detail || ui('4 ZONE  ·  ', '4 BANDS  ·  ')+records.length+(lane ? (records.length===1?ui(' TRACCIA', ' TRACK'):ui(' TRACCE', ' TRACKS')) : records.length===1?ui(' STRUMENTO', ' INSTRUMENT'):ui(' STRUMENTI', ' INSTRUMENTS')),
        {...label,align:'right',color:zone>=0 ? bands[zone].color : T.crema});
      G.text(x+w,153,ctl,{...label,align:'right',color:overVolume(pointer)||drag?.hit===4?T.crema:T.testo2});
    } else volume=null;
    if (headline && w>360) {
      const preset=timbre.loading ? ui(' · CARICO…', ' · LOADING…') : timbre.choices.map(c=>' · '+c.name.toUpperCase()).join('');
      G.text(L.cx,hint,(headline+preset).slice(0,Math.floor(w/8)),{...label,align:'center',color:T.arancio});
    }
    if (w<=420 && !headline && (drag?.hit===4 || detail)) {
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
        header.textContent = ui('STRUMENTI  ·  ', 'INSTRUMENTS  ·  ')+records.length;
        header.title = '';
        panel.style.removeProperty('--zona');
        for (const {row} of rows) {
          row.classList.remove('faccia');
          row.title = ui('Modifica ', 'Edit ') + row.firstChild.textContent;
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
        header.textContent = zone.label.toUpperCase()+' · '+(estimated ? ui('STIMA ', 'ESTIMATE ')+beat : ui('NEI CAMPIONI', 'IN SAMPLES'));
        header.title = estimated ? ui('Peso stimato prima degli effetti alla battuta ', 'Estimated share before effects at bar ')+beat+ui(' · Esc per tornare alla lista live', ' · Esc to return to live list')
          : ui('Quota della zona in ogni campione · Esc per tornare alla lista live', 'Band share in each sample · Esc to return to live list');
        for (const { record, share, note } of ranked) {
          const line = rows[record.index];
          line.row.classList.toggle('faccia',share >= (estimated ? .05 : .28));
          line.row.classList.remove('suona');
          line.note.textContent = nomeNota(note);
          line.row.title = ui('Modifica ', 'Edit ')+record.id+' · '+Math.round(share*100)+'% '+zone.label;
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
    const id = e.raw?.pointerId;
    if (drag && id !== drag.id) return;
    const { x, w, y } = pos;
    pointer = e.type === 'leave' ? null : { x:e.x,y:e.y };
    hover = !drag && pointer && e.x >= x && e.x <= x+w && e.y>=y-36 && e.y<=y+56
      ? Math.min(grid.bars-1,Math.floor((e.x-x)*grid.bars/w)) : null;
    const touch = e.raw?.pointerType==='touch';
    const moving = drag && e.type==='move';
    // Device input may run at 120+ Hz. Coalesce on-screen moves into
    // one live patch per display interval, always flushing on release.
    redraw = e.type==='move' && canvas?.getContext ? Math.min(redraw,lastPaint+15) : 0;
    const vertex = moving ? drag.vertex : pickVertex(mesh,pointer,touch?19:12);
    const inForm=pointer && e.x>=x && e.x<=x+w && e.y>=mesh.L.cy-mesh.L.hh-38 && e.y<=y-49;
    const band=moving ? drag.hit : pickBand(mesh,pointer,touch?22:10);
    const labelHit=pointer && Math.abs(e.y-mesh.L.labels)<20;
    const hit = moving ? drag.hit : overVolume(pointer) ? 4 : vertex>=0 ? Math.floor(vertex/6)
      : inForm && !labelHit ? 5 : band;
    if (drag && (e.raw?.type === 'pointercancel' || e.type === 'cancel')) {
      restoreStroke(drag);
    } else if (e.type==='down' && !e.button && !drag) {
      if (hover!=null) {
        pinned = -1;
        return audio?.seekBar?.(hover);
      }
      if (hit>=0) {
        drag={id,hit,time:shownTime,playing:store.state.playing,x:e.x,y:e.y,db,pan,edits:edits.slice(),fine:e.shift,
          vertex:hit===4 ? -1 : vertex};
        if (hit===5) {
          let j=0;
          for (let k=1;k<24;k++) if (Math.abs(mesh.cols[k][0].x-e.x)<Math.abs(mesh.cols[j][0].x-e.x)) j=k;
          drag.grab={j,base:vertices.now[j],side:mesh.flat || e.y<=mesh.L.cy ? 1 : -1};
        }
        const j=drag.grab?.j ?? drag.vertex;
        if (j>=0) {
          const band=Math.floor(j/6);
          const energy=levels[band];
          const local=detailLevels[band*5+clamp(j%6-1,0,4)];
          drag.previous=contact.get(j);
          const context=ctx.forma?.adaptive===false ? null : mixContext(records,store.state,shownTime);
          contact.set(j,{energy,context,width:clamp(.65-local*.6+energy*.14,.25,1)});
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
      if (drag.moved && drag.grab) {
        const {j,base,side}=drag.grab;
        const next=formStroke(base,dx*(drag.fine?.5:2),dy*side*(drag.fine?.4:1.55),w);
        if (vertices.set(j,{...next,width:contact.get(j)?.width})) queued=true;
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
        if (vertices.set(drag.vertex,{x,y,width:contact.get(drag.vertex)?.width})) queued=true;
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
      const j=d.grab?.j ?? d.vertex;
      const before=d.grab?.base ?? d.point;
      const moved=j>=0 && (vertices.now[j].x!==before.x || vertices.now[j].y!==before.y);
      if (j>=0 && !moved) d.previous ? contact.set(j,d.previous) : contact.delete(j);
      if (!pending()) strokes.length=0;
      else if (moved || db!==d.db || pan!==d.pan || edits.some((v,i)=>changed(v,d.edits[i]))) {
        strokes.push(d);
        if (strokes.length>64) strokes.shift();
      }
    }
    const cursor = drag?'grabbing':hover!=null?'pointer':hit>=0?'grab':'';
    if (canvas?.style && canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  }
  function key(e) {
    if (!pending() && !drag && !queued) {
      if (e.key !== 'Escape' || pinned<0) return false;
      pinned=-1; redraw=0; return true;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase()==='z') return undoTrial();
    if (e.key === 'Escape') reset();
    else if (e.key === 'Tab' && !e.shiftKey && !e.repeat) keep();
    else return false;
    return true;
  }
  return { frame, keep, undoTrial, get strips() { return records?.map(({id,family,track,adaptive})=>({id,family,track,adaptive})) || []; }, get pending() { return !!pending(); }, pointer: pointerEvent, key, resize() { redraw = 0; }, unmount() {
    reset();
    timbre?.clear();
    detach();
    crystal?.close();
    audio?.releaseSpectrum?.();
    controls?.remove();
    panel?.style?.removeProperty?.('--zona');
    panel?.classList.remove('mix-elenco');
    panel?.replaceChildren();
  } };
}
