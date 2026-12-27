// Fixed time bins. The renderer can change its tessellation without changing
// the measured shape or the correspondence between a gesture and sample time.
import { colorTransfer, sporcoBake } from './scolpisci-geo.js';

const N = 128;
const traces = new WeakMap();
const resolution = 16;

// Signed extremes of short adjacent windows. Keep the two polarities
// separate, including anti-phase stereo. No re-read of PCM while dragging.
export function peakTrace(rings, amount = 0) {
  const trace = traces.get(rings);
  if (!trace) return null;
  const settings = sporcoBake(amount)?.parametri;
  if (!settings) return trace;
  const key = settings.drive || -settings.bits;
  if (trace.key !== key) {
    const shape = colorTransfer(settings.drive,settings.bits);
    const positive = trace.positive.map(shape), negative = trace.negative.map(shape);
    let before=0, after=0;
    for (let k=0;k<positive.length;k++) {
      before+=trace.positive[k]**2+trace.negative[k]**2;
      after+=positive[k]**2+negative[k]**2;
    }
    trace.colored = {positive, negative, peak:shape(trace.peak), lift:before ? (after/before)**.16 : 1};
    trace.key = key;
  }
  return trace.colored;
}
const WINDOW = 256;
const cache = new WeakMap();
const balances = new WeakMap();
const powers = new WeakMap();

// In sample time, before the channel strip. Keep the 4 × 128 measurements
// already made by measure(), never a second PCM copy or a new audio graph.
export function bandPowers(buf) {
  if (!powers.has(buf)) profileOf(buf);
  return powers.get(buf);
}

// Share the same measurement between the sample and mix views. This is
// the energy distribution of the recording, independent of track gain.
export function bandBalance(buf) {
  if (!balances.has(buf)) profileOf(buf);
  return balances.get(buf);
}

// Trapezoidal one-pole filters with cutoffs in Hz, independent of sample rate.
function coefficient(hz, sr) {
  const g = Math.tan(Math.PI * Math.min(.45, hz / sr));
  return g / (1 + g);
}

function measure(buf, sr, length, trace, prior, lo=0, hi=N, region) {
  const bins = Array.from({ length: region ? 1 : N }, () => ({
    peak: 0, power: 0, width: 0, crossings: 0, low: 0, mid: 0, high: 0, air: 0
  }));
  if (prior) {
    for (let i=0;i<N;i++) if (i<lo || i>=hi) bins[i]=prior.bins[i];
    for (const key of ['positive','negative']) {
      trace[key].set(prior[key]);
      trace[key].fill(0,lo*resolution,hi*resolution);
    }
  }
  const a = coefficient(200, sr), b = coefficient(1000, sr), c = coefficient(4000, sr);
  let left;
  // Add channel energies so that a wide, phase-inverted sound stays visible.
  for (let ch = 0; ch < (buf.numberOfChannels ?? 1) && length; ch++) {
    const data = buf.getChannelData(ch);
    if (!ch) left = data;
    let s0 = 0, s1 = 0, s2 = 0, prev = 0, next = -1;
    for (let i = lo; i < hi; i++) {
      const start = region?.start ?? Math.floor(i * length / N);
      const width = region?.length ?? Math.max(1, Math.floor((i + 1) * length / N) - start);
      // For long stems sample the start, middle and end of each bin.
      // Keep consecutive frames within each probe to preserve frequencies.
      // Inspect every frame of editable samples, even a lone impulse.
      const probes = region?.count ?? (length > Math.min(15 * sr, 768000) && width > 3 * WINDOW ? 3 : 1);
      const size = region?.size ?? (probes === 1 ? width : WINDOW);
      const bin = bins[i];
      let peak = 0, power = 0, side = 0, crossings = 0, low = 0, mid = 0, high = 0, air = 0;
      for (let p = 0; p < probes; p++) {
        const first = start + Math.floor(p * (width - size) / Math.max(1,probes-1));
        if (first !== next) {
          const initial = data[first];
          prev = Number.isFinite(initial) ? initial : 0;
          s0 = s1 = s2 = first ? prev : 0;
        }
        next = first + size;
        const sub = resolution/width;
        for (let j = first; j < next; j++) {
          const raw = data[j];
          const v = Number.isFinite(raw) ? raw : 0;
          if (trace) {
            const k = resolution*i + Math.floor((j-start)*sub);
            if (v>trace.positive[k]) trace.positive[k]=v;
            if (v<trace.negative[k]) trace.negative[k]=v;
            if (v * prev < 0) crossings++;
            if (v) prev = v;
          }
          peak = Math.max(peak, Math.abs(v));
          power += v * v;
          if (ch === 1) {
            const l = left[j];
            side += ((Number.isFinite(l) ? l : 0) - v) ** 2;
          }
          const l = s0 + a * (v - s0), m = s1 + b * (v - s1), h = s2 + c * (v - s2);
          s0 = 2 * l - s0;
          s1 = 2 * m - s1;
          s2 = 2 * h - s2;
          low += l * l;
          mid += (m - l) ** 2;
          high += (h - m) ** 2;
          air += (v - h) ** 2;
        }
      }
      const n = probes * size;
      bin.peak = Math.max(bin.peak, peak);
      bin.power += power / n;
      // Side energy as a fraction of mid + side energy, first stereo pair.
      if (ch === 1 && bin.power) bin.width = Math.min(1, side / (2 * n * bin.power));
      bin.crossings += crossings / n * (power / n);
      bin.low += low / n;
      bin.mid += mid / n;
      bin.high += high / n;
      bin.air += air / n;
    }
  }
  return bins;
}

