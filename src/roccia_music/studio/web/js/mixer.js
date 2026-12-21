// The dock controls the whole track, even when only a few hits are selected.
import { edit } from './model.js';
import * as V from './vista-geo.js';

const voice = { hp: 80, lp: 16000, reverb: 0.08 };
const fields = {
  gain_db: { label: 'Volume', min: -60, max: 12, step: 0.5, initial: 0 },
  pan: { label: 'Pan', min: -1, max: 1, step: 0.01, initial: 0 },
  hp: { label: 'Passa-alto', min: 0, max: 1000, step: 1, initial: null, filter: true },
  lp: { label: 'Passa-basso', min: 0, max: 1000, step: 1, initial: null, filter: true },
  reverb: { label: 'Riverbero', min: 0, max: 1, step: 0.01, initial: 0 },
  lufs: { label: 'Obiettivo', min: -24, max: -6, step: 0.5, initial: -9, master: true },
  ceiling_db: { label: 'Tetto', min: -6, max: 0, step: 0.1, initial: -1, master: true },
};

// Log cutoff sliders. The outermost position removes the filter.
function position(key, value) {
  if (!fields[key].filter) return value;
  if (value == null) return key === 'hp' ? 0 : 1000;
  return 1 + Math.round(998 * Math.log(value / 20) / Math.log(1100));
}

function parameter(key, pos) {
  if (!fields[key].filter) return pos;
  if ((key === 'hp' && pos === 0) || (key === 'lp' && pos === 1000)) return null;
  const fraction = Math.max(0, Math.min(1, (pos - 1) / 998));
  return Math.round(20 * 1100 ** fraction);
}

function display(key, value) {
  if (value == null) return 'Off';
  if (key === 'pan') return value === 0 ? 'Centro' : Math.round(Math.abs(value) * 100) + (value < 0 ? ' S' : ' D');
  if (key === 'reverb') return Math.round(value * 100) + '%';
  if (fields[key].filter) return value + ' Hz';
  return String(value).replace('.', ',') + (key === 'lufs' ? ' LUFS' : ' dB');
}

function selected({ selection, model, view }) {
  if (!selection?.scope || !model || view !== 'tela') return [];
  const ids = new Set(selection.tracks);
  if (selection.cell?.track) ids.add(selection.cell.track);
  for (const hit of selection.hits || []) if (hit.track) ids.add(hit.track);
  const tracks = [...ids].map(id => model.byId.get(id));
  if (!tracks.length || tracks.some(t => !t)) return [];
  if (!tracks.every(V.isVoice)) return tracks.length === 1 ? tracks : [];
  // A pair shares one mixer. Imported sessions with more voices need explicit selection.
  if (tracks.length === 1) {
    const voices = model.tracks.filter(V.isVoice);
    if (voices.length === 2) tracks.push(voices.find(t => t !== tracks[0]));
  }
  return tracks;
}

function read(model, track, key) {
  const field = fields[key];
  if (field.master) return { value: model.arr.master?.[key] ?? field.initial };
  if (!(key in voice)) return { value: track[key] ?? field.initial };
  const entries = track.automation.filter(a => a.type === key);
  const pts = entries[0]?.points || [];
  const value = pts[0]?.[1] ?? field.initial;
  const curve = entries.length > 1 || pts.some(p => p[1] !== value) ||
    (field.filter && pts.length > 0 && (pts[0][0] > 0 || pts.at(-1)[0] < model.bars));
  return { value, curve };
}

function change(arr, id, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (fields[key].master) arr = { ...arr, master: { ...arr.master, [key]: value } };
    else if (key in voice) arr = edit.setAutomationConst(arr, id, key, value);
    else arr = edit.setTrackParam(arr, id, key, value);
  }
  return arr;
}

function row([key, { label, min, max, step }]) {
  return `<label><span>${label}</span>
    <input type="range" name="${key}" aria-label="${label}" min="${min}" max="${max}" step="${step}">
    <output data-value="${key}"></output></label>`;
}

