// Pure DSP. This function also runs inside a Blob worker when the page is opened from disk.
// Inputs are private copies, never the Web Audio cache. Duration stays fixed to preserve loop positions.
export function processVoice(channels, sampleRate, params) {
  const { tune, clarity, presence, double, space, bpm } = params;
  const sr = sampleRate, n = channels[0].length;
  const at = (data, pos) => {
    const j = Math.floor(pos);
    if (j < 0 || j >= n - 1) return 0;
    return data[j] + (pos - j) * (data[j + 1] - data[j]);
  };

  // Estimate the period on a reduced-rate copy. An unvoiced frame passes through unchanged.
  function periods(x, hop) {
    const stride = Math.max(1, Math.round(sr / 8000));
    const rate = sr / stride, lo = Math.floor(rate / 1000), hi = Math.ceil(rate / 70);
    const y = new Float32Array(Math.floor(n / stride));
    for (let i = 0; i < y.length; i++) {
      let sum = 0;
      for (let j = 0; j < stride; j++) sum += x[i * stride + j];
      y[i] = sum / stride;
    }
    const lags = new Float32Array(Math.ceil(n / hop) + 1);
    const corr = new Float32Array(hi + 2);
    for (let frame = 0; frame < lags.length; frame++) {
      const centre = Math.round(frame * hop / stride);
      if (centre < hi || centre + hi * 2 + 1 >= y.length) continue;
      let best = 0;
      for (let lag = lo - 1; lag <= hi + 1; lag++) {
        let product = 0, power = 0;
        for (let j = centre - hi; j < centre + hi; j++) {
          const a = y[j], b = y[j + lag];
          product += a * b;
          power += a * a + b * b;
        }
        corr[lag] = power > .0005 ? 2 * product / power : 0;
        if (corr[lag] > best) best = corr[lag];
      }
      for (let k = lo; k <= hi; k++) {
        const a = corr[k - 1], b = corr[k], c = corr[k + 1];
        if (b < .8 || b < .94 * best || b <= a || b < c) continue;
        lags[frame] = stride * (k + .5 * (a - c) / (a - 2 * b + c));
        break;
      }
    }
    return lags;
  }

  // Two interpolated taps one local period apart. Crossfading at the wrap lets us
  // correct small deviations from the closest semitone without stretching the take.
  function tuneChannel(x, lags, hop) {
    const src = x.slice();
    let phase = 0, wet = 0, period = 0, drift = 0;
    const slew = 1 - Math.exp(-1 / (sr * .004));
    for (let i = 0; i < n; i++) {
      if (i % hop === 0) {
        const f = i / hop;
        const lag = lags[f];
        drift = 0;
        if (lag) {
          const pitch = 69 + 12 * Math.log2(sr / lag / 440);
          drift = (2 ** ((Math.round(pitch) - pitch) * tune / 12) - 1) / lag;
          period = lag;
        }
      }
      const target = drift && i > period && i + period + 1 < n ? 1 : 0;
      wet += (target - wet) * slew;
      if (wet < .0001) { phase = 0; continue; }
      phase += drift;
      phase -= Math.floor(phase);
      const pos = i + phase * period;
      const corrected = (1 - phase) * at(src, pos) + phase * at(src, pos - period);
      x[i] += wet * (corrected - x[i]);
    }
  }

  if (tune) {
    const hop = Math.round(.015 * sr);
    const lags = periods(channels[0], hop);
    for (const x of channels) tuneChannel(x, lags, hop);
  }

  // Dynamic de-essing and compression. Link gain reduction across stereo channels.
  const attack = 1 - Math.exp(-1 / (.004 * sr)), release = 1 - Math.exp(-1 / (.09 * sr));
  const high = 1 - Math.exp(-2 * Math.PI * 4500 / sr);
  const smooth = new Float64Array(channels.length);
  const threshold = .25 - presence * .16;
  let env = 0, sibilance = 0;
  if (clarity || presence) for (let i = 0; i < n; i++) {
    let peak = 0, hiss = 0;
    for (let c = 0; c < channels.length; c++) {
      const v = channels[c][i];
      smooth[c] += high * (v - smooth[c]);
      peak = Math.max(peak, Math.abs(v));
      hiss = Math.max(hiss, Math.abs(v - smooth[c]));
    }
    env += (peak > env ? attack : release) * (peak - env);
    sibilance += (hiss > sibilance ? attack * 3 : release * 3) * (hiss - sibilance);
    const cut = Math.min(1, Math.max(0, (sibilance / (env + .006) - .23) * 2)) * clarity;
    const gain = (1 + presence * .35) * Math.pow(Math.min(1, threshold / (env + 1e-8)), .7 * presence);
    for (let c = 0; c < channels.length; c++) {
      const x = channels[c];
      x[i] = (x[i] + cut * (smooth[c] - x[i])) * gain;
    }
  }

  // Modulated doubles, a dotted eighth echo and a damped room decaying over two beats.
  const beat = 60 / bpm, delay = Math.round(sr * beat * .75);
  const out = double && channels.length === 1 ? [channels[0], channels[0].slice()] : channels;
  let max = 0;
  for (let c = 0; c < out.length; c++) {
    const x = out[c];
    if (double) {
      const dry = x.slice();
      for (let i = 0; i < n; i++) {
        const offset = .019 + c * .009 + .003 * Math.sin(2 * Math.PI * (.42 + c * .08) * i / sr);
        x[i] = .95 * dry[i] + .42 * double * at(dry, i - sr * offset);
      }
    }
    if (space) {
      const echo = new Float32Array(delay);
      const taps = [.0297, .0371, .0411, .0437].map(seconds => ({
        line: new Float32Array(Math.round(sr * (seconds + .0013 * c))),
        feedback: .001 ** (seconds / (beat * 2)), low: 0,
      }));
      for (let i = 0; i < n; i++) {
        const d = echo[i % delay];
        echo[i % delay] = x[i] + d * .3;
        let wet = 0;
        for (const tap of taps) {
          const k = i % tap.line.length;
          tap.low += .46 * (tap.line[k] - tap.low);
          tap.line[k] = x[i] + tap.low * tap.feedback;
          wet += tap.low;
        }
        x[i] += space * (.26 * d + .09 * wet);
      }
    }
    for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(x[i]));
  }
  if (max > .98) for (const x of out) for (let i = 0; i < n; i++) x[i] *= .98 / max;
  return out;
}
