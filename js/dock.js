// Roccia MCP: the dock (contract §10.5). A small DOM card in #pannello, shown while selection.scope is set (the
// views then leave 328 px free on the right) and the active view (tela) does not use the panel: the track
// name in Anton, its sound as a line of dots (the wave), what is selected ("1 COLPO", "12 COLPI", "TUTTA LA RIGA", "BATTUTE 16–24"), the letters SUONO · CAMBIA · TOGLI and
// a one-line "chiedi all’AI…". The dots are drawn on the dock's own small canvas, never on G.
//
// The wave: sound tracks → audio.sample(ref, p) reduced to COLS columns; stem tracks → audio.envelope(id) over the
// selected bars (it exists once the stem is decoded, so the dock asks again a few times).

import { TOKENS } from './store.js';
import { barsLabel } from './model.js';
import { nomeNota } from './nota.js';
import { isVoice } from './vista-geo.js';
import { initMixer } from './mixer.js';

export const COLS = 48;
const VIEWS_WITH_DOCK = new Set(['tela']);
const W = 264;
const H = 30;

/** Peak per column of a list of channels (Float32Array), normalised to the loudest column. */
export function columnsFromSamples(channels, cols = COLS) {
  const n = channels.length ? channels[0].length : 0;
  const out = new Float32Array(cols);
  if (!n) return out;
  const per = n / cols;
  let max = 0;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor(c * per);
    const b = Math.max(a + 1, Math.floor((c + 1) * per));
    let peak = 0;
    for (const ch of channels) for (let i = a; i < b && i < n; i++) peak = Math.max(peak, Math.abs(ch[i]));
    out[c] = peak;
    max = Math.max(max, peak);
  }
  if (max > 0) for (let c = 0; c < cols; c++) out[c] /= max;
  return out;
}

/** Loudness per sixteenth (0..1) between two bars, folded into `cols` columns (max of each stretch). */
export function columnsFromEnvelope(env, fromBar, toBar, cols = COLS) {
  const out = new Float32Array(cols);
  if (!env || !env.length) return out;
  const a = Math.max(0, Math.floor(fromBar * 16));
  const b = Math.min(env.length, Math.max(a + 1, Math.ceil(toBar * 16)));
  const span = b - a;
  if (span <= 0) return out;
  let max = 0;
  for (let c = 0; c < cols; c++) {
    const s = a + Math.floor((c * span) / cols);
    const e = Math.max(s + 1, a + Math.floor(((c + 1) * span) / cols));
    let v = 0;
    for (let i = s; i < e && i < b; i++) v = Math.max(v, env[i] || 0);
    out[c] = v;
    max = Math.max(max, v);
  }
  if (max > 0) for (let c = 0; c < cols; c++) out[c] /= max;
  return out;
}

/** What the selection is, in the dock's words. */
export function selectionLabel(sel) {
  if (!sel) return '';
  const n = sel.hits ? sel.hits.length : 0;
  const many = (sel.tracks || []).length > 1;
  if (sel.scope === 'zona' && sel.bars) {
    const [from,to] = sel.bars;
    const span = to === from + 1 ? 'BATTUTA ' + from : 'BATTUTE ' + barsLabel(sel.bars);
    return span + (n ? ` · ${n} ${n === 1 ? 'COLPO' : 'COLPI'}` : '');
  }
  if (sel.scope === 'riga' || (!n && !sel.bars && (sel.tracks || []).length)) return many ? 'RIGHE INTERE' : 'TUTTA LA RIGA';
  if (n === 1) return '1 COLPO';
  if (n > 1) return `${n} COLPI`;
  if (sel.bars) return `BATTUTE ${barsLabel(sel.bars)}`;
  return '';
}

function selectedTracks(sel) {
  const ids = [...(sel.tracks || [])];
  for (const h of sel.hits || []) if (h && h.track && !ids.includes(h.track)) ids.push(h.track);
  if (sel.cell && sel.cell.track && !ids.includes(sel.cell.track)) ids.push(sel.cell.track);
  return ids;
}