// Read the actual touched interval, including sub-bin transients on long
// stems. Larger intervals keep both boundaries and a bounded number of
// contiguous windows. Callers may reuse the result until the trial changes.
export function localMeasure(buffer, at, radius, maxWindows=32) {
  if (!buffer?.getChannelData || !Number.isFinite(at) || !Number.isFinite(radius) || radius<0) return null;
  const n=buffer.length ?? buffer.getChannelData(0).length;
  if (!n) return null;
  const center=at*(n-1), half=Math.max(1,radius*n);
  const start=Math.max(0,Math.ceil(center-half));
  const length=Math.min(n,Math.floor(center+half)+1)-start;
  if (length<1) return null;
  const limit=Math.max(2,Math.min(32,Math.floor(maxWindows) || 32));
  const sampled=length>limit*1024;
  const region={start,length,count:sampled ? limit : 1,size:sampled ? 1024 : length};
  const [bin]=measure(buffer,buffer.sampleRate || 48000,n,null,null,0,1,region);
  const energy=[bin.low,bin.mid,bin.high,bin.air];
  const total=energy.reduce((a,b)=>a+b,0);
  return {peak:bin.peak,rms:Math.sqrt(bin.power/(buffer.numberOfChannels || 1)),
    width:bin.width,bands:energy.map(v=>total ? v/total : 0),sampled};
}

export function profileOf(buf) {
  const saved = cache.get(buf);
  if (saved) return saved;
  return analyse(buf);
}

function analyse(buf, reference, prior, lo, hi) {
  const sr = buf.sampleRate || 48000;
  const length = buf.length ?? buf.getChannelData(0).length;
  const trace = {positive:new Float32Array(resolution*N),negative:new Float32Array(resolution*N)};
  trace.probed = length > Math.min(15 * sr, 768000) && length > N * 3 * WINDOW;
  trace.channels = buf.numberOfChannels || 1;
  const bins = trace.bins = measure(buf, sr, length, trace, prior, lo, hi);
  const names = ['low','mid','high','air'];
  const channels = trace.channels;
  const energy = names.map(band => bins.reduce((sum, bin) => sum + bin[band], 0));
  powers.set(buf, names.map(band => Float32Array.from(bins, bin => bin[band] / channels)));
  const total = energy.reduce((s,v) => s+v,0);
  balances.set(buf, energy.map(v => total ? v/total : 0));
  // Smooth short windows over a few milliseconds, stopping at real rests.
  // Keep the raw peak separate so even a one-frame attack remains visible.
  const span = Math.min(3, Math.floor(.004 * sr * N / Math.max(1, length)));
  let maxPeak = 0, maxRms = 0;
  let previous = null;
  const rings = bins.map((bin, i) => {
    let { power, crossings, low, mid, high, air } = bin;
    let count = 1;
    if (power) {
      for (let side = -1; side <= 1; side += 2) {
        for (let k = 1; k <= span; k++) {
          const other = bins[i + side * k];
          if (!other?.power) break;
          power += other.power;
          crossings += other.crossings;
          low += other.low;
          mid += other.mid;
          high += other.high;
          air += other.air;
          count++;
        }
      }
    }
    const rms = Math.min(Math.sqrt(power / count), bin.peak * Math.sqrt(buf.numberOfChannels ?? 1));
    maxPeak = Math.max(maxPeak, bin.peak);
    maxRms = Math.max(maxRms, rms);
    const zcr = power ? Math.min(1, crossings / power * sr / 48000) : 0;
    // Band proportions isolate changes in spectral shape from volume.
    const total = low + mid + high + air;
    const bands = power && total ? [low / total, mid / total, high / total, air / total] : null;
    const light = bands ? .32 * bands[1] + .66 * bands[2] + bands[3] : 0;
    let flux = 0;
    if (bands && previous) {
      for (let j = 0; j < bands.length; j++) flux += .5 * Math.abs(bands[j] - previous[j]);
    }
    previous = bands;
    return { u: 0, radius: 0, strength: rms, zcr, timbre: 0, light, flux: Math.min(1, flux) };
  });
  trace.rms=maxRms;
  if (reference) {
    // A width stroke can turn mono into stereo. Channel powers are summed,
    // so two identical channels must double the reference power as well.
    const ref=traces.get(reference);
    maxPeak=ref.peak;
    maxRms=ref.rms*Math.sqrt(channels/ref.channels);
  }
  let distance = 0, timbre = 0;
  for (let i = 0; i < N; i++) {
    const ring = rings[i];
    ring.strength = .45 * (bins[i].peak / (maxPeak || 1)) + .55 * (ring.strength / (maxRms || 1));
    ring.radius = Math.sqrt(ring.strength);
    // Same time warp and accumulated twist as nuvola.surface.
    const step = .22 + ring.radius;
    ring.u = distance + step / 2;
    distance += step;
    timbre += Math.min(1, ring.zcr * 5) * ring.strength / N;
    ring.timbre = timbre;
  }
  for (let i=0;i<N;i++) rings[i].u=reference ? reference[i].u : rings[i].u/distance;
  trace.peak = maxPeak;
  traces.set(rings,trace);
  cache.set(buf, rings);
  return rings;
}

