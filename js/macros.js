import { t as ui } from './lingua.js';
import { guessRole } from './costellazione-geo.js';
import { val, luceFromNorm, spazioFromNorm, sporcoBake, attaccoBake, fmtNumT } from './scolpisci-geo.js';
import { initScene } from './scena.js';
import { isVoice, selRows, songGrid, selZone } from './vista-geo.js';

const profiles = {
  shaker: ['Shaker', ui('Tutti gli shaker', 'All shakers'), 'coda', 'luce', 'pan', 'spazio'],
  kick: [ui('Cassa', 'Kick'), ui('Tutte le casse', 'All kicks'), 'altezza', 'coda', 'attacco', 'sporco'],
  snare: [ui('Rullante', 'Snare'), ui('Tutti i rullanti', 'All snares'), 'altezza', 'attacco', 'coda', 'spazio'],
  clap: ['Clap', ui('Tutti i clap', 'All claps'), 'attacco', 'coda', 'luce', 'spazio'],
  hat: ['Hi-hat', ui('Tutti gli hi-hat', 'All hi-hats'), 'coda', 'luce', 'attacco', 'pan'],
  cymbal: [ui('Piatti', 'Cymbals'), ui('Tutti i piatti', 'All cymbals'), 'coda', 'luce', 'spazio', 'pan'],
  perc: [ui('Percussioni', 'Percussion'), ui('Tutte le percussioni', 'All percussion'), 'altezza', 'coda', 'luce', 'pan'],
  bass: [ui('Basso', 'Bass'), ui('Tutti i bassi', 'All bass tracks'), 'altezza', 'luce', 'sporco', 'gain_db'],
  melody: [ui('Melodia', 'Melody'), ui('Tutte le melodie', 'All melodies'), 'altezza', 'luce', 'spazio', 'pan'],
  fx: [ui('Effetti', 'Effects'), ui('Tutti gli effetti', 'All effects'), 'coda', 'sporco', 'pan', 'spazio'],
  voice: [ui('Voce', 'Voice'), ui('Tutte le voci', 'All voices'), 'gain_db', 'luce', 'spazio', 'pan'],
  stem: ['Audio', null, 'gain_db', 'pan', 'luce', 'spazio'],
  sample: [ui('Campione', 'Sample'), null, 'altezza', 'coda', 'luce', 'spazio'],
};

export function profile(t, sample) {
  const { ruolo: role, categoria } = guessRole(t.ref, t, sample);
  const file = guessRole(t.ref);
  const name = guessRole(t.id).ruolo;
  if (t.kind === 'stem') {
    if (isVoice(t)) return 'voice';
    return ({music:'melody',bass:'bass',drums:'perc',fx:'fx'})[t.bus] || 'stem';
  }
  // Some packs mark every percussion as "perc", including the shaker folder.
  const hints = sample ? [role, categoria, file.ruolo, name] : [role, file.ruolo, name];
  for (const hint of hints) {
    if (sample?.upload && (hint === 'perc' || hint === 'drums')) return 'perc';
    if (!hint || hint === 'perc') continue;
    if (/^shaker/.test(hint)) return 'shaker';
    if (/^(kick|snare|clap|hat)(_|$)/.test(hint)) return hint.split('_')[0];
    if (/^(crash|ride|cymbal)/.test(hint)) return 'cymbal';
    if (/^(808|bass|sub_bass)/.test(hint)) return 'bass';
    if (/^(vocal|vox|voce|choir)/.test(hint)) return 'voice';
    if (/^(riser|impact|fx|whoosh|downlifter|ambience|foley)/.test(hint)) return 'fx';
    if (/^(keys|synth|pad|lead|piano|guitar|strings|melod|woodwind|sax|brass|organ|world)/.test(hint)) return 'melody';
  }
  if (role === 'perc' || file.categoria === 'perc' || /^(tom|rim)$/.test(role)) return 'perc';
  for (const category of [file.categoria, String(t.bus).toLowerCase()]) {
    if (['bass', 'basso'].includes(category)) return 'bass';
    if (['fx', 'sfx'].includes(category)) return 'fx';
    if (['vocal', 'vocals', 'voce'].includes(category)) return 'voice';
    if (['melody', 'keys', 'synth', 'melodic', 'music', 'melodia'].includes(category)) return 'melody';
  }
  return 'sample';
}

