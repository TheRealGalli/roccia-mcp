import { t as ui } from './lingua.js';
import { openAutomation } from './automazione.js';
import { changeMovement, checkMovement } from './automazione-curve.js';
import { songGrid, selZone, selRows } from './vista-geo.js';

export { changeMovement };

export function activeIn(track, range) {
  return !range || track.active.subarray(range[0], range[1]).some(Boolean);
}

// The end points are explicit so the movement never depends on a filter tail.
export function movement(kind, from, to, genre = '') {
  const latin = /reggaeton|dembow|latin/i.test(genre);
  const low = latin ? 650 : /trap|drill/i.test(genre) ? 250 : 400;
  const span = to - from;
  const open = [[from, low], [from + .72 * span, 3500], [to, 20000]];
  if (kind === 'apri') return { type: 'lp', points: open };
  if (kind === 'chiudi') return { type: 'lp', points: open.map(([b,hz], i) => [b, open[2-i][1]]) };
  const points = [];
  const steps = kind === 'onda' ? 2 : 8;
  for (let i = 0; i <= span * steps; ++i) {
    const x = i / steps;
    const value = kind === 'onda' ? (i % 2 ? .55 : -.55) :
      latin ? [low, 9000, 1700, 6000, low, 1400, 8000, 1800][i % 8] : i % 2 ? 11000 : low;
    points.push([from + x, value]);
  }
  if (points.at(-1)[0] < to) points.push([to, points[0][1]]);
  return { type: kind === 'onda' ? 'pan' : 'lp', points };
}

export function initScene(root, store, pending, onMovement) {
  const bar = root.querySelector('.sc-scena');
  if (!bar?.replaceChildren) return { refresh() {} };
  const { actions } = store.services;
  let lastModel, lastSelection, lastTrack, lastPending, closeEditor;
  function refresh(id) {
    const { model, selection: sel } = store.state;
    const busy = pending?.();
    if (model === lastModel && sel === lastSelection && id === lastTrack && busy === lastPending) return;
    lastTrack = id; lastModel = model; lastSelection = sel; lastPending = busy;
    const track = model?.byId.get(id);
    bar.hidden = !track || busy;
    if (bar.hidden) return;
    const range = sel?.scope === 'zona' ? sel.bars : null;
    const ids = sel?.tracks?.includes(id) ? sel.tracks : [id];
    const sections = model.sections.filter(s => s.to > s.from && s.from >= 0 && s.to <= model.bars);
    bar.replaceChildren();
    function list(aria, options, value, choose) {
      const field = document.createElement('select');
      field.setAttribute('aria-label', aria);
      field.title = aria;
      for (const [key,label,disabled] of options) {
        const opt = new Option(label, key);
        opt.disabled = !!disabled;
        field.add(opt);
      }
      field.value = value;
      field.onchange = () => { const key = field.value; field.value = value; field.blur(); choose(key); };
      field.onkeydown = e => e.stopPropagation();
      bar.appendChild(field);
    }
    const select = (tracks, times) => {
      const next = times ? selZone(songGrid(model), model, tracks, times) : selRows(tracks);
      actions.select(next);
      if (times && model.byId.get(tracks[0]).kind === 'stem') actions.openView('scolpisci', { track: tracks[0] });
    };
    const exact = range && sections.find(s => s.from === range[0] && s.to === range[1]);
    const options = [['all',ui('Brano intero', 'Entire song')], ...sections.map(s => [s.name, (s.title || s.name) + ' · ' + s.from + '–' + s.to,
      !activeIn(track, [s.from, s.to])])];
    const custom = !exact && sel?.scope && sel.scope !== 'riga';
    if (custom) options.unshift(['custom', range ? ui('Battute ', 'Bars ') + range.join('–') : ui('Colpi scelti', 'Selected hits'), true]);
    if (sections.length || custom) list(ui('Sezione del brano', 'Song section'), options, custom ? 'custom' : exact?.name || 'all', key => {
      const s = sections.find(s => s.name === key);
      const times = s ? [s.from,s.to] : null;
      const partial = times && ids.length > 1 && ids.some(k => model.byId.get(k)?.kind === 'stem');
      if (partial) return actions.toast?.(ui('Per una sezione audio scegli un solo strumento.', 'Choose a single instrument for an audio section.'));
      select(ids.filter(k => activeIn(model.byId.get(k), times)), times);
    });
    const tracks = model.tracks.filter(t => t.ref && activeIn(t, range));
    list(ui('Strumento nella sezione', 'Instrument in section'), tracks.map(t => [t.id, t.id]), id, key => select([key], range));
    if (sel?.scope === 'colpo' || sel?.scope === 'colpi') return;
    function openEditor() {
      if (store.state.voiceRec || store.state.version === 'live')
        return actions.toast?.(ui('Apri una versione salvata e concludi la registrazione prima di modificare la curva.', 'Open a saved version and finish recording before editing the curve.'));
      try {
        closeEditor?.();
        closeEditor = openAutomation(store, [id, ...ids.filter(k => k !== id)], range);
      } catch (e) { actions.toast?.(e.message, 'errore'); }
    }
    const draw = ['disegna', ui('Disegna o registra…', 'Draw or record…')];
    if (track.kind !== 'sound' && range) {
      list(ui('Movimento', 'Movement'), [['',ui('Movimento', 'Movement'),true],draw], '', openEditor);
      return;
    }
    const others = tracks.filter(t => (!range || t.kind === 'sound') && t.id !== id);
    if (others.length) list(ui('Collega o scollega uno strumento nella stessa sezione', 'Link or unlink an instrument in this section'),
      [['', ids.length > 1 ? ui('Collegati · ', 'Linked · ') + ids.length : ui('+ Collega', '+ Link'), true],
        ...others.map(t => [t.id, (ids.includes(t.id) ? '✓ ' : '+ ') + t.id])], '', key =>
        select(ids.includes(key) ? ids.filter(k => k !== key) : [...ids, key], range));
    list(ui('Prova un movimento sulle tracce scelte', 'Try a movement on selected tracks'), [['',ui('Movimento', 'Movement'),true],['apri',ui('Apri filtro', 'Open filter')],
      ['chiudi',ui('Chiudi filtro', 'Close filter')],['ritmo',ui('Pulsazione', 'Pulse')],['onda',ui('Oscilla S/D', 'Pan L/R')],draw], '', key => {
      if (key === 'disegna') return openEditor();
      const [from,to] = range || [0, model.bars];
      const curve = movement(key, from, to, model.genre);
      try { checkMovement(model.arr, ids, curve, [from, to]); }
      catch (e) { return actions.toast?.(e.message, 'errore'); }
      onMovement?.(curve);
    });
  }
  return { refresh, stop() { closeEditor?.(); closeEditor = null; } };
}
