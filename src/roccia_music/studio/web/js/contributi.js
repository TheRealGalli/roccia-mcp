// Estimate which sources produced a facet at the instant it was touched.
// The FFT is still the measured mix. Individual sources here are modelled
// from dry PCM, not stems separated from that stereo signal.
import { automationAt, dbToLin, lowerBound, planSound, planStem, stemPlacements, songEndOf, trackAudible } from './audio.js';

const plans = new WeakMap();
function placements(model, track, duration) {
  const saved = plans.get(track);
  if (saved?.duration === duration && saved.model === model) return saved;
  const endS = songEndOf(model);
  const hits = track.kind === 'stem'
    ? planStem(stemPlacements(track.loops, model.barS, duration), duration, endS)
    : planSound(track.events, { bufDur: duration, root_midi: track.root_midi,
        soundGain: dbToLin(track.sound_gain_db), endS });
  const plan = { model, duration, hits, longest:hits.reduce((d,h)=>Math.max(d,h.dur),0) };
  plans.set(track, plan);
  return plan;
}

// Weight the first and last bins by overlap. A 20 ms attack shouldn't
// count as much as a full beat at the same amplitude.
function energy(bins, start, end, secondsPerBin) {
  const u = Math.max(0, start / secondsPerBin), v = Math.min(bins.length, end / secondsPerBin);
  let sum = 0;
  for (let j = Math.floor(u); j < v; j++) {
    sum += bins[j] * (Math.min(j + 1, v) - Math.max(j, u));
  }
  return sum * secondsPerBin;
}

export function sourcesAt(records, state, time, playing) {
  const { model, mute, solo } = state;
  // Look back while playing. At rest inspect what would sound on play.
  const span = Math.min(.18, model.stepS);
  const end = playing ? Math.max(.001, time) : time + span;
  const start = playing ? Math.max(0, end - span) : time;
  const total = [0,0,0,0];
  const sources = records.map(record => {
    const { track, powers, seconds } = record;
    const audible = trackAudible(track, mute, solo);
    const power = [0,0,0,0], notes = [], strongest = [0,0,0,0];
    const entry = { record, audible, power, notes };
    if (!audible || !powers || !(seconds > 0)) return entry;
    // A held note can start much earlier. Skip only hits whose longest
    // possible tail would already have ended before this listening window.
    const { hits, longest } = placements(model, track, seconds);
    const first = lowerBound(hits, start-longest);
    if (first === hits.length || hits[first].start >= end) return entry;
    let db = track.gain_db || 0;
    for (const curve of track.automation || []) {
      if (curve.type === 'volume') db += automationAt(curve.points, time/model.barS) ?? 0;
    }
    const gain = dbToLin(db);
    for (let j=first; j<hits.length && hits[j].start<end; j++) {
      const hit = hits[j];
      if (hit.start + hit.dur <= start) continue;
      const from = Math.max(0, start-hit.start), to = Math.min(hit.dur, end-hit.start);
      const binS = seconds / hit.rate / powers[0].length;
      const weight = (gain * hit.gain) ** 2 / (end-start);
      for (let i=0; i<4; i++) {
        const part = weight * energy(powers[i], from, to, binS);
        power[i] += part;
        total[i] += part;
        if (part > strongest[i]) {
          strongest[i] = part;
          notes[i] = hit.stem ? null : track.events[hit.i].note;
        }
      }
    }
    return entry;
  });
  return { sources, total };
}

export function rankSources(snapshot, band) {
  const total = snapshot.total[band];
  const estimated = total > 1e-8;
  const rows = snapshot.sources.map(({record, audible, power, notes}) => ({
    record,
    share: !audible ? 0 : estimated ? power[band] / total : record.balance?.[band] ?? 0,
    note: estimated ? notes[band] : null,
    audible,
  }));
  rows.sort((a,b) => b.share - a.share || Number(b.audible) - Number(a.audible) ||
    (b.record.balance?.[band] ?? 0) - (a.record.balance?.[band] ?? 0));
  return { rows, estimated };
}