const controls = {
  altezza: [ui('Accorda', 'Tune'), -12, 12, 1, val.semis],
  coda: [ui('Coda', 'Tail'), 0.05, 2, 0.01, n => ({ n: fmtNumT(n * 100, 0), u: '%' })],
  attacco: [ui('Attacco', 'Attack'), 0, 1, 0.01, n => val.attacco(attaccoBake(n))],
  sporco: [ui('Saturazione', 'Saturation'), 0, 0.7, 0.01, n => val.sporco(sporcoBake(n))],
  luce: [ui('Luce', 'Brightness'), 0, 1, 0.02, n => val.luce(luceFromNorm(n))],
  spazio: [ui('Spazio', 'Space'), 0, 1, 0.01, n => val.spazio(spazioFromNorm(n))],
  pan: ['Pan', -1, 1, 0.01, val.pan],
  gain_db: ['Volume', -40, 12, 0.1, val.volume],
};

function available(keys, tracks, canBake) {
  const bake = canBake && new Set(tracks.map(t => t.ref)).size === 1;
  function safe(key) {
    if (key === 'coda') return tracks.every(t => t.kind === 'sound');
    if (key === 'attacco' || key === 'sporco') return bake;
    if (key === 'altezza') {
      return tracks.every(t => t.root_midi != null) || (bake && tracks.every(t => t.root_midi == null));
    }
    return true;
  }
  return [...new Set([...keys, 'luce', 'gain_db', 'pan', 'spazio', ...Object.keys(controls)])]
    .filter(safe).map(key => {
      const [label, min, max, step, format] = controls[key];
      return { key, label, min, max: key === 'coda' && !bake ? 1 : max, step, format };
    });
}

// Dots in a 112 × 72 viewBox. Grouped strokes let the browser animate the
// four layers without rebuilding individual points on every frame.
function constellation(key, n) {
  const paths = ['', '', '', ''];
  const tau = 2 * Math.PI;
  const dot = (x, y, layer) => {
    paths[layer] += `M${x.toFixed(1)} ${y.toFixed(1)}h.01`;
  };
  if (key === 'luce') {
    for (let ray = 0; ray < 24; ray++) {
      const a = ray * tau / 24;
      const length = 2 + Math.floor((ray % 2 ? 2 : 4) * n);
      for (let j = 0; j < length; j++) {
        const r = 9 + j * 4.5;
        dot(r * Math.cos(a), r * Math.sin(a), (ray + j) % 4);
      }
    }
  } else if (key === 'spazio') {
    for (let ring = 0; ring < 4; ring++) {
      const r = 8 + ring * (6 + 6 * n);
      for (let j = 0; j < 12 + 14 * ring; j++) {
        const a = tau * j / (12 + 14 * ring);
        dot(r * Math.cos(a), (4 + r * .38) * Math.sin(a) + (ring - 1.5) * 5, 3 - ring);
      }
    }
  } else if (key === 'pan') {
    for (const side of [-1, 1]) {
      const emphasis = .5 + side * (n - .5);
      for (let j = 0; j < 36; j++) {
        const a = tau * j / 36;
        for (let k = 0; k < 2; k++) {
          const r = 16 + 10 * emphasis - 5 * k;
          dot(side * 23 + r * Math.cos(a), r * Math.sin(a), Math.round(2 * emphasis) + k);
        }
      }
    }
    for (let j = -4; j <= 4; j++) dot(72 * (n - .5), 4 * j, 3);
  } else if (key === 'sporco') {
    // Smooth signal gradually clipped into a square wave.
    for (let i = 0; i <= 36; i++) {
      const a = i / 36;
      for (let j = 0; j < 4; j++) {
        const v = Math.sin(tau * (a * 1.5 - .125 + j * .025));
        dot(96 * (a - .5), (18 + 4 * j) * Math.tanh(v * (.9 + 5 * n)), j);
      }
    }
  } else if (key === 'gain_db') {
    for (let i = -10; i <= 10; i++) {
      const height = Math.round((2 + n * 6) * Math.cos(i * Math.PI / 22) ** 2);
      for (let j = -height; j <= height; j++) dot(i * 4.6, j * 4, (i + 10) % 4);
    }
  } else if (key === 'altezza') {
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i <= 32; i++) {
        const a = i / 32;
        dot(94 * (a - .5), 17 * Math.sin(tau * (a * (1 + 2 * n) + j * .055)) + (j - 1.5) * 6, j);
      }
    }
  } else if (key === 'attacco') {
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const peak = .04 + .55 * n;
      const h = Math.min(t / peak, Math.exp(-3.2 * (t - peak)));
      for (let j = 0; j < 4; j++) dot(93 * (t - .5), 23 - h * (53 - j * 11) - j * 3, 3 - j);
    }
  } else {
    for (let i = 0; i <= 29; i++) {
      const t = i / 29;
      const h = 30 * Math.exp(-t * (4 - n * 3)) * (1 - t ** 5);
      for (let j = 0; j < 4; j++) dot(-46 + 92 * t, (j / 1.5 - 1) * h, (i + j) % 4);
    }
  }
  return paths.map((d, i) => `<path d="${d}" style="--phase:${i}" opacity="${.43 + .19 * i}" stroke-width="${1.4 + i * .35}"/>`).join('');
}