export function initDock({ store, actions, panel }) {
  if (!panel || typeof document === 'undefined') return { refresh() {}, stop() {} };
  const root = document.createElement('div');
  root.className = 'dock';
  root.innerHTML = `
    <div class="dock-testa">
      <div class="dock-nome"></div>
      <button type="button" data-az="chiudi" title="Deseleziona (Esc)" aria-label="Deseleziona">×</button>
    </div>
    <div class="dock-gruppo" hidden></div>
    <canvas class="dock-onda" aria-hidden="true"></canvas>
    <div class="t9-scope">
      <div class="dock-cosa" role="status"></div>
      <button type="button" data-az="seleziona" title="Scegli tracce e battute" aria-haspopup="dialog">Seleziona</button>
    </div>
    <div class="dock-ascolto">
      <button type="button" data-az="ascolta" title="Isola gli strumenti senza spostare il cursore (⇧ Spazio)">▶ Solo tracce</button>
      <button type="button" data-az="passaggio" title="Ripeti solo queste battute con le tracce scelte" hidden>↻ Passaggio</button>
    </div>
    <div class="t9-tools">
      <button type="button" data-az="intensita" title="Regola la forza dei colpi (velocity)" aria-haspopup="dialog" hidden>Intensità</button>
      <button type="button" class="dock-azioni" data-az="azioni" title="Azioni sulla selezione (⇧A)" aria-haspopup="dialog">Azioni</button>
    </div>
    <div class="dock-mixer"></div>
    <div class="dock-lettere">
      <button type="button" data-az="voce" title="Effetti e intonazione sulle linee vocali" hidden>Voce</button>
      <button type="button" data-az="melodia" title="Crea una traccia strumentale dalle note della voce" hidden>Voce → note</button>
      <button type="button" data-az="suono" title="apri la vista SUONO su questa selezione">SUONO</button>
      <button type="button" data-az="cambia" title="cambia il suono dalla libreria">CAMBIA</button>
      <button type="button" data-az="togli" title="togli i colpi selezionati (CANC)">TOGLI</button>
    </div>
    <form class="dock-chiedi" autocomplete="off"><input type="text" spellcheck="false" placeholder="chiedi all’AI…" aria-label="chiedi all’AI"></form>`;
  const el = {
    select: root.querySelector('[data-az=seleziona]'),
    intensity: root.querySelector('[data-az=intensita]'),
    nome: root.querySelector('.dock-nome'),
    gruppo: root.querySelector('.dock-gruppo'),
    lettere: root.querySelector('.dock-lettere'),
    voce: root.querySelector('[data-az=voce]'),
    suono: root.querySelector('[data-az=suono]'),
    cambia: root.querySelector('[data-az=cambia]'),
    onda: root.querySelector('.dock-onda'),
    cosa: root.querySelector('.dock-cosa'),
    ascolta: root.querySelector('[data-az=ascolta]'),
    passaggio: root.querySelector('[data-az=passaggio]'),
    togli: root.querySelector('[data-az=togli]'),
    form: root.querySelector('.dock-chiedi'),
  };
  const input = el.form && el.form.querySelector('input');
  const mixer = initMixer({ store, root: root.querySelector('.dock-mixer') });
  const cache = new Map(); // "p|ref" → Float32Array columns, or "stem|id|from|to|version"
  let shownKey = null;
  let retry = null;
  let tries = 0;

  function foreign() {
    for (const n of panel.childNodes || []) {
      if (n === root) continue;
      if (n.nodeType === 3 && !String(n.textContent || '').trim()) continue;
      return true;
    }
    return false;
  }

  function drawColumns(cols, color) {
    const cv = el.onda;
    if (!cv || !cv.getContext) return;
    const dpr = Math.max(1, Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
    if (cv.width !== W * dpr) {
      cv.width = W * dpr;
      cv.height = H * dpr;
      if (cv.style) {
        cv.style.width = `${W}px`;
        cv.style.height = `${H}px`;
      }
    }
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const step = W / COLS;
    const mid = H / 2;
    for (let c = 0; c < COLS; c++) {
      const a = cols ? Math.sqrt(Math.max(0, Math.min(1, cols[c]))) : 0;
      const x = c * step + step / 2;
      const levels = Math.round(a * 3); // 0..3 dots above and below the middle one
      g.fillStyle = levels ? color : TOKENS.grigio3;
      g.globalAlpha = levels ? 0.55 + 0.45 * a : 1;
      for (let k = -levels; k <= levels; k++) {
        const r = k === 0 ? 1.4 : 1.1;
        g.beginPath();
        g.arc(x, mid + k * 4, r, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  function wave(track, sel) {
    const audio = store.services.audio;
    const st = store.state;
    clearTimeout(retry);
    if (!track || !audio || audio.stub) {
      drawColumns(null);
      return;
    }
    const color = TOKENS.testo2;
    if (track.kind === 'stem') {
      const from = sel.bars ? sel.bars[0] : 0;
      const to = sel.bars ? sel.bars[1] : st.model.bars;
      const key = `stem|${st.project?.p}|${track.id}|${track.ref}|${from}|${to}|${st.version}`;
      shownKey = key;
      if (cache.has(key)) return drawColumns(cache.get(key), color);
      let env = null;
      try {
        env = audio.envelope ? audio.envelope(track.id) : null;
      } catch {
        env = null;
      }
      if (env) {
        const cols = columnsFromEnvelope(env, from, to);
        cache.set(key, cols);
        drawColumns(cols, color);
      } else {
        drawColumns(null);
        if (tries++ < 6) retry = setTimeout(() => shownKey === key && wave(track, sel), 900);
      }
      return;
    }
    const p = st.project && st.project.p;
    const key = `${p}|${track.ref}`;
    shownKey = key;
    if (cache.has(key)) return drawColumns(cache.get(key), color);
    drawColumns(null);
    if (!track.ref || !audio.sample) return;
    Promise.resolve()
      .then(() => audio.sample(track.ref, p))
      .then((buf) => {
        if (!buf || typeof buf.getChannelData !== 'function') return;
        const chans = [];
        for (let i = 0; i < Math.min(2, buf.numberOfChannels || 1); i++) chans.push(buf.getChannelData(i));
        const cols = columnsFromSamples(chans);
        cache.set(key, cols);
        if (shownKey === key) drawColumns(cols, color);
      })
      .catch(() => { /* no sound: the flat line stays */ });
  }

  function listening() {
    const { ascolta, passaggio } = store.state;
    const active = ascolta && !passaggio;
    const ids = store.state.selection?.tracks;
    const voice = ids?.length && ids.every(id => store.state.model?.byId.has(id) && isVoice(store.state.model.byId.get(id)));
    if (voice) {
      const listen = store.services.ascolta;
      for (const [button, backing] of [[el.voce,false],[el.ascolta,true]]) {
        const on = !!active && !!listen?.backing === backing;
        button.textContent = backing ? 'Solo traccia' : 'Voce';
        button.title = on ? 'Ritorna al mix' : backing ? 'Solo base strumentale' : 'Solo voce selezionata';
        button.setAttribute?.('aria-pressed',String(on));
        button.classList.toggle('attivo',on);
        button.disabled = !on && !listen?.available(false,backing);
      }
      el.passaggio.hidden = true;
      return;
    }
    const singular = store.state.selection?.tracks?.length === 1;
    el.ascolta.textContent = active ? '↩ Al mix' : singular ? '▶ Solo traccia' : '▶ Solo tracce';
    el.ascolta.setAttribute?.('aria-pressed', String(!!active));
    el.ascolta.classList.toggle('attivo', !!active);
    el.ascolta.disabled = !active && !store.services.ascolta?.available();
    el.ascolta.title = active ? 'Torna al mix senza fermare il brano' : 'Isola gli strumenti dal punto attuale (⇧ Spazio)';
    if (el.passaggio) {
      el.passaggio.setAttribute?.('aria-pressed', String(!!passaggio));
      el.passaggio.hidden = !passaggio && !store.services.ascolta?.available(true);
      el.passaggio.textContent = passaggio ? '↩ Al mix' : '↻ Passaggio';
      el.passaggio.title = passaggio ? 'Esci dal passaggio e torna al mix' : 'Ripeti solo queste battute con le tracce scelte';
      el.passaggio.classList.toggle('attivo', !!passaggio);
    }
  }

  // A voice keeps the same timeline width. Its contextual actions sit
  // inside the selected lane, leaving mix and master in the transport.
  let lanes = [];
  function placeVoice() {
    const id = store.state.selection?.tracks?.[0];
    const lane = lanes.find(r => id && r.trackId === id);
    if (!lane || !root.style) return;
    // On short screens leave both waveforms and their full drop targets free.
    const top = lane.sideGrip ? lane.laneTop - 29 : lane.y - lane.h/2 - lane.labelH + 4;
    root.style.setProperty('--lane-top', top+'px');
    root.style.setProperty('--lane-left', (lane.sideGrip ? 4 : lane.x)+'px');
  }
  const offRows = store.on('voiceRows', rows => { lanes = rows; placeVoice(); });
  function refresh() {
    mixer.refresh();
    const st = store.state;
    const sel = st.selection || {};
    const ids = st.model ? selectedTracks(sel).filter((id) => st.model.byId.has(id)) : [];
    const show = !st.voiceRec && !actions.placingSound?.() && !st.quickSolo && !!sel.scope && ids.length > 0 && VIEWS_WITH_DOCK.has(st.view) && !foreign();
    if (!show) {
      if (root.parentNode && typeof root.remove === 'function') root.remove();
      panel.classList.remove('con-dock');
      panel.classList.remove('con-voce');
      shownKey = null;
      clearTimeout(retry);
      return;
    }
    if (root.parentNode !== panel) panel.appendChild(root);
    panel.classList.add('con-dock');
    const track = st.model.byId.get(ids[0]);
    const multi = ids.length > 1;
    el.nome.textContent = multi ? ids.length + ' TRACCE' : String(track.id).toUpperCase();
    el.gruppo.hidden = !multi;
    el.gruppo.textContent = multi ? ids.slice(0, 3).join(' · ') + (ids.length > 3 ? ' · +' + (ids.length - 3) : '') : '';
    el.gruppo.title = multi ? ids.join(', ') : '';
    el.cosa.title = sel.bars && sel.bars[1] > sel.bars[0]+1 ? 'La battuta finale è esclusa' : '';
    el.cosa.textContent = selectionLabel(sel);
    if (sel.scope === 'colpo' && sel.hits?.length === 1) {
      const h = sel.hits[0];
      const names = track.events.filter(e => Math.round(e.bar * 16 + e.step) === h.bar * 16 + h.step)
        .map(e => nomeNota(e.note)).filter(Boolean);
      if (names.length) el.cosa.textContent = [...new Set(names)].join(' + ') + ' · BATTUTA ' + h.bar;
    }
    listening();
    const voice = ids.length <= 2 && ids.every(id => isVoice(st.model.byId.get(id)));
    const tela = store.services.views?.tela;
    if (el.select) {
      // Righe remains on the canvas. On a large arrangement use this space
      // to frame the selected events, especially on phones without F.
      el.select.hidden = voice || !tela?.openSelection;
      const frame = !el.select.hidden && tela?.canFrameSelection?.(st.model,sel);
      el.select.dataset.az = frame ? 'inquadra' : 'seleziona';
      el.select.textContent = frame ? 'Inquadra' : 'Seleziona';
      el.select.title = frame ? 'Inquadra la selezione (F)' : 'Scegli tracce e battute (⇧T)';
      el.select.setAttribute('aria-haspopup',frame ? 'false' : 'dialog');
      el.select.setAttribute('aria-keyshortcuts',frame ? 'F' : 'Shift+T');
    }
    if (el.intensity) el.intensity.hidden = voice || st.version === 'live' || !tela?.canAdjustIntensity?.(st.model, sel);
    el.voce.hidden = !voice;
    const melody = root.querySelector('[data-az=melodia]');
    if (melody) melody.hidden = true;
    panel.classList.toggle('con-voce', voice);
    if (voice) placeVoice();
    const hits = sel.hits?.some(h => st.model.byId.get(h.track)?.kind === 'sound');
    const editable = track.kind === 'stem' || sel.scope === 'riga' || hits;
    // A group of different instruments has no single waveform or replacement sample.
    const shared = track.kind === 'sound' && !!track.ref && ids.every(id => st.model.byId.get(id).ref === track.ref);
    el.suono.hidden = voice || !editable || (multi && !shared);
    el.cambia.hidden = !editable || multi || track.kind !== 'sound';
    el.togli.hidden = el.togli.disabled = !hits;
    const pause=actions.pauseSelectedHits && ['colpo','colpi'].includes(sel.scope);
    el.togli.textContent = pause ? 'Spegni' : 'Togli';
    el.togli.title = pause ? 'Spegni i punti selezionati (M) · Canc per eliminarli' : 'Togli i colpi selezionati (CANC)';
    el.lettere.hidden = el.voce.hidden && el.suono.hidden && el.cambia.hidden && el.togli.hidden;
    root.classList.toggle('dock-voce', voice);
    if (el.form) el.form.hidden = voice || !st.liveClaude;
    if (input) input.placeholder = voice ? 'Chiedi all’AI di mixare la voce…' : 'Chiedi all’AI…';
    el.onda.hidden = multi || voice;
    if (multi || voice) {
      clearTimeout(retry);
      shownKey = null;
    } else {
      tries = 0;
      wave(track, sel);
    }
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest ? e.target.closest('[data-az]') : null;
    if (!b || b.disabled) return;
    const sel = store.state.selection || {};
    const track = selectedTracks(sel)[0] || null;
    if (b.dataset.az === 'chiudi') actions.select(null);
    else if (b.dataset.az === 'inquadra') store.services.views?.tela?.frameSelection?.();
    else if (b.dataset.az === 'seleziona') store.services.views?.tela?.openSelection?.();
    else if (b.dataset.az === 'intensita') store.services.views?.tela?.openActions({edit:'velocity'});
    else if (b.dataset.az === 'azioni') store.services.views?.tela?.openActions();
    else if (b.dataset.az === 'voce' || (b.dataset.az === 'ascolta' && !el.voce.hidden)) {
      store.services.ascolta?.compare(b.dataset.az === 'ascolta');
    }
    else if (b.dataset.az === 'ascolta') actions.listenSelection();
    else if (b.dataset.az === 'passaggio') actions.listenSelection(true);
    else if (b.dataset.az === 'suono') actions.openView('scolpisci', { track, selection: sel });
    else if (b.dataset.az === 'cambia') actions.openView('costellazione', { track, selection: sel });
    else if (b.dataset.az === 'togli' && !actions.pauseSelectedHits?.()) actions.removeSelectedHits?.();
  });

  if (el.form && input) {
    let focused;
    input.addEventListener('focus', () => { focused = actions.context?.(); });
    el.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = input.value.trim();
      if (!t) return;
      if (store.state.liveClaude) actions.ask(t, focused || actions.context?.());
      input.value = '';
      input.blur();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        input.value = '';
        input.blur();
      }
    });
  }

  const off = store.on('change', (keys) => {
    if (keys.some((k) => k === 'selection' || k === 'quickSolo' || k === 'voiceRec' || k === 'liveClaude' || k === 'model' || k === 'view' || k === 'project')) refresh();
    else if (keys.includes('ascolta') || keys.includes('passaggio')) listening();
  });
  refresh();
  return {
    refresh,
    stop() {
      clearTimeout(retry);
      offRows();
      mixer.stop();
      off();
    },
  };
}

export default { initDock, columnsFromSamples, columnsFromEnvelope, selectionLabel };
