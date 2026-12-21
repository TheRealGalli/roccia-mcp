// Self-contained so a file:// build can run calibrate.toString() in a Blob worker.
// Accept AudioBuffer or {sampleRate, channels:[Float32Array,...]}. Clip times and
// offsets are seconds. The caller retains ownership of every input sample.
export function calibrate({ voices = [], backing = [] }) {
  const hz = 12000, size = 600, step = size / hz;
  const warnings = [];
  if (!voices.length) warnings.push('Registra una voce da confrontare con la base.');
  const lin = db => 10 ** ((Number.isFinite(db) ? db : 0) / 20);
  const db = power => Math.max(-96, 10 * Math.log10(power || 1e-12));
  const round = x => Math.round(x * 10) / 10;
  const rows = voices.map((v, i) => ({
    id: v.id, name: 'Voce ' + (v.id === 'voce-2' ? 2 : v.id === 'voce' ? 1 : i + 1),
    gain: lin(v.db), clipped: false, windows: [],
  }));

  // Combine coincident clips in phase, keeping stereo channels separate.
  // Scratch memory stays constant regardless of take length or number of stems.
  function stream(tracks, voice) {
    const clips = [];
    // Same stereo balance as preview. Each vocal stream holds one track.
    const pan = voice ? Math.max(-1, Math.min(1, tracks[0].pan || 0)) : 0;
    const gainL = Math.min(1, 1-pan), gainR = Math.min(1, 1+pan);
    for (const track of tracks) {
      const buf = track.buffer;
      if (!(buf?.sampleRate > 0)) continue;
      const l = buf.channels?.[0] ?? buf.getChannelData(0);
      const r = buf.channels?.[1] ?? (buf.numberOfChannels > 1 ? buf.getChannelData(1) : l);
      for (const clip of track.clips ?? [{ start: 0 }]) {
        const { start = 0, offset = 0, rate = 1, gain = 1 } = clip;
        if (!(rate > 0 && gain > 0)) continue;
        const end = Math.min(clip.end ?? Infinity, start + (l.length / buf.sampleRate - offset) / rate);
        const first = Math.max(0, Math.round(hz * (start + Math.max(0, -offset / rate))));
        const last = Math.round(end * hz);
        if (!Number.isFinite(first + last) || last <= first) continue;
        clips.push({ l, r, first, last, stride: rate * buf.sampleRate / hz,
          origin: (offset - start * rate) * buf.sampleRate, gain: gain * (voice ? 1 : lin(track.db)) });
      }
    }
    clips.sort((a,b) => a.first - b.first);
    let next = 0;
    const active = [];
    const mono = pan === 0 && clips.every(c => c.l === c.r);
    const left = new Float32Array(size), right = mono ? left : new Float32Array(size);
    function read(t) {
      left.fill(0);
      if (!mono) right.fill(0);
      let rawPeak = 0;
      while (next < clips.length && clips[next].first < t + size) active.push(clips[next++]);
      for (let k = active.length - 1; k >= 0; k--) {
        const c = active[k];
        if (c.last <= t) { active.splice(k, 1); continue; }
        const { l, r, stride, origin, gain } = c;
        const stop = Math.min(t + size, c.last);
        let i = Math.max(t, c.first);
        let pos = Math.max(0, Math.round(origin + i * stride));
        // Native mono takes at 24/48 kHz need neither a second channel
        // nor a fractional cursor. Keep the general path for other rates.
        if (mono && Number.isInteger(stride) && pos + (stop-i) * stride <= l.length) {
          let peak = 0;
          for (; i < stop; i++) {
            let sum = 0;
            for (let j = 0; j < stride; j++) {
              const x = l[pos++];
              sum += x;
              peak = Math.max(peak,Math.abs(x));
            }
            left[i-t] += sum * gain / stride;
          }
          if (voice && peak >= .999) voice.clipped = true;
          rawPeak = Math.max(rawPeak,peak * gain);
          continue;
        }
        for (; i < stop; i++) {
          const until = Math.min(l.length, Math.round(origin + (i + 1) * stride));
          // Average before decimation. Detect full-scale input before either
          // averaging or fader attenuation can hide an overloaded recording.
          let a = 0, b = 0;
          const count = Math.max(1, until - pos);
          for (let j = pos; j < pos + count; j++) {
            const x = l[j] || 0, y = r[j] || 0;
            a += x;
            b += y;
            const sample = Math.max(Math.abs(x), Math.abs(y));
            rawPeak = Math.max(rawPeak, sample * gain);
            if (voice && sample >= .999) voice.clipped = true;
          }
          left[i-t] += a * gainL * gain / count;
          if (!mono) right[i-t] += b * gainR * gain / count;
          pos = until;
        }
      }
      return { left, right, rawPeak };
    }
    return { clips, read };
  }

  // Band-pass centred on the same broad Presenza bell exposed in Frequenze.
  // Compare energy in the band to broadband power, independent of input gain.
  const omega = 2 * Math.PI * 2200 / hz, alpha = Math.sin(omega) / (2 * .73);
  const b = alpha / (1 + alpha), a1 = 2 * Math.cos(omega) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
  function measure({ left, right, rawPeak }) {
    let power = 0, band = 0, peak = rawPeak;
    const channels = left === right ? [left] : [left,right];
    for (const ch of channels) {
      let u = 0, v = 0;
      for (let i = 0; i < size; i++) {
        const x = ch[i];
        const y = b * x + u;
        u = a1 * y + v;
        v = -b * x - a2 * y;
        band += y * y;
        power += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
    }
    const count = channels.length * size;
    return { power: power / count, band: band / count, peak };
  }

  // Read coincident lanes in lockstep. Keep only the cross product per
  // window, so the two PCM scratch buffers can be reused for the whole song.
  const occupied = new Set();
  const sources = rows.map((row,i) => {
    const src = stream([voices[i]],row);
    for (const clip of src.clips) {
      for (let t = Math.floor(clip.first / size) * size; t < clip.last; t += size) occupied.add(t);
    }
    return src;
  });
  const products = new Map();
  for (const t of [...occupied].sort((a,b) => a-b)) {
    let first;
    for (let i = 0; i < sources.length; i++) {
      const samples = sources[i].read(t);
      if (!samples.rawPeak) continue;
      const m = measure(samples);
      if (m.power <= 1e-7) continue;
      rows[i].windows.push({t,...m});
      if (first) {
        let product = 0;
        for (let j = 0; j < size; j++) {
          product += first.left[j]*samples.left[j] + first.right[j]*samples.right[j];
        }
        products.set(t, product / (2 * size));
      } else first = samples;
    }
  }

  const timeline = new Map();
  for (const row of rows) {
    // A phrase can occupy less than 10% of a long take with room tone.
    // Use a sustained 150 ms floor for the reference, not a single click.
    const levels = row.windows.map(w => w.power).sort((a,b) => a-b);
    let loud = levels[Math.floor(.9 * levels.length)] || 0;
    for (let i = 2; i < row.windows.length; i++) {
      const a = row.windows[i-2], b = row.windows[i-1], c = row.windows[i];
      if (c.t - a.t === 2 * size) loud = Math.max(loud, Math.min(a.power,b.power,c.power));
    }
    if (row.clipped) warnings.push(row.name + ' · possibile clipping, riduci il livello in ingresso.');
    if (db(loud) < -48) warnings.push(row.name + ' · segnale troppo basso. Controlla il microfono.');
    // Gate on the recording, not on its current position in the mixer.
    row.windows = row.windows.filter(w => w.power >= Math.max(1e-6, loud * .01));
    row.usable = db(loud) >= -48;
    for (const w of row.windows) {
      if (!timeline.has(w.t)) timeline.set(w.t, { t:w.t, parts:[], power:0 });
      const f = timeline.get(w.t);
      f.parts.push({ row, peak:w.peak, power:w.power, band:w.band });
      f.power += w.power * row.gain ** 2;
    }
  }

  const base = stream(backing);
  const active = [...timeline.values()].sort((a,b) => a.t - b.t);
  let overlap = 0, dot = 0, norm = 0;
  for (const f of active) {
    f.base = measure(base.read(f.t));
    if (f.parts.length !== 2) continue;
    const [a,b] = f.parts;
    f.cross = products.get(f.t) || 0;
    f.power = Math.max(0, f.power + 2 * f.cross * a.row.gain * b.row.gain);
    if (!a.row.usable || !b.row.usable || f.base.power < 1e-6) continue;
    f.pair = true;
    overlap++;
    dot += f.cross;
    norm += Math.sqrt(a.power * b.power);
  }
  // Estimate coherence across the phrase, not independently per window.
  // Never compensate destructive interference by raising both faders.
  const coherence = norm ? Math.max(-1,Math.min(1,dot / norm)) : 0;
  const reinforcement = Math.max(0,coherence);
  const cancellation = coherence < -.8;
  if (cancellation) warnings.push('Le due voci si cancellano in parte. Ascoltale una alla volta e controlla la fase prima di alzare il volume.');
  const tracks = rows.map(row => {
    let power = 0, band = 0, target = 0, paired = 0, combined = 0;
    for (const w of row.windows) {
      const { base, pair } = timeline.get(w.t);
      if (base.power < 1e-6) continue;
      power += w.power;
      band += w.band;
      // Target the combined voices 3 dB below the backing. Share the
      // allowance between two voices only where both actually sing.
      // Weight reinforcement by actual sung energy, so a quiet overlap
      // does not attenuate loud solo passages like a doubled chorus.
      combined += w.power * (pair ? 1 + reinforcement : 1);
      target += base.power * (pair ? .5 : 1);
      paired++;
    }
    let deltaDb = 0;
    const eq = [];
    if (!paired && row.usable) warnings.push(row.name + ' · nessuna base udibile mentre canti.');
    if (paired && row.usable) {
      const delta = db(target / paired) - 3 - db(combined / paired * row.gain ** 2);
      if (Math.abs(delta) >= .75) deltaDb = round(Math.min(row.clipped || cancellation ? 0 : 6, Math.max(-6, delta)));
      const ratio = band / power;
      if (ratio < .12 && !row.clipped && !cancellation) eq.push([2200, ratio < .06 ? 1.5 : .8, .73]);
      else if (ratio > .52) eq.push([2200, -1, .73]);
    }
    const boost = Math.max(0, eq[0]?.[1] || 0);
    row.proposed = row.gain * lin(deltaDb + boost);
    row.powerGain = (row.gain * lin(deltaDb)) ** 2;
    row.eqGain = lin(eq[0]?.[1]) ** 2 - 1;
    return { id:row.id, deltaDb, eq, activeSeconds:row.windows.length * step, pairedSeconds:row.usable ? paired * step : 0 };
  });

  // Short-window peak sums reserve room for coincident voices and EQ.
  // This is a conservative suggestion on the sung parts, not a true-peak meter.
  let peak = 0, voicePower = 0, basePower = 0, afterPower = 0;
  const bins = [];
  let firstPaired, pairedWindows = 0;
  const hasPair = tracks.some(t => t.pairedSeconds);
  const first = active[0]?.t ?? 0;
  const width = Math.max(1, Math.ceil(((active.at(-1)?.t ?? 0) - first + size) / (96 * size))) * size;
  for (const f of active) {
    let sum = f.base.peak, after = 0, scale = 1;
    for (const {row, peak, power, band} of f.parts) {
      sum += peak * row.proposed;
      const factor = (1 + row.eqGain * band / power) * row.powerGain;
      after += power * factor;
      if (f.cross) scale *= factor;
    }
    if (f.cross) after = Math.max(0, after + 2 * f.cross * Math.sqrt(scale));
    peak = Math.max(peak, sum);
    // Keep a cappella frames on the chart, but compare like with like
    // and begin the first audition where the two sources meet.
    if (!hasPair || (f.base.power >= 1e-6 && f.parts.some(p => p.row.usable))) {
      if (hasPair) firstPaired ??= f.t / hz;
      pairedWindows++;
      voicePower += f.power;
      basePower += f.base.power;
      afterPower += after;
    }
    const i = Math.floor((f.t - first) / width);
    if (bins.at(-1)?.i !== i) bins.push({ i, time:f.t / hz, v:0, b:0, a:0, n:0 });
    const bin = bins.at(-1);
    if (f.pair) bin.overlapTime ??= f.t / hz;
    bin.end = (f.t + size) / hz;
    bin.v += f.power;
    bin.b += f.base.power;
    bin.a += after;
    bin.n++;
  }
  const peakDb = db(peak ** 2);
  const required = Math.floor((-1.5 - peakDb) * 10) / 10;
  if (required < -6) warnings.push('Picchi alti anche con il master a −6 dB. Abbassa il volume delle tracce.');
  const masterDb = Math.max(-6, Math.min(0, required));
  const masterPower = lin(masterDb) ** 2;
  const levels = (v,b,a,n) => ({
    voiceDb:round(db(v/n)), baseDb:round(db(b/n)),
    afterVoiceDb:round(db(a/n * masterPower)), afterBaseDb:round(db(b/n * masterPower)),
  });
  const frames = bins.map(({time,end,overlapTime,v,b,a,n}) => ({
    time, end, overlapTime, ...levels(v,b,a,n),
  }));
  return { tracks, frames, warnings, firstPaired, overlapSeconds:overlap * step, peakDb:round(peakDb), masterDb,
    ...levels(voicePower,basePower,afterPower,pairedWindows || 1) };
}
