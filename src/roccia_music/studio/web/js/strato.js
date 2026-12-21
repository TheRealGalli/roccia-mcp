// A layer follows the chosen attacks, without splitting or re-routing the
// existing part. The same arrangement is heard during the trial and kept.
import { edit, clone, trackEvents, barSeconds } from './model.js';
import { dbToLin, planSound, rateFor } from './audio.js';
import { layerLevel, layerTonic } from './frase.js';

// Model the natural end of the original sound, including its transposition.
// Explicit note lengths take precedence. Reverse swells still end on the beat.
function fitParts(row, original, seconds, stepS, partial) {
  const next = new Map();
  if (partial) {
    const events = original.events;
    for (let i = 1; i < events.length; ++i) {
      const prev = events[i-1];
      if (prev.choke && events[i].t > prev.t) next.set(prev.t, events[i].t - prev.t);
    }
  }
  for (const part of row.parts) {
    if (part.align_end ?? row.align_end) continue;
    const note = part.note ?? row.note;
    const limit = part.max_s ?? row.max_s ?? Infinity;
    const natural = n => seconds > 0 ? seconds / rateFor(n, original.root_midi) : Infinity;
    if (!part.hits || (!next.size && part.hits.every(h => !h[4] && (h[3] ?? note) === note))) {
      const end = natural(note);
      if (end < limit) part.max_s = end;
      continue;
    }
    for (const h of part.hits) {
      const written = h[4] > 0 ? h[4] * stepS : Infinity;
      const end = Math.min(next.get(h[0] * stepS * 16 + h[1] * stepS) ?? Infinity,
        h[4] > 0 ? Infinity : natural(h[3] ?? note));
      if (end < Math.min(limit, written)) {
        if (h.length === 3) h.push(null);
        h[4] = end / stepS;
      }
    }
  }
}

export function projectLayers(model, plan, selection, ref, opts, clip, durationOf) {
  // soundPlan already resolved whole rows vs. a particular range or hit.
  // Borrow only its selected notes. Keep the source, sidechains and IDs intact.
  const source = new Map(plan.selection?.tracks.map((id,i) => [id, selection.tracks[i]]));
  const targets = plan.ids.map(id => source.get(id) ?? id);
  const { arr, layers } = edit.layerSounds(model.arr, targets, ref, opts);
  const stepS = model.stepS ?? barSeconds(arr.bpm) / 16;
  const base = layerTonic(arr.key, opts.root_midi, opts.category);
  const parents = new Map();
  const edges = [];
  let loudest = -Infinity, played = 0;
  for (const [i, id] of targets.entries()) {
    const row = layers.get(id);
    const part = plan.arr.tracks.find(t => t.id === plan.ids[i]);
    const entry = plan.arr.sounds[part.sound];
    const original = model.byId?.get(id) ?? { ...entry, events: trackEvents(arr, part) };
    const partial = id !== part.id;
    if (partial) row.parts = clone(part.parts);
    fitParts(row, original, durationOf(entry.file), stepS, partial);
    // Fill an unpitched rhythm with the nearest tonic for a melodic layer.
    // Leave all written pitches intact, including those of a chord.
    if (base != null && row.note == null && row.parts.some(p =>
        p.note == null && (!p.hits || p.hits.some(h => h[3] == null)))) row.note = base;
    parents.set(row.id, id);
    // Keep the relative levels of soft rows. A boosted source (e.g. a
    // quiet field recording) must not boost the incoming sample with it.
    row.gain_db = Math.min(-5, row.gain_db ?? 0);
    loudest = Math.max(loudest, row.gain_db);
  }
  // Estimate the peak across simultaneous voices, also across rows when
  // several instruments reinforce the same sample on the same downbeat.
  for (const row of layers.values()) {
    const sample = arr.sounds[row.sound];
    const hits = planSound(trackEvents(arr, row), {
      bufDur: clip.duration, root_midi: sample.root_midi,
      soundGain: dbToLin((sample.gain_db ?? 0) + row.gain_db - loudest),
      endS: model.durationS,
    });
    for (const h of hits) {
      played = Math.max(played, h.dur * h.rate);
      edges.push([h.start, h.gain], [h.start + h.dur, -h.gain]);
    }
  }
  if (!edges.length) throw new Error('Nessuna nota da raddoppiare.');
  const level = layerLevel({ gain_db: loudest }, edges, clip, played);
  for (const row of layers.values()) row.gain_db = Math.round((row.gain_db - loudest + level) * 10) / 10;
  return { arr, parents };
}
