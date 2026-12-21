// Browser bakes for the controls exposed by scolpisci-geo.js. Use a private
// offline graph, independent of the transport, and commit only the final WAV.
import { encodeWav } from './wav.js';

const SR = 48000;
const frames = sec => Math.round(sec * SR);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const supported = new Set(['saturate', 'bitcrush', 'tune_to', 'multiband', 'reverse',
  'filter_sweep', 'convolution_reverb', 'echo_throw', 'stutter', 'tape_stop',
  'underwater', 'radio', 'pitch_shift', 'stretch']);

function number(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Parametro audio fuori intervallo.');
  return value;
}

function length(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('La selezione audio è vuota.');
  if (n > SR * 300) throw new Error('Per elaborare più di cinque minuti scegli una sezione più corta.');
  return n;
}

const blank = n => new AudioBuffer({ numberOfChannels: 2, length: length(n), sampleRate: SR });
const channels = buf => [buf.getChannelData(0), buf.getChannelData(1)];

function cut(source, range) {
  const first = frames(number(range?.inizio_s ?? 0, 0, source.duration));
  const last = range?.fine_s == null ? source.length : Math.min(source.length, frames(number(range.fine_s, 0, Infinity)));
  if (source.numberOfChannels === 2 && !first && last === source.length) return source;
  const out = blank(last - first);
  const fade = Math.min(frames(.002), Math.floor(out.length / 2));
  for (const [c, x] of channels(out).entries()) {
    x.set(source.getChannelData(Math.min(c, source.numberOfChannels - 1)).subarray(first, last));
    for (let i = 0; i < fade; i++) {
      if (first) x[i] *= i / fade;
      if (last < source.length) x[x.length - 1 - i] *= i / fade;
    }
  }
  return out;
}

function graph(buf, n = buf.length) {
  const ctx = new OfflineAudioContext(2, length(n), SR);
  const source = ctx.createBufferSource();
  source.buffer = buf;
  return { ctx, source, render() { source.start(0); return ctx.startRendering(); } };
}

function filter(ctx, input, type, hz, q = Math.SQRT1_2) {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = number(hz, 20, 22000);
  node.Q.value = 20 * Math.log10(q);
  input.connect(node);
  return node;
}

