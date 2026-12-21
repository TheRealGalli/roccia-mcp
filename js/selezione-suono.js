// SUONO and CAMBIA share one immutable plan. Preview only publishes it to audio.
// Confirmation publishes the split and the edits together, in one history entry.
import { buildModel, cellOf } from './model.js';
import { splitHits, splitTrackId, trackHitCells } from './model-split.js';

export function soundPlan(arr, track, selection, linkAudio = false) {
  const sel = selection || {};
  const rows = sel.tracks || [];
  const selected = rows.includes(track);
  const hits = selected ? sel.hits || [] : [];
  const zone = selected && sel.bars && sel.scope !== 'riga';
  const single = selected && (sel.scope === 'colpo' || sel.scope === 'colpi');
  const source = arr?.tracks.find(t => t.id === track);
  const map = new Map();
  let next = arr;
  // Only whole-row gestures can safely include long audio. Replacement
  // in the library and time selections keep their own restrictions.
  const whole = linkAudio && !zone && !single && !hits.length;
  if (source?.stem != null && !whole) map.set(track, track);
  else for (const id of new Set(selected ? [track, ...rows] : [track])) {
    const t = arr?.tracks.find(t => t.id === id);
    if (t?.sound == null && !(whole && t?.stem)) continue;
    if (!single && !zone && !hits.length) {
      map.set(id, id);
      continue;
    }
    const cells = trackHitCells(t);
    const wanted = zone
      ? [...cells].filter(c => c >= sel.bars[0] * 16 && c < sel.bars[1] * 16)
      : [...new Set(hits.filter(h => h.track === id).map(h => cellOf(h.bar, h.step)).filter(c => cells.has(c)))];
    if (!wanted.length) continue;
    if (wanted.length === cells.size) map.set(id, id);
    else {
      map.set(id, splitTrackId(next, id));
      next = splitHits(next, id, wanted.map(c => [Math.floor(c / 16), c % 16]));
    }
  }
  const ids = [...map.values()];
  const remap = id => map.get(id) ?? id;
  const move = h => ({ ...h, track: remap(h.track) });
  return {
    arr: next, ids,
    selection: next === arr ? null : {
      ...sel, tracks: rows.map(remap), hits: sel.hits?.map(move) ?? null, cell: sel.cell ? move(sel.cell) : null,
    },
  };
}

export function previewTargets(state, audio, track, cache, linkAudio = false) {
  const { model, selection } = state;
  if (!model) return [];
  if (cache.model !== model || cache.selection !== selection || cache.track !== track) {
    const plan = soundPlan(model.arr, track, selection, linkAudio);
    const split = plan.arr !== model.arr;
    if (split) {
      // Temporary variants belong to the same solo/mute group as their original.
      const parents = new Map(plan.selection.tracks.map((id, i) => [id, selection.tracks[i]]));
      audio.update(buildModel(plan.arr, model), parents);
    }
    Object.assign(cache, { model, selection, track, split, ids: plan.ids });
  }
  return cache.ids;
}

export function restorePreview(state, audio, cache, reset) {
  for (const id of cache.ids || []) reset(id);
  if (cache.split) audio.update(state.model);
  cache.model = cache.ids = null;
  cache.split = false;
}

export function applySound(store, track, label, edit, linkAudio = false) {
  const { actions } = store.services;
  const { model, selection } = store.state;
  if (!model) return false;
  const plan = soundPlan(model.arr, track, selection, linkAudio);
  if (!plan.ids.length) {
    actions.toast?.('Nessun colpo nella selezione.');
    return false;
  }
  const result = actions.apply(label, () => plan.ids.reduce(edit, plan.arr));
  if (result === null) return false;
  if (plan.selection) actions.select(plan.selection);
  return true;
}