// A drag rewrites a private preview buffer. Keep the time axis and level
// reference of the original recording until the gesture is committed.
export function previewProfile(buffer,original,previous,{at,radius}) {
  const lo=Math.max(0,Math.floor((at-radius)*N)-1);
  const hi=Math.min(N,Math.ceil((at+radius)*N)+1);
  const prior=traces.get(previous || original);
  if (prior.channels!==(buffer.numberOfChannels || 1)) return analyse(buffer,original);
  return analyse(buffer,original,prior,lo,hi);
}

// The four display pigments follow the same filters as the mix view.
// Return -1 at a rest, where filter memory alone could suggest a band.
export function dominantBand({power,low,mid,high,air}) {
  if (!power) return -1;
  const max = Math.max(low,mid,high,air);
  return max === low ? 0 : max === mid ? 1 : max === high ? 2 : 3;
}

// Aggregate cached probes in sample time. Fractional coverage avoids
// jumping between two bins on a very narrow moving selection.
export function regionMeasure(rings, from, to, detailed=false) {
  const trace = traces.get(rings);
  if (!trace) return null;
  const start = Math.max(0,from) * N, end = Math.min(1,to) * N;
  if (!(start < end)) return null;
  let power=0, side=0, low=0, mid=0, high=0, air=0, peak=0;
  for (let i=Math.floor(start);i<end;i++) {
    const b=trace.bins[i], weight=Math.min(i+1,end)-Math.max(i,start);
    power+=weight*b.power;
    side+=weight*b.power*b.width;
    low+=weight*b.low;
    mid+=weight*b.mid;
    high+=weight*b.high;
    air+=weight*b.air;
    if (trace.probed) peak=Math.max(peak,b.peak);
  }
  if (!trace.probed) {
    for (let i=Math.floor(start*resolution);i<end*resolution;i++) {
      peak=Math.max(peak,trace.positive[i],-trace.negative[i]);
    }
  }
  const band=dominantBand({power,low,mid,high,air});
  const result={peak, band:peak ? band : -1, width:peak && power ? side/power : 0};
  if (detailed) {
    const total=low+mid+high+air;
    result.rms=peak ? Math.sqrt(power/((end-start)*trace.channels)) : 0;
    result.bands=[low,mid,high,air].map(v=>peak && total ? v/total : 0);
    result.sampled=trace.probed;
  }
  return result;
}

// Bins are exact over the body of ordinary clips. Inspect raw frames for
// tiny windows and sparse stems where a whole-file probe can miss the edit.
// A new preview gets new rings even when the audio buffer is recycled.
const latest = new WeakMap();
export function focusMeasure(buffer,rings,zone,count=1) {
  const {at,radius,from,to}=zone;
  const prior=latest.get(rings);
  if (prior && prior.at===at && prior.radius===radius && prior.count===count) return prior.result;
  const sparse=traces.get(rings)?.probed;
  const budget=Math.min(32,Math.max(2,Math.floor(48/count)));
  let result;
  if (sparse || (to-from)*N<2 || (to-from)*buffer.length<=budget*1024) {
    result=localMeasure(buffer,at,radius,budget);
    if (result) result.band=result.peak ? result.bands.indexOf(Math.max(...result.bands)) : -1;
  } else result=regionMeasure(rings,from,to,true);
  latest.set(rings,{at,radius,count,result});
  return result;
}

// A source contributes its mean power, independent of channel count,
// sample rate and clip length. This is a pre-strip guide, not a phase sum.
export function groupMeasure(parts) {
  const energy=[0,0,0,0];
  let power=0, side=0, peak=0, sampled=false;
  for (const part of parts) {
    const p=part.rms**2;
    power+=p;
    side+=p*part.width;
    for (let b=0;b<4;b++) energy[b]+=p*part.bands[b];
    peak=Math.max(peak,part.peak);
    sampled ||= part.sampled;
  }
  return {peak,rms:Math.sqrt(power/(parts.length || 1)),sampled,
    width:power ? side/power : 0,bands:energy.map(v=>power ? v/power : 0),
    band:power ? energy.indexOf(Math.max(...energy)) : -1};
}