function noise(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

function reverb(buf, name, mix, tail) {
  // Synthetic stereo impulses, deterministic across repeated bakes.
  const room = { 'room-medium': [.009, 1.1, 5400], 'plate-medium': [.015, 2.2, 9600],
    'hall-large': [.032, 3.8, 6600], 'bottle-hall': [.035, 2, 2400] }[name];
  if (!room) throw new Error('Risposta impulsiva non disponibile nel browser.');
  const [pre, decay, hz] = room;
  const { ctx, source, render } = graph(buf, buf.length + frames(number(tail, .01, 5)));
  const ir = blank(frames(Math.min(decay, tail)));
  const rand = noise(774);
  for (const y of channels(ir)) {
    for (let i = frames(pre); i < y.length; i++) y[i] = rand() * Math.exp(-7 * (i / SR - pre) / decay);
  }
  const convolver = ctx.createConvolver();
  convolver.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = number(mix, 0, 1);
  source.connect(ctx.destination);
  source.connect(convolver);
  filter(ctx, filter(ctx, convolver, 'highpass', 200), 'lowpass', hz).connect(wet).connect(ctx.destination);
  return render();
}

function crush(buf, bits, decimate, mix) {
  const scale = 2 ** (number(bits, 2, 24) - 1);
  const step = Math.round(number(decimate, 1, 64));
  number(mix, 0, 1);
  for (const x of channels(buf)) {
    let v;
    for (let i = 0; i < x.length; i++) {
      if (i % step === 0) v = Math.round(x[i] * scale) / scale;
      x[i] += mix * (v - x[i]);
    }
  }
  return buf;
}

function energy(buf) {
  let total = 0;
  for (const x of channels(buf)) for (let i = 0; i < x.length; i++) total += x[i] * x[i];
  return total;
}

function restore(buf, before) {
  const gain = Math.sqrt(before / (energy(buf) || 1));
  for (const x of channels(buf)) for (let i = 0; i < x.length; i++) x[i] *= gain;
  return buf;
}

function compress(buf, depth) {
  // Complementary low/mid/high split with linked stereo envelopes. Downward only.
  number(depth, 0, 1);
  const before = energy(buf);
  const [l, r] = channels(buf);
  const a = 1 - Math.exp(-2 * Math.PI * 88.3 / SR), b = 1 - Math.exp(-2 * Math.PI * 2500 / SR);
  let ll = 0, lr = 0, hl = 0, hr = 0;
  const env = [0, 0, 0];
  const gains = [1, 1, 1];
  function band(k, left, right) {
    env[k] = Math.max(Math.abs(left), Math.abs(right), env[k] * (k === 2 ? .99984 : .99993));
    const threshold = k === 2 ? .018 : .032;
    gains[k] = env[k] > threshold ? threshold / env[k] : 1;
  }
  for (let i = 0; i < buf.length; i++) {
    ll += a * (l[i] - ll); lr += a * (r[i] - lr);
    hl += b * (l[i] - hl); hr += b * (r[i] - hr);
    band(0, ll, lr); band(1, hl - ll, hr - lr); band(2, l[i] - hl, r[i] - hr);
    l[i] += depth * (ll * gains[0] + (hl - ll) * gains[1] + (l[i] - hl) * gains[2] - l[i]);
    r[i] += depth * (lr * gains[0] + (hr - lr) * gains[1] + (r[i] - hr) * gains[2] - r[i]);
  }
  return restore(buf, before);
}

function resample(buf, semis) {
  const rate = 2 ** (number(semis, -24, 24) / 12);
  if (rate === 1) return buf;
  const { source, ctx, render } = graph(buf, Math.round(buf.length / rate));
  source.playbackRate.value = rate;
  source.connect(ctx.destination);
  return render();
}

// WSOLA. Keep stereo phase locked by choosing one source offset for both
// channels. Match the next grain to the previous tail by normalized correlation.
async function stretch(buf, n) {
  if (n === buf.length) return buf;
  const hop = Math.min(960, Math.floor(Math.min(buf.length, n) / 4));
  if (hop < 8) throw new Error('Selezione troppo breve per cambiare durata o intonazione.');
  const out = blank(n);
  const src = channels(buf), dst = channels(out);
  const weights = Float32Array.from({ length: hop }, (_, i) => .5 - .5 * Math.cos(Math.PI * i / hop));
  for (let pos = 0; pos < n; pos += hop) {
    if (pos && pos % (hop * 64) === 0) await tick();
    const count = Math.min(hop * 2, n - pos);
    const target = Math.min(buf.length - count, Math.round(pos * buf.length / n));
    let offset = target, score = -Infinity;
    if (pos) {
      const search = Math.min(480, hop / 2);
      const lo = Math.max(0, Math.ceil(target - search)), hi = Math.min(buf.length - count, Math.floor(target + search));
      const match = j => {
        let xy = 0, xx = 1e-12, yy = 1e-12;
        for (let k = 0; k < Math.min(hop, count); k += 8) {
          const x = src[0][j + k] + src[1][j + k], y = dst[0][pos + k] + dst[1][pos + k];
          xy += x * y; xx += x * x; yy += y * y;
        }
        const value = xy / Math.sqrt(xx * yy) - .01 * Math.abs(j - target) / search;
        if (value > score) { offset = j; score = value; }
      };
      match(target);
      for (let j = lo; j <= hi; j += 8) match(j);
      const near = offset;
      for (let j = Math.max(lo, near - 7); j <= Math.min(hi, near + 7); j++) match(j);
    }
    for (let c = 0; c < 2; c++) {
      const y = dst[c], x = src[c];
      for (let i = 0; i < count; i++) {
        const w = pos && i < hop ? weights[i] : 1;
        y[pos + i] += (x[offset + i] - y[pos + i]) * w;
      }
    }
  }
  return out;
}

function division(grid, bpm) {
  const beats = { '1/8d': .75, '1/8': .5, '1/16': .25, '1/32': .125 }[grid];
  if (!beats || !(bpm > 0)) throw new Error('Eco e stutter richiedono il tempo del progetto.');
  return SR * 60 * beats / number(bpm, 1, 999);
}

function stutter(buf, p, bpm) {
  const step = division(p.grid, bpm), repeats = Math.round(number(p.repeats, 1, 256));
  const out = blank(Math.round(step * repeats) + 1);
  for (const [c, x] of channels(buf).entries()) {
    const y = out.getChannelData(c);
    for (let k = 0; k < repeats; k++) {
      const start = Math.round(step * k);
      const n = Math.min(x.length, Math.round(step * (k + 1)) - start);
      const gain = .75 + .25 * k / Math.max(1, repeats - 1);
      for (let i = 0; i < n; i++) y[start + i] = x[i] * gain * Math.min(1, i / 72, (n - 1 - i) / 72);
    }
  }
  return out;
}

function echo(buf, p, bpm) {
  const step = division(p.division, bpm), repeats = Math.round(number(p.repeats, 1, 16));
  const out = blank(buf.length + Math.round(step * repeats) + frames(.5));
  const feedback = number(p.feedback, 0, 1);
  for (const [c, x] of channels(buf).entries()) {
    const y = out.getChannelData(c);
    y.set(x);
    for (let k = 1; k <= repeats; k++) {
      const start = Math.round(step * k), gain = feedback ** k * (k % 2 === c ? 1 : .3);
      const a = 1 - Math.exp(-2 * Math.PI * Math.max(700, 3800 * .8 ** k) / SR);
      let lp = 0, crushed = 0;
      for (let i = 0; i < x.length; i++) {
        lp += a * (x[i] - lp);
        if (p.degrade && i % 4 === 0) crushed = Math.round(lp * 64) / 64;
        y[start + i] += (p.degrade ? .7 * lp + .3 * crushed : lp) * gain;
      }
    }
  }
  return out;
}

function stopTape(buf, p) {
  const start = frames(number(p.start_s, 0, buf.duration));
  const n = Math.max(2, frames(number(p.duration_s, 0, 10)));
  const out = blank(start + n);
  for (const [c, x] of channels(buf).entries()) {
    const y = out.getChannelData(c);
    y.set(x.subarray(0, start));
    let pos = start, low = 0, dc = 0;
    for (let i = 0; i < n; i++) {
      const rate = 1 - (i / (n - 1)) ** 1.6;
      const j = Math.floor(pos), f = pos - j;
      const value = (x[j] || 0) * (1 - f) + (x[j + 1] || 0) * f;
      low += (1 - Math.exp(-2 * Math.PI * (200 + 18000 * rate ** 1.5) / SR)) * (value - low);
      dc += .00366 * (low - dc);
      y[start + i] = (low - dc) * Math.min(1, (n - i - 1) / frames(.04));
      pos += rate;
    }
  }
  return out;
}

async function apply(buf, { effetto, parametri: p = {} }, bpm) {
  switch (effetto) {
    case 'reverse':
      for (const x of channels(buf)) x.reverse();
      return buf;
    case 'saturate': {
      const drive = number(p.drive, 1, 12);
      if (drive === 1) return buf;
      const before = energy(buf);
      for (const x of channels(buf)) for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive);
      return restore(buf, before);
    }
    case 'bitcrush': return crush(buf, p.bits, p.decimate, p.mix);
    case 'multiband':
      if (p.preset !== 'ott' || p.upward !== 0) break;
      return compress(buf, p.depth);
    case 'tune_to':
      if (p.keep_length) break;
      return resample(buf, p.target - p.root);
    case 'pitch_shift': return stretch(await resample(buf, p.semitones), buf.length);
    case 'stretch': return stretch(buf, Math.round(buf.length * number(p.ratio, .1, 8)));
    case 'filter_sweep': {
      if (!['lp', 'hp'].includes(p.mode)) break;
      const { ctx, source, render } = graph(buf);
      const node = filter(ctx, source, p.mode === 'lp' ? 'lowpass' : 'highpass', p.from_hz, .7 + p.resonance);
      node.frequency.exponentialRampToValueAtTime(number(p.to_hz, 20, 22000), buf.duration);
      node.connect(ctx.destination);
      return render();
    }
    case 'convolution_reverb': return reverb(buf, p.ir, p.mix, p.tail_s);
    case 'stutter':
      if (p.pitch_from_st || p.pitch_to_st) break;
      return stutter(buf, p, bpm);
    case 'echo_throw': return echo(buf, p, bpm);
    case 'tape_stop': return stopTape(buf, p);
    case 'underwater': {
      const amount = number(p.amount, 0, 1);
      const { ctx, source, render } = graph(buf);
      const chorus = ctx.createDelay(.05);
      chorus.delayTime.value = .012;
      const osc = ctx.createOscillator(), mod = ctx.createGain(), wet = ctx.createGain();
      osc.frequency.value = .44;
      mod.gain.value = .004 * amount;
      wet.gain.value = .35 * amount;
      osc.connect(mod).connect(chorus.delayTime);
      osc.start();
      const lp = filter(ctx, source, 'lowpass', 18000 * (1 / 30) ** (amount ** .8));
      lp.connect(ctx.destination);
      lp.connect(chorus).connect(wet).connect(ctx.destination);
      return reverb(await render(), 'bottle-hall', .28 * amount, 2);
    }
    case 'radio': {
      const { ctx, source, render } = graph(buf);
      filter(ctx, filter(ctx, source, 'highpass', 550), 'lowpass', 3200).connect(ctx.destination);
      const out = await render(), rand = noise(5);
      if (p.degrade) crush(out, 8, 3, .45);
      const amp = number(p.static, 0, 1) * .12 * Math.sqrt(energy(out) / out.length);
      for (const x of channels(out)) for (let i = 0; i < x.length; i++) x[i] += amp * rand();
      return out;
    }
  }
  throw new Error('Questa variante richiede il motore locale · ' + effetto);
}

export async function processEffect(api, project, options) {
  const chain = options.catena?.length ? options.catena : options.effetto ? [options] : [];
  if (!Array.isArray(chain) || chain.length > 12 || (!chain.length && !options.taglio)) {
    throw new Error('Seleziona un taglio o una catena di massimo 12 effetti.');
  }
  for (const step of chain) {
    if (!supported.has(step?.effetto)) throw new Error('Effetto non disponibile nel browser · ' + step?.effetto);
  }
  if (!globalThis.OfflineAudioContext || !globalThis.AudioBuffer) throw new Error('Questo browser non supporta gli effetti locali.');
  const bytes = await api.readSound(options.ref, project);
  const decoded = await new OfflineAudioContext(2, 1, SR).decodeAudioData(bytes);
  length(decoded.length);
  let audio = cut(decoded, options.taglio);
  for (const step of chain) {
    await tick();
    audio = await apply(audio, step, options.bpm);
  }
  const wav = encodeWav(channels(audio), SR, 24);
  return await api.saveProcessed(project, options.nome, wav, options.ref, options);
}