export function initMixer({ store, root }) {
  const rows = Object.entries(fields);
  root.innerHTML = `<details>
    <summary>Mixer · traccia intera</summary>
    <div class="mx-notice" hidden></div>
    ${rows.filter(([, f]) => !f.master).map(row).join('')}
    <button type="button" title="Passa-alto 80 Hz · Passa-basso 16 kHz · Riverbero 8%">Preset voce</button>
    <div class="mx-master">Master · solo render</div>
    ${rows.filter(([, f]) => f.master).map(row).join('')}
  </details>`;
  const details = root.querySelector('details');
  const summary = root.querySelector('summary');
  const masterTitle = root.querySelector('.mx-master');
  const notice = root.querySelector('.mx-notice');
  const preset = root.querySelector('button');
  const controls = rows.map(([key]) => ({
    key, input: root.querySelector(`[name="${key}"]`), output: root.querySelector(`[data-value="${key}"]`),
  }));
  let tracks = [], model = null, live = null;

  function linkedGain(value, track) {
    // Move by the same dB delta, clamped to the headroom of the whole group.
    const delta = value - tracks[0].gain_db;
    return Number((track.gain_db + delta).toFixed(6));
  }

  function patchFor(track, key, value) {
    return { [key]: tracks.length > 1 && key === 'gain_db' ? linkedGain(value, track) : value };
  }

  function clearLive() {
    if (!live) return;
    const previous = live;
    live = null;
    for (const track of previous) store.services.audio?.setLive?.(track.id, null);
  }

  function paint({ key, input, output }, value, curve = false, mixed = false) {
    output.textContent = curve ? 'Curva' : mixed ? 'Diversi' : display(key, value);
    input.setAttribute?.('aria-valuetext', output.textContent);
  }

  function refresh() {
    clearLive();
    const next = selected(store.state);
    root.hidden = !next.length;
    const track = next[0];
    // Keep the existing single-track preset for legacy vocal buses too.
    const vocal = track && (V.isVoice(track) || /^(voce|vocals?)$/i.test(track.bus));
    if (track && (track.id !== tracks[0]?.id || next.length !== tracks.length)) {
      details.open = track.kind === 'stem' && vocal;
    }
    tracks = next;
    model = store.state.model;
    if (!track) return;
    const group = tracks.length > 1;
    root.classList.toggle('mx-voices', group);
    summary.textContent = group ? `Mixer voci · ${tracks.length}` : 'Mixer · traccia intera';
    summary.title = group ? tracks.map(t => t.id).join(' · ') : track.id;
    masterTitle.textContent = group ? 'Master brano' : 'Master · solo render';
    masterTitle.title = 'Obiettivo e tetto si applicano solo al render';
    preset.hidden = !vocal;
    const curves = [];
    for (const control of controls) {
      const { input, key } = control;
      const { value, curve } = read(model, track, key);
      const others = fields[key].master ? [] : tracks.slice(1).map(t => read(model, t, key));
      const curved = curve || others.some(v => v.curve);
      const mixed = others.some(v => v.value !== value);
      if (key === 'gain_db') {
        const gains = tracks.map(t => t.gain_db);
        input.min = String(fields[key].min + value - Math.min(...gains));
        input.max = String(fields[key].max + value - Math.max(...gains));
        input.title = group ? `Livello di ${track.id} · le voci si muovono insieme` : '';
      }
      input.value = String(position(key, value));
      paint(control, value, curved, mixed && key !== 'gain_db');
      if (curved) curves.push(fields[key].label);
    }
    notice.hidden = !curves.length;
    notice.textContent = curves.length
      ? curves.join(' · ') + ' — Il cursore sostituisce la curva.' + (preset.hidden ? '' : ' Il preset sostituisce tutte le curve indicate.')
      : '';
  }

  function commit(label, patches) {
    const changes = [];
    for (const [track, patch] of patches) {
      const diff = {};
      for (const [key, value] of Object.entries(patch)) {
        const prev = read(model, track, key);
        if (prev.curve || prev.value !== value) diff[key] = value;
      }
      if (Object.keys(diff).length) changes.push([track.id, diff]);
    }
    try {
      if (changes.length) store.services.actions.apply(label, arr =>
        changes.reduce((next, [id, patch]) => change(next, id, patch), arr));
    } finally {
      refresh();
    }
  }

  function handle(e) {
    if (e.type === 'keydown') {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return;
      e.stopPropagation();
      if (e.key === 'Escape') {
        refresh();
        e.target.blur();
      }
      return;
    }
    const current = selected(store.state);
    if (!tracks.length || model !== store.state.model || tracks.length !== current.length ||
        tracks.some((t, i) => t !== current[i]) || e.type === 'pointercancel') {
      refresh();
      return;
    }
    const name = tracks.length > 1 ? 'Voci' : tracks[0].id;
    if (e.type === 'click') {
      // Return shortcuts to the canvas after a mouse or touch gesture.
      // Keyboard activation keeps focus for the next arrow or Tab.
      if (e.detail > 0) e.target.blur?.();
      if (e.target === preset && !preset.hidden) commit(name + ' · Preset voce', tracks.map(t => [t, voice]));
      return;
    }
    const control = controls.find(c => c.input === e.target);
    if (!control) return;
    const { key, input } = control;
    const { label, master } = fields[key];
    const pos = key === 'gain_db' && tracks.length > 1
      ? Math.min(Number(input.max), Math.max(Number(input.min), Number(input.value)))
      : Number(input.value);
    const value = parameter(key, pos);
    if (e.type === 'input') {
      paint(control, value);
      if (!master) {
        live = tracks;
        // setLive owns the temporary switch to the sampler and restores the previous mode.
        const preview = value ?? (key === 'hp' ? 0 : 1e9);
        for (const t of tracks) store.services.audio?.setLive?.(t.id, patchFor(t, key, preview));
      }
    } else {
      const patches = master ? [[tracks[0], { [key]: value }]] : tracks.map(t => [t, patchFor(t, key, value)]);
      commit((master ? 'Master' : name) + ' · ' + label + ' ' + display(key, value), patches);
    }
  }

  const events = ['input', 'change', 'click', 'keydown', 'pointercancel'];
  for (const type of events) root.addEventListener(type, handle);
  refresh();
  return {
    refresh,
    stop() {
      clearLive();
      for (const type of events) root.removeEventListener(type, handle);
      root.innerHTML = '';
    },
  };
}

export { fields, position, parameter, read, display, change, voice };
