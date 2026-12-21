// Estimate which sources produced a facet at the instant it was touched.
// The FFT is still the measured mix. Individual sources here are modelled
// from dry PCM, not stems separated from that stereo signal.
import { automationAt, dbToLin, lowerBound, planSound, planStem, stemPlacements, songEndOf, trackAudible } from './audio.js';

import { Momentary } from './livelli.js';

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
      const skip = (hit.offset_s || 0)/hit.rate;
      const from = skip+Math.max(0, start-hit.start), to = skip+Math.min(hit.dur, end-hit.start);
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

// A stereo render has no isolated mixer channels. Reconstruct the dry signal
// from the score and cached PCM, without changing transport or starting voices.
// Scratch space is reused across tracks. No PCM is retained between updates.
export function estimateLevels(records, state, time, cached) {
  const {model, mute, solo, loop} = state;
  const rate = 48000, frames = rate * .4;
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const end = Math.max(0,time);
  const windows = [[end-.4,end,0]];
  if (loop) {
    const start = loop[0]*model.barS, stop = loop[1]*model.barS;
    if (end>=start && end<stop && end-start<.4 && stop-start>=.4) {
      const prev = .4-(end-start);
      windows.splice(0,1,[stop-prev,stop,0],[start,end,Math.round(prev*rate)]);
    }
  }
  return records.map(({track,buffer}) => {
    if (!trackAudible(track,mute,solo)) return -Infinity;
    const buf = buffer || cached?.(track.ref);
    if (!buf?.numberOfChannels || !buf.duration) return null;
    const {hits,longest} = placements(model,track,buf.duration);
    let active = false;
    const stereo = buf.numberOfChannels>1;
    for (const [from,to,offset] of windows) {
      for (let j=lowerBound(hits,from-longest); j<hits.length && hits[j].start<to; j++) {
        const hit = hits[j];
        const until = Math.min(to,hit.start+hit.dur);
        if (until<=from) continue;
        if (!active) {
          left.fill(0);
          if (stereo) right.fill(0);
          active = true;
        }
        const begin = Math.max(0,Math.ceil((hit.start-from)*rate));
        const count = Math.min(frames-offset,Math.ceil((until-from)*rate));
        const speed = buf.sampleRate*hit.rate;
        const l = buf.getChannelData(0), r = stereo && buf.getChannelData(1);
        for (let i=begin; i<count; i++) {
          const age = from-hit.start+i/rate;
          const index = Math.max(0,Math.floor(age*speed+(hit.offset_s || 0)*buf.sampleRate));
          if (index>=l.length) break;
          const gain = hit.fade ? hit.gain*Math.min(1,(hit.dur-age)/hit.fade) : hit.gain;
          left[i+offset] += l[index]*gain;
          if (stereo) right[i+offset] += r[index]*gain;
        }
      }
    }
    if (!active) return -Infinity;
    let db = track.gain_db || 0;
    for (const curve of track.automation || []) {
      if (curve.type==='volume') db += automationAt(curve.points,time/model.barS) ?? 0;
    }
    return new Momentary(rate,1).push([stereo ? [left,right] : [left]],frames)[0]+db;
  });
}
