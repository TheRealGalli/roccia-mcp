// Timeline geometry and dry vocal levels, upstream of inserts, sends and master.
// The same placement planner drives playback, the canvas and take comping.
import { automationAt, balance, dbToLin, planStem, songEndOf, stemFadeAt, stemPlacements, stemWindow } from './audio.js';

export function voiceClips(track, model, duration) {
  const { barS } = model;
  const clips = [];
  for (const [index, part] of (track.loops || []).entries()) {
    const skip = part.offset_s || 0;
    // Until the WAV header arrives show only the known area. Never predict tails.
    const seconds = duration ?? Math.min(part.lengthBars || Infinity, part.toBar - part.bar) * barS + skip;
    const placements = stemPlacements([part], barS, seconds);
    const period = placements.length > 1 ? placements[1].bar - part.bar : null;
    for (const hit of planStem(placements, seconds, songEndOf(model))) {
      const from = placements[hit.i].bar;
      // 'until' partitions the written repetition range for editing. 'to' is
      // audible time. A sample can stop early or ring across the next repeat.
      const until = placements[hit.i + 1]?.bar ?? part.toBar;
      // Render tails may sound after the canvas ends. A trim written back
      // to the arrangement must still stay inside its legal bar range.
      const to = Math.min(model.bars, from + hit.dur / barS);
      clips.push({ id:track.id, track, index, from, to, until, skip, seconds, hit, period, barS });
    }
  }
  clips.sort((a,b) => a.from - b.from || a.index - b.index);
  // Only vertically split overlapping material. Every visible tail remains
  // independently draggable even when two clips start on the same sample.
  const ends = [];
  for (const c of clips) {
    const free = ends.findIndex(end => end <= c.from + 1e-9);
    c.layer = free < 0 ? ends.length : free;
    ends[c.layer] = c.to;
  }
  return { clips, layers: Math.max(1, ends.length) };
}

export function voiceLevels(track) {
  const curves = (track.automation || []).filter(a =>
    (a.type === 'volume' || a.type === 'pan') && a.points?.length)
    .map(a => ({ type:a.type, points:[...a.points].sort((a,b)=>a[0]-b[0]) }));
  const [left,right] = balance(track.pan);
  const gain = dbToLin(track.gain_db);
  return (bar, l, r) => {
    let v = gain;
    l *= left;
    r *= right;
    for (const { type, points } of curves) {
      const value = automationAt(points, bar);
      if (type === 'volume') v *= dbToLin(value);
      else {
        const [a,b] = balance(value);
        l *= a;
        r *= b;
      }
    }
    return v * Math.max(l,r);
  };
}

// A fully covered 10 ms block uses its cached channel peak. Partial blocks
// and edge fades read only their exact samples while the decoder holds PCM.
function channelPeak(data, c, pcm, window, first, last) {
  const { stride, block } = data;
  const row = data.channels[c], fine = data.detail?.[c];
  let peak = 0;
  const stop = window.skip + last;
  for (let i = window.skip + first; i < stop;) {
    const k = Math.floor(i / stride);
    const next = Math.min(stop, (k + 1) * stride);
    const flat = i >= window.skip + window.attack && next <= window.skip + window.length - window.release;
    if ((flat && i === k * stride && next === i + stride) || (!pcm && !fine)) {
      peak = Math.max(peak, row[k] || 0);
    } else if (flat || !pcm) {
      let j=i;
      if (fine) {
        const begin = pcm ? Math.ceil(i/block) : Math.floor(i/block);
        const end = pcm ? Math.floor(next/block) : Math.ceil(next/block);
        if (end>begin) {
          if (pcm) while (j<begin*block) peak=Math.max(peak,Math.abs(pcm[j++]));
          for (let b=begin;b<end;b++) peak=Math.max(peak,fine[b]);
          j=end*block;
        }
      }
      while (j<next) peak=Math.max(peak,Math.abs(pcm[j++]));
    } else {
      for (let j=i; j<next; j++) peak = Math.max(peak, Math.abs(pcm[j]) * stemFadeAt(window,j-window.skip));
    }
    i = next;
  }
  return peak;
}

export function projectVoice(data, hit, levels, barS, pixelsPerSecond, left, width) {
  const { stride, rate, frames, channels } = data;
  const window = stemWindow(hit, rate, frames);
  const buf = data.source?.deref();
  const pcm = channels.map((_,c) => buf?.getChannelData(c));
  const n = Math.ceil(width);
  const peaks = new Float32Array(n);
  const bands = new Uint32Array(n);
  const frame = x => Math.max(0, Math.min(window.length,
    Math.round((left + Math.min(width,x)) * rate / pixelsPerSecond)));
  for (let x=0; x<n; x++) {
    const first = frame(x), last = frame(x+1);
    if (first >= last) continue;
    const l = channelPeak(data, 0, pcm[0], window, first, last);
    const r = channels[1] ? channelPeak(data, 1, pcm[1], window, first, last) : l;
    if (!l && !r) continue;
    const bar = (hit.start + (first+last) * .5 / rate) / barS;
    peaks[x] = levels(bar, l, r) * hit.gain;
    bands[x] = Math.floor((window.skip + (first+last-1)*.5) / stride);
  }
  return { peaks, bands };
}
