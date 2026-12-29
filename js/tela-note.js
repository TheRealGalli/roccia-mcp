import { t as ui } from './lingua.js';
// The same cell supplies the caption and the note auditioned on click.
// A sample root describes tuning, never a note written by the musician.
import { rateFor } from './audio.js';
import { nomeNota } from './nota.js';
import { roleLabel } from './costellazione-geo.js';
import { projectScore, scoreEvents } from './spartito.js';
import { SPB, busRank, stepOf } from './vista-geo.js';

const scores = new WeakMap();
const lastCell = new WeakMap();

function stemEvents(store, track, model) {
  const { project } = store.state;
  const api = store.services.api;
  if (!project?.p || !api?.readFile) return null;
  let cache = scores.get(project);
  const file = model.arr?.meta?.roccia_score?.file;
  if (!cache || cache.api !== api || cache.path !== project.p || cache.file !== file) {
    cache = { api, path: project.p, file, events: new WeakMap() };
    scores.set(project, cache);
    // No direct writes to the view. A late response can only populate its
    // own project's cache, even when both projects contain a 'lead' stem.
    projectScore(api, project.p, model).then(score => { cache.score = score; });
  }
  if (!cache.score && !model.arr?.meta?.roccia_live?.stem_notes?.[track.id]) return null;
  if (!cache.events.has(track)) cache.events.set(track, scoreEvents(cache.score, track, model, 0, model.bars));
  return cache.events.get(track);
}

export function instrument(track) {
  // Keep the instrument number (e.g. 808) even when its role is just "bass".
  if (/^\d+$/.test(track.id)) return track.id;
  const role = roleLabel(track.role || track.id);
  if (!role || role === roleLabel('perc') || role === roleLabel('drums')) return track.id;
  return role[0] + role.slice(1).toLowerCase();
}

export function beatLabel(step) {
  const beat = Math.floor(step % SPB / 4) + 1;
  const part = ['', '¼', '½', '¾'][step % 4];
  return ui('battuta ', 'bar ') + Math.floor(step / SPB) + ui(' · tempo ', ' · beat ') + beat + part;
}

export function pointInfo(store, track, start, cs) {
  const model = store.state.model;
  const stem = track.kind === 'stem';
  const events = stem ? stemEvents(store, track, model) : track.events;
  const last = lastCell.get(track);
  if (last && last.events === events && last.start === start && last.cs === cs) return last.info;

  // Match the rounded visual grid. Only consult sustained score notes when
  // there is no fresh attack. A percussion key is a stroke, not a pitch.
  const drums = busRank(track.bus) === 0;
  let hits = [], held = [];
  for (const e of events || []) {
    if (!(e.vel > 0)) continue;
    const pos = stepOf(e, model);
    const i = Math.round(pos);
    if (i >= start && i < start + cs && i < model.bars * SPB) hits.push(e);
    else if (stem && !drums && i < start && pos + e.max_s / model.stepS > start) held.push(e);
  }
  const sustain = !hits.length && held.length;
  if (sustain) hits = held;
  const event = hits.reduce((best,e) => !best || e.vel > best.vel ? e : best, null);
  const note = event && !(stem && drums) ? event.note ?? track.note ?? null : null;
  const pitch = nomeNota(note);
  let sound = '';
  const name = instrument(track);
  const step = event && !sustain ? Math.round(stepOf(event, model)) : start;
  if (pitch) {
    const chord = hits.filter(e => Math.abs(e.t - event.t) < 1e-6);
    const names = [pitch];
    for (const e of chord) {
      const n = nomeNota(e.note ?? track.note);
      if (n && !names.includes(n) && names.length < 4) names.push(n);
    }
    const others = hits.length - names.length;
    sound = names.join(' · ') + (others ? ' +' + others : '');
  } else if (event) {
    sound = drums ? hits.length === 1 ? ui('colpo', 'hit') : hits.length + ui(' colpi', ' hits') : ui('campione', 'sample');
  } else if (stem) sound = 'audio';
  const source = stem && event ? (sustain ? ui('MIDI tenuto', 'held MIDI') : 'MIDI') : '';
  const detail = [sound, source, beatLabel(step)].filter(Boolean).join(' · ');
  // The legacy ring renderer reads a single short caption.
  const title = pitch || !sound ? sound : name + ' · ' + sound;
  const info = { name, detail, title, note, event };
  lastCell.set(track, { events, start, cs, info });
  return info;
}

// A tap starts on an attack only when the transport is at rest. Look in
// the touched window first, wrap inside it, then try the rest of the song.
// An explicit loop is a hard boundary even when the wheel shows other bars.
export function nextAttack(store, grid, tracks, win, step) {
  const { model, loop, project } = store.state;
  const { audio, api } = store.services;
  const ids = new Set(tracks);
  const from = (loop?.[0] ?? 0) * SPB;
  const to = Math.min(loop?.[1] ?? model.bars, model.end?.bar ?? model.bars) * SPB;
  const cursor = (store.clock?.() ?? 0) / model.stepS;
  const target = win && step != null ? win.from * SPB + step : Math.floor(cursor);
  const first = win ? win.from * SPB : from;
  const last = win ? first + win.len * SPB : to;
  let best = Infinity, at = Infinity;
  function candidate(time, cell) {
    if (time < from || time >= to) return;
    const rank = (cell < first || cell >= last ? 2 : 0) + (cell < target ? 1 : 0);
    if (rank < best || (rank === best && time < at)) { best = rank; at = time; }
  }
  for (const tg of grid.tracks) {
    if (!ids.has(tg.id)) continue;
    const track = model.tracks[tg.ti];
    if (track.mute) continue;
    if (track.kind === 'stem') {
      // Until an envelope is ready the grid has only beat markers. Within
      // an active part the user can still audition the indicated sixteenth.
      if (tg.src === 'active' && track.active?.[Math.floor(target/SPB)]) candidate(target,target);
      for (let i=from; i<to; i++) if (tg.vel[i]) candidate(i,i);
      continue;
    }
    let duration;
    for (const event of track.events) {
      if (!(event.vel > 0)) continue;
      const pos = stepOf(event, model);
      let time = pos;
      if (event.align_end) {
        duration ??= audio?.sampleCached?.(track.ref,project?.p)?.duration ||
          api?.soundInfo?.(track.ref)?.duration_s || model.stepS;
        time = Math.max(0, pos - duration / rateFor(event.note,track.root_midi) / model.stepS);
      }
      candidate(time,Math.round(pos));
    }
  }
  return Number.isFinite(at) ? at : null;
}

export function cueRows(store, grid, selection, win, step) {
  const { model, playing, quickSolo, loop, voiceRec } = store.state;
  const { actions, audio } = store.services;
  if (!actions?.quickSolo || playing || quickSolo || voiceRec || !selection.tracks.length) return true;
  const at = nextAttack(store, grid, selection.tracks, win, step);
  if (at == null) {
    actions.toast?.(loop ? 'Nessun attacco nel loop · scegli un’altra riga o disattiva il loop' : 'Nessun suono attivo in questa selezione');
    return false;
  }
  audio?.seek?.(at * model.stepS);
  return true;
}