export function initMacros({ store, panel, trackId, quickControl, quickValues, pending, canPoint, onMovement, onConfirm, onCancel, onExit, onTool, onExpand }) {
  if (!panel || typeof document === 'undefined') return { refresh() {}, stop() {}, clearTool: () => false };
  const root = document.createElement('section');
  root.className = 'sc-macros';
  panel.classList.add('macros-attive');
  panel.appendChild(root);
  root.innerHTML = `
    <button class="sc-reveal" type="button" aria-expanded="false" aria-label="${ui('Controlli del suono', 'Sound controls')}" title="${ui('Controlli del suono', 'Sound controls')}">
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3">
        <path d="M1 5h4m4 0h10M1 15h10m4 0h4"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="15" r="2"/>
      </svg>
    </button>
    <div class="sc-scope">
      <button type="button" data-point hidden aria-pressed="false" title="${ui('Scegli una parte del campione e trascina per modellarla', 'Choose part of the sample and drag to shape it')}">${ui('Punto', 'Point')}</button>
      <button type="button" data-scope="sel">${ui('Selezione', 'Selection')}</button>
      <button type="button" data-scope="row">${ui('Tutta la riga', 'Entire row')}</button>
      <button type="button" data-scope="family"></button>
    </div>
    <div class="sc-scena"></div>
    <div class="sc-sliders"></div>
    <button class="sc-more" type="button">${ui('Altre ›', 'More ›')}</button>
    <div class="sc-apply">
      <button type="button" data-action="apply">${ui('Tieni · Tab', 'Keep · Tab')}</button>
      <button type="button" data-action="cancel">${ui('Scarta · Esc', 'Discard · Esc')}</button>
    </div>`;
  const find = selector => root.querySelector(selector);
  const reveal = find('.sc-reveal');
  let expanded = false;
  function expand(value) {
    expanded = value;
    root.classList.toggle('sc-expanded',value);
    reveal?.setAttribute('aria-expanded',String(value));
    onExpand?.(value);
  }
  const sliders = find('.sc-sliders');
  const scene = initScene(root, store, pending, onMovement);
  const scope = Object.fromEntries(['sel', 'row', 'family'].map(k => [k, find(`[data-scope="${k}"]`)]));
  const point = find('[data-point]');
  const more = find('.sc-more');
  const apply = find('[data-action="apply"]');
  const cancel = find('[data-action="cancel"]');
  let original = null, family = [], signature = '', rows = [], id = trackId || store.state.selection?.tracks?.[0];
  let turn = null, dragging = null, lastSelection = store.state.selection;
  let tool = null, second = false, skipClick = false;

  function selectTool(next) {
    if (tool === next) return false;
    tool = next;
    point?.setAttribute?.('aria-pressed', String(tool === 'punto'));
    for (const row of rows) {
      row.box.classList.toggle('sc-chosen', tool === row.key);
      row.input.setAttribute?.('aria-description', tool === row.key ? 'Attivo sulla forma' : 'Spazio per attivare sulla forma');
    }
    onTool?.(tool);
    return true;
  }
  const clearTool = () => selectTool(null);

  function paint(row, value) {
    if (row.shown === value) return;
    row.shown = value;
    const { n, u } = row.format(value);
    row.output.textContent = u ? n + ' ' + u : n;
    row.input.setAttribute?.('aria-valuetext', row.output.textContent);
    row.svg.innerHTML = constellation(row.key, Math.min(1, Math.max(0, (value - row.min) / (row.max - row.min))));
  }

  function refresh() {
    const { model, selection: sel } = store.state;
    if (sel !== lastSelection) {
      lastSelection = sel;
      dragging = turn = null;
      if (sel?.tracks?.length && id !== sel.tracks[0]) {
        id = sel.tracks[0];
        original = null;
      }
    }
    const ids = sel?.tracks?.includes(id) ? sel.tracks : [];
    const track = model?.byId?.get(id);
    root.hidden = !track;
    if (!track) return;
    if (point) point.hidden = !canPoint?.();
    scene.refresh(id);
    const familyOf = t => profile(t, store.services.api?.soundInfo?.(t.ref));
    const kind = familyOf(track);
    const [title, plural, ...keys] = profiles[kind];
    // Family selection is for samples. Whole-row links may also include audio.
    family = plural && track.kind === 'sound'
      ? [id, ...model.tracks.filter(t => t.kind === 'sound' && t.id !== id && familyOf(t) === kind).map(t => t.id)]
      : [];
    const rowScope = !ids.length || (ids.length === 1 && (!sel.scope || sel.scope === 'riga') && !sel.hits?.length && !sel.bars);
    const groupScope = family.length > 1 && sel?.scope === 'riga' && ids.length === family.length &&
      family.every(key => ids.includes(key));
    if (!rowScope && !groupScope) original = sel;
    if (original?.tracks?.some(k => !model.byId.has(k))) original = null;
    scope.sel.hidden = !original;
    scope.family.hidden = family.length < 2;
    scope.family.textContent = plural ? plural + ' · ' + family.length : '';
    for (const [k, button] of Object.entries(scope)) {
      button.setAttribute?.('aria-pressed', String(k === (groupScope ? 'family' : rowScope ? 'row' : 'sel')));
    }
    const whole = !sel?.scope || sel.scope === 'riga';
    const tracks = (!whole && track.kind === 'stem') || !ids.length ? [track] :
      ids.map(k => model.byId.get(k)).filter(t => t && (whole || t.kind === 'sound'));
    const all = available(keys, tracks, !!(store.state.caps?.scolpisci && store.services.api?.sculpt));
    if (all.length <= 4) second = false;
    more.hidden = all.length <= 4;
    more.textContent = second ? ui('‹ Principali', '‹ Main') : ui('Altre ›', 'More ›');
    sliders.setAttribute?.('aria-label', title);
    const next = second ? all.slice(4) : all.slice(0, 4);
    const sig = next.map(c => c.key + c.max).join(',');
    if (signature !== sig) {
      signature = sig;
      if (tool !== 'punto' && !next.some(c => c.key === tool)) clearTool();
      sliders.innerHTML = next.map(c => {
        const horizontal = c.key === 'pan';
        const hint = horizontal ? ui('Trascina a sinistra o a destra', 'Drag left or right') : ui('Trascina in alto o in basso', 'Drag up or down');
        return `<div data-tool="${c.key}" title="${hint} · ${ui('Clic per usare la forma', 'Click to use the shape')}">
          <svg viewBox="-56 -36 112 72" aria-hidden="true" data-cloud="${c.key}"></svg>
          <span>${c.label}</span><output data-value="${c.key}"></output>
          <input aria-label="${c.label}" aria-orientation="${horizontal ? 'horizontal' : 'vertical'}"
            type="range" name="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}">
        </div>`;
      }).join('');
      rows = next.map(c => ({ ...c, input: sliders.querySelector(`[name="${c.key}"]`),
        box: sliders.querySelector(`[data-tool="${c.key}"]`), svg: sliders.querySelector(`[data-cloud="${c.key}"]`),
        output: sliders.querySelector(`[data-value="${c.key}"]`) }));
    }
    const values = quickValues();
    for (const row of rows) {
      const value = values?.[row.key];
      row.input.disabled = !Number.isFinite(value);
      row.box.classList.toggle('sc-chosen', row.key === tool);
      if (row === dragging) continue;
      row.box.classList.toggle('sc-off', row.input.disabled);
      if (row.input.disabled) {
        row.output.textContent = '—';
        row.shown = null;
      }
      else {
        row.input.value = String(value);
        paint(row, value);
      }
    }
    find('.sc-apply').hidden = !pending?.();
  }

  function adjust(row, raw, commit) {
    const stepped = row.min + Math.round((raw - row.min) / row.step) * row.step;
    const value = Number(Math.max(row.min, Math.min(row.max, stepped)).toFixed(3));
    dragging = commit ? null : row;
    row.input.value = String(value);
    paint(row, value);
    if (quickControl(row.key, value, commit) === false) {
      dragging = null;
      refresh();
    }
  }

  function handle(e) {
    const target = e.target;
    const row = rows.find(c => target === c.input || target === c.box);
    if (e.type === 'click') {
      if (e.detail > 0) target.blur?.();
      if (target === reveal) return expand(!expanded);
      if (target === point) return selectTool(tool === 'punto' ? null : 'punto');
      if (target.getAttribute?.('aria-pressed') === 'true') return;
      if (row && !row.input.disabled) {
        if (!skipClick) selectTool(tool === row.key ? null : row.key);
        skipClick = false;
      } else if (target === more) {
        second = !second;
        refresh();
      } else if (target === apply) onConfirm?.();
      else if (target === cancel) onCancel?.();
      else if (target === scope.sel && original) store.services.actions.select(original);
      else if (target === scope.row) store.services.actions.select(selRows([id]));
      else if (target === scope.family && family.length > 1) {
        const { selection, model } = store.state;
        const bars = selection.scope === 'zona' && selection.bars;
        const group = bars ? family.filter(k => model.byId.get(k).active.subarray(...bars).some(Boolean)) : family;
        store.services.actions.select(bars ? selZone(songGrid(model), model, group, bars) : selRows(group));
      }
      return;
    }
    if (e.type === 'keydown') {
      if (e.key === 'Tab' || e.metaKey || e.ctrlKey || e.altKey) return;
      e.stopPropagation();
      if (e.key === 'Escape') {
        target.blur?.();
        if (pending?.()) onCancel?.();
        else if (!clearTool()) onExit?.();
      }
      if (!row || row.input.disabled) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === 'Enter' && pending?.()) onConfirm?.();
        else selectTool(tool === row.key ? null : row.key);
      }
      // Jump past the handles' neutral zones when using arrow keys.
      if (['ArrowLeft','ArrowDown','ArrowUp','ArrowRight'].includes(e.key)) {
        const direction = ['ArrowLeft','ArrowDown'].includes(e.key) ? -1 : 1;
        const step = { coda: .05, attacco: .04, sporco: .04, spazio: .02 }[row.key];
        if (step) {
          e.preventDefault();
          adjust(row, Number(target.value) + direction * step, true);
        }
      }
      return;
    }
    if (!row || row.input.disabled) return;
    if (e.type === 'input' || e.type === 'change') {
      adjust(row, Number(target.value), e.type === 'change');
      return;
    }
    if (e.type === 'pointerdown') {
      if (e.button !== 0 || turn) return;
      e.preventDefault();
      target.setPointerCapture(e.pointerId);
      skipClick = false;
      turn = { id: e.pointerId, x: e.clientX, y: e.clientY, initial: Number(row.input.value) };
      return;
    }
    if (!turn || e.pointerId !== turn.id) return;
    const end = e.type !== 'pointermove';
    const delta = row.key === 'pan' ? e.clientX - turn.x : turn.y - e.clientY;
    if (Math.abs(delta) > 3) skipClick = true;
    if (skipClick) {
      const range = (row.max - row.min) / (e.shiftKey ? 510 : 150);
      if (e.type === 'pointercancel') { dragging = null; onCancel?.(); }
      else adjust(row, turn.initial + delta * range, end);
    }
    if (end) turn = null;
  }

  const events = ['click', 'input', 'change', 'keydown', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
  for (const type of events) root.addEventListener(type, handle);
  refresh();
  return {
    refresh, clearTool,
    collapse() {
      if (!expanded) return false;
      expand(false);
      return true;
    },
    endGesture() {
      if (turn) skipClick = true;
      turn = dragging = null;
    },
    stop() {
      scene.stop?.();
      clearTool();
      for (const type of events) root.removeEventListener(type, handle);
      root.remove();
      panel.classList.remove('macros-attive');
    },
  };
}
