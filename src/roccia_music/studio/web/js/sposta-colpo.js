// A gesture changes one onset, including any notes sounding together on it.
// The committed project is left untouched until the user keeps the trial.
import { buildModel, edit } from './model.js';
import { clamp, SPB, selHits } from './vista-geo.js';

export function destination(from, dx, pps, total, fine) {
  // At overview scale a small movement must not jump several bars.
  // Leave the final attack in a cell which the editor can still reach.
  if (Math.abs(dx) <= 3) return from;
  const delta = fine ? dx / Math.max(100, pps * 4) : Math.round(dx / Math.max(8, pps));
  if (!fine) return from + clamp(delta,-Math.floor(from),Math.max(0,Math.floor(total - .501 - from)));
  return clamp(from + delta, 0, Math.max(from, total - .501));
}

export function moveLabel(model, hit, from, to) {
  const ms = Math.round((to - from) * model.stepS * 1000);
  return hit.id + ' · ' + (ms > 0 ? '+' : ms < 0 ? '−' : '') + Math.abs(ms) + ' ms';
}

export function previewMove(store, hit, from, to) {
  const model = store.state.model;
  const { audio, actions } = store.services;
  if (from === to) return null;
  try {
    const arr = edit.moveHit(model.arr, hit.id, from, to);
    const trial = buildModel(arr, model);
    const label = moveLabel(model, hit, from, to);
    audio?.update?.(trial, null, true);
    let active = true;
    return {
      label,
      finish(keep) {
        if (!active) return;
        active = false;
        if (store.state.model !== model) return;
        if (!keep || actions?.apply?.(label, () => arr) == null) {
          audio?.update?.(model);
          return;
        }
        const cell = Math.round(to);
        actions.select?.(selHits([{ track:hit.id, bar:Math.floor(cell / SPB), step:cell % SPB }]));
      },
    };
  } catch (err) {
    actions?.toast?.(err.message, 'errore');
    return null;
  }
}
